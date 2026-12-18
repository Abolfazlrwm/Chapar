// Copyright (c) 2026 Abolfazlrwm
//! Media rules: file metadata, chunked uploads, byte ranges, signed links
//! and link extraction for the shared-media gallery.

use crate::error::{ApiError, ApiResult};
use crate::password::constant_time_eq;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Upload chunk size. Small enough to resume cheaply on weak connections.
pub const CHUNK_BYTES: u64 = 512 * 1024;
/// Largest single file.
pub const MAX_FILE_BYTES: u64 = 100 * 1024 * 1024;
/// Storage each account may hold (ready plus in-progress uploads).
pub const ACCOUNT_QUOTA_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// Attachments per message (an album holds up to this many items).
pub const ATTACHMENTS_MAX: usize = 10;
/// Inline preview (base64 data) attached to photos and videos.
pub const THUMBNAIL_MAX_CHARS: usize = 24_000;
/// Unfinished uploads are discarded after this long.
pub const UPLOAD_TTL_MS: i64 = 48 * 60 * 60 * 1000;
/// Lifetime of a signed content link.
pub const LINK_TTL_MS: i64 = 12 * 60 * 60 * 1000;
pub const FILE_NAME_MAX: usize = 255;
pub const LINKS_PER_MESSAGE_MAX: usize = 10;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MediaKind {
    Photo,
    Video,
    Audio,
    Voice,
    File,
}

impl MediaKind {
    pub fn as_str(self) -> &'static str {
        match self {
            MediaKind::Photo => "photo",
            MediaKind::Video => "video",
            MediaKind::Audio => "audio",
            MediaKind::Voice => "voice",
            MediaKind::File => "file",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "photo" => Some(MediaKind::Photo),
            "video" => Some(MediaKind::Video),
            "audio" => Some(MediaKind::Audio),
            "voice" => Some(MediaKind::Voice),
            "file" => Some(MediaKind::File),
            _ => None,
        }
    }

    /// Kind implied by the MIME type. `as_voice` turns audio into a voice note;
    /// `as_file` sends any type as a plain document (no inline preview).
    pub fn classify(mime: &str, as_voice: bool, as_file: bool) -> Self {
        let top = mime.split('/').next().unwrap_or_default();
        match top {
            _ if as_file => MediaKind::File,
            "audio" if as_voice => MediaKind::Voice,
            "audio" => MediaKind::Audio,
            "image" if mime != "image/svg+xml" => MediaKind::Photo,
            "video" => MediaKind::Video,
            _ => MediaKind::File,
        }
    }

    /// Kinds that are safe to display inline in a browser.
    pub fn inline(self) -> bool {
        !matches!(self, MediaKind::File)
    }
}

/// Cleans a user supplied file name: drops directories and control characters.
pub fn file_name(raw: &str) -> ApiResult<String> {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or_default();
    let cleaned: String = base
        .chars()
        .filter(|c| {
            !c.is_control() && !matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
        })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').trim().to_string();
    if cleaned.is_empty() {
        return Ok("file".to_string());
    }
    if cleaned.chars().count() > FILE_NAME_MAX {
        return Err(ApiError::bad_request(format!(
            "File name must be at most {FILE_NAME_MAX} characters"
        )));
    }
    Ok(cleaned)
}

/// Validates and lower-cases a MIME type; unknown or malformed types become
/// `application/octet-stream`.
pub fn mime(raw: Option<&str>) -> String {
    let value = raw.unwrap_or_default().trim().to_ascii_lowercase();
    let value = value
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_string();
    let token = |part: &str| {
        !part.is_empty()
            && part.len() <= 64
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"!#$&^_.+-".contains(&b))
    };
    match value.split_once('/') {
        Some((top, sub)) if token(top) && token(sub) => value,
        _ => "application/octet-stream".to_string(),
    }
}

pub fn validate_size(size: u64) -> ApiResult<()> {
    if size == 0 {
        return Err(ApiError::bad_request("Empty files cannot be uploaded"));
    }
    if size > MAX_FILE_BYTES {
        return Err(ApiError::new(
            crate::ErrorCode::PayloadTooLarge,
            format!("Files are limited to {} MB", MAX_FILE_BYTES / (1024 * 1024)),
        ));
    }
    Ok(())
}

pub fn validate_thumbnail(raw: Option<&str>) -> ApiResult<Option<String>> {
    let Some(value) = raw.map(str::trim).filter(|v| !v.is_empty()) else {
        return Ok(None);
    };
    let ok = value.len() <= THUMBNAIL_MAX_CHARS
        && value.starts_with("data:image/")
        && value.contains(";base64,")
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+/=:;,._-".contains(&b));
    if ok {
        Ok(Some(value.to_string()))
    } else {
        Err(ApiError::bad_request(format!(
            "thumbnail must be a base64 data:image URL of at most {THUMBNAIL_MAX_CHARS} characters"
        )))
    }
}

/// Optional positive dimension or duration.
pub fn validate_dimension(value: Option<i64>, field: &str) -> ApiResult<Option<i64>> {
    match value {
        None => Ok(None),
        Some(v) if (1..=1_000_000_000).contains(&v) => Ok(Some(v)),
        Some(_) => Err(ApiError::bad_request(format!("{field} is out of range"))),
    }
}

pub fn chunk_count(size: u64, chunk: u64) -> u32 {
    size.div_ceil(chunk) as u32
}

/// Exact byte length expected for chunk `index`.
pub fn chunk_len(size: u64, chunk: u64, index: u32) -> Option<u64> {
    let start = u64::from(index) * chunk;
    (start < size).then(|| chunk.min(size - start))
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    crate::token::hex(&Sha256::digest(bytes))
}

// ---------- HTTP ranges ----------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    /// Inclusive.
    pub end: u64,
}

impl ByteRange {
    pub fn len(&self) -> u64 {
        self.end - self.start + 1
    }

    pub fn is_empty(&self) -> bool {
        false
    }

    pub fn content_range(&self, size: u64) -> String {
        format!("bytes {}-{}/{}", self.start, self.end, size)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RangeRequest {
    Full,
    Partial(ByteRange),
    Unsatisfiable,
}

/// Parses a single-range `Range` header. Multi-range and malformed headers
/// fall back to the full body, as RFC 9110 allows.
pub fn parse_range(header: Option<&str>, size: u64) -> RangeRequest {
    let Some(spec) = header.and_then(|h| h.trim().strip_prefix("bytes=")) else {
        return RangeRequest::Full;
    };
    if spec.contains(',') || size == 0 {
        return RangeRequest::Full;
    }
    let Some((first, last)) = spec.trim().split_once('-') else {
        return RangeRequest::Full;
    };
    let (first, last) = (first.trim(), last.trim());
    let range = if first.is_empty() {
        match last.parse::<u64>() {
            Ok(0) => return RangeRequest::Unsatisfiable,
            Ok(suffix) => ByteRange {
                start: size.saturating_sub(suffix),
                end: size - 1,
            },
            Err(_) => return RangeRequest::Full,
        }
    } else {
        let Ok(start) = first.parse::<u64>() else {
            return RangeRequest::Full;
        };
        if start >= size {
            return RangeRequest::Unsatisfiable;
        }
        let end = if last.is_empty() {
            size - 1
        } else {
            match last.parse::<u64>() {
                Ok(end) if end >= start => end.min(size - 1),
                _ => return RangeRequest::Full,
            }
        };
        ByteRange { start, end }
    };
    RangeRequest::Partial(range)
}

// ---------- signed links ----------

fn signature(key: &[u8], media_id: &str, expires_at: i64) -> Vec<u8> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(format!("chapar.media.v1|{media_id}|{expires_at}").as_bytes());
    mac.finalize().into_bytes().to_vec()
}

pub fn sign_link(key: &[u8], media_id: &str, expires_at: i64) -> String {
    URL_SAFE_NO_PAD.encode(signature(key, media_id, expires_at))
}

pub fn verify_link(key: &[u8], media_id: &str, expires_at: i64, sig: &str, now: i64) -> bool {
    if expires_at < now || expires_at > now + LINK_TTL_MS * 2 {
        return false;
    }
    let Ok(given) = URL_SAFE_NO_PAD.decode(sig) else {
        return false;
    };
    constant_time_eq(&signature(key, media_id, expires_at), &given)
}

// ---------- links in text ----------

/// Extracts up to [`LINKS_PER_MESSAGE_MAX`] distinct http(s) URLs.
pub fn extract_links(text: &str) -> Vec<String> {
    let mut links: Vec<String> = Vec::new();
    for token in text.split(|c: char| c.is_whitespace() || c == '<' || c == '>' || c == '"') {
        let lower = token.to_ascii_lowercase();
        let Some(start) = lower.find("https://").or_else(|| lower.find("http://")) else {
            continue;
        };
        let candidate = token[start..].trim_end_matches(|c: char| {
            matches!(
                c,
                '.' | ',' | ';' | ':' | '!' | '?' | ')' | ']' | '}' | '\'' | '،' | '؛' | '؟' | '»'
            )
        });
        let host = candidate.split("://").nth(1).unwrap_or_default();
        if host.is_empty() || host.starts_with('/') || candidate.len() > 2048 {
            continue;
        }
        if !links.iter().any(|existing| existing == candidate) {
            links.push(candidate.to_string());
        }
        if links.len() == LINKS_PER_MESSAGE_MAX {
            break;
        }
    }
    links
}

/// `Content-Disposition` value with an RFC 5987 UTF-8 file name.
pub fn content_disposition(name: &str, inline: bool) -> String {
    let fallback: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_graphic() && c != '"' && c != '\\' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let mut encoded = String::new();
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    let kind = if inline { "inline" } else { "attachment" };
    format!("{kind}; filename=\"{fallback}\"; filename*=UTF-8''{encoded}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_kinds() {
        assert_eq!(
            MediaKind::classify("image/jpeg", false, false),
            MediaKind::Photo
        );
        assert_eq!(
            MediaKind::classify("image/svg+xml", false, false),
            MediaKind::File
        );
        assert_eq!(
            MediaKind::classify("video/mp4", false, false),
            MediaKind::Video
        );
        assert_eq!(
            MediaKind::classify("audio/ogg", true, false),
            MediaKind::Voice
        );
        assert_eq!(
            MediaKind::classify("audio/mpeg", false, false),
            MediaKind::Audio
        );
        assert_eq!(
            MediaKind::classify("image/png", false, true),
            MediaKind::File
        );
        assert_eq!(
            MediaKind::classify("application/pdf", false, false),
            MediaKind::File
        );
    }

    #[test]
    fn cleans_names_and_types() {
        assert_eq!(file_name("C:\\Users\\me\\عکس.jpg").unwrap(), "عکس.jpg");
        assert_eq!(file_name("../../etc/passwd").unwrap(), "passwd");
        assert_eq!(file_name("  ").unwrap(), "file");
        assert_eq!(file_name("evil\u{202E}gpj.exe").unwrap(), "evilgpj.exe");
        assert!(file_name(&"a".repeat(256)).is_err());
        assert_eq!(mime(Some("Image/JPEG; charset=x")), "image/jpeg");
        assert_eq!(mime(Some("not a mime")), "application/octet-stream");
        assert_eq!(mime(None), "application/octet-stream");
    }

    #[test]
    fn sizes_and_chunks() {
        assert!(validate_size(0).is_err());
        assert!(validate_size(MAX_FILE_BYTES + 1).is_err());
        assert_eq!(chunk_count(1, CHUNK_BYTES), 1);
        assert_eq!(chunk_count(CHUNK_BYTES, CHUNK_BYTES), 1);
        assert_eq!(chunk_count(CHUNK_BYTES + 1, CHUNK_BYTES), 2);
        assert_eq!(chunk_len(10, 4, 0), Some(4));
        assert_eq!(chunk_len(10, 4, 2), Some(2));
        assert_eq!(chunk_len(10, 4, 3), None);
    }

    #[test]
    fn thumbnails() {
        assert!(validate_thumbnail(Some("data:image/webp;base64,AAAA"))
            .unwrap()
            .is_some());
        assert!(validate_thumbnail(Some("javascript:alert(1)")).is_err());
        assert!(validate_thumbnail(None).unwrap().is_none());
    }

    #[test]
    fn ranges() {
        let r = |h: &str| parse_range(Some(h), 1000);
        assert_eq!(parse_range(None, 1000), RangeRequest::Full);
        assert_eq!(
            r("bytes=0-99"),
            RangeRequest::Partial(ByteRange { start: 0, end: 99 })
        );
        assert_eq!(
            r("bytes=900-"),
            RangeRequest::Partial(ByteRange {
                start: 900,
                end: 999
            })
        );
        assert_eq!(
            r("bytes=-100"),
            RangeRequest::Partial(ByteRange {
                start: 900,
                end: 999
            })
        );
        assert_eq!(
            r("bytes=500-5000"),
            RangeRequest::Partial(ByteRange {
                start: 500,
                end: 999
            })
        );
        assert_eq!(r("bytes=1000-"), RangeRequest::Unsatisfiable);
        assert_eq!(r("bytes=-0"), RangeRequest::Unsatisfiable);
        assert_eq!(r("bytes=0-1,5-6"), RangeRequest::Full);
        assert_eq!(r("bytes=9-3"), RangeRequest::Full);
        assert_eq!(
            ByteRange { start: 0, end: 99 }.content_range(1000),
            "bytes 0-99/1000"
        );
    }

    #[test]
    fn signed_links() {
        let key = b"secret";
        let sig = sign_link(key, "M", 5_000);
        assert!(verify_link(key, "M", 5_000, &sig, 1_000));
        assert!(!verify_link(key, "N", 5_000, &sig, 1_000));
        assert!(!verify_link(key, "M", 5_000, &sig, 6_000), "expired");
        assert!(!verify_link(b"other", "M", 5_000, &sig, 1_000));
        assert!(!verify_link(key, "M", 5_000, "%%%", 1_000));
    }

    #[test]
    fn extracts_links() {
        let text = "ببین https://example.com/a?b=1، و (http://x.ir/path). https://example.com/a?b=1 ftp://no";
        assert_eq!(
            extract_links(text),
            vec!["https://example.com/a?b=1", "http://x.ir/path"]
        );
        assert!(extract_links("https:// nothing").is_empty());
    }

    #[test]
    fn disposition_is_ascii_safe() {
        let value = content_disposition("گزارش \"نهایی\".pdf", false);
        assert!(value.starts_with("attachment; filename=\""));
        assert!(value.is_ascii());
        assert!(value.contains("filename*=UTF-8''%DA%AF"));
    }
}
