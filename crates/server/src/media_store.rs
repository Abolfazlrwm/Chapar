// Copyright (c) 2026 Abolfazlrwm
//! Durable Object storing one uploaded file as fixed-size chunks in SQLite.
//!
//! Uploads are resumable chunk by chunk; downloads stream directly from
//! storage and honour single byte ranges so audio and video can play and
//! seek before the whole file has been fetched.

use crate::error::AppResult;
use crate::http::json;
use chapar_core::media::{chunk_len, parse_range, sha256_hex, ByteRange, RangeRequest};
use chapar_core::ApiError;
use futures_util::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use worker::{
    console_error, durable_object, DurableObject, Env, FixedLengthStream, Headers, Request,
    Response, ResponseBuilder, SqlStorage, SqlStorageValue, State,
};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chunks (idx INTEGER PRIMARY KEY, data BLOB NOT NULL);
";

#[derive(Deserialize)]
struct InitBody {
    size: u64,
    chunk_size: u64,
    chunk_count: u32,
    expires_at: i64,
}

#[derive(Clone, Copy)]
struct Layout {
    size: u64,
    chunk_size: u64,
    chunk_count: u32,
    complete: bool,
}

#[derive(Deserialize)]
struct ValueRow {
    key: String,
    value: i64,
}

#[derive(Deserialize)]
struct IndexRow {
    idx: u32,
}

#[derive(Serialize, Deserialize)]
pub struct ChunkStatus {
    pub received: Vec<u32>,
}

#[derive(Serialize, Deserialize)]
pub struct ChunkStored {
    pub index: u32,
    pub received: u32,
}

#[durable_object]
pub struct MediaStore {
    state: State,
    #[allow(dead_code)]
    env: Env,
    sql: SqlStorage,
}

impl DurableObject for MediaStore {
    fn new(state: State, env: Env) -> Self {
        let sql = state.storage().sql();
        if let Err(error) = sql.exec(SCHEMA, None) {
            console_error!("media schema failed: {error}");
        }
        Self { state, env, sql }
    }

    async fn fetch(&self, mut req: Request) -> worker::Result<Response> {
        let result = match req.path().as_str() {
            "/init" => self.init(&mut req).await,
            "/chunk" => self.put_chunk(&mut req).await,
            "/status" => self.status(),
            "/complete" => self.complete().await,
            "/content" => self.content(&req),
            "/purge" => self.purge().await,
            _ => Err(ApiError::not_found("Operation").into()),
        };
        match result {
            Ok(response) => Ok(response),
            Err(error) => error.into_response(),
        }
    }

    async fn alarm(&self) -> worker::Result<Response> {
        // Fires only for uploads that were never completed.
        if let Ok(Some(layout)) = self.layout() {
            if !layout.complete {
                if let Err(error) = self.clear() {
                    console_error!("expired upload cleanup failed: {:?}", error.0);
                }
            }
        }
        Response::ok("ok")
    }
}

impl MediaStore {
    fn layout(&self) -> AppResult<Option<Layout>> {
        let rows: Vec<ValueRow> = self
            .sql
            .exec("SELECT key, value FROM meta", None)?
            .to_array()?;
        let get = |name: &str| rows.iter().find(|row| row.key == name).map(|row| row.value);
        Ok(match (get("size"), get("chunk_size"), get("chunk_count")) {
            (Some(size), Some(chunk_size), Some(chunk_count)) => Some(Layout {
                size: size as u64,
                chunk_size: chunk_size as u64,
                chunk_count: chunk_count as u32,
                complete: get("complete") == Some(1),
            }),
            _ => None,
        })
    }

    fn require_layout(&self) -> AppResult<Layout> {
        self.layout()?
            .ok_or_else(|| ApiError::not_found("Upload").into())
    }

    fn set_meta(&self, key: &str, value: i64) -> AppResult<()> {
        self.sql.exec(
            "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            Some(vec![key.into(), value.into()]),
        )?;
        Ok(())
    }

    fn received(&self) -> AppResult<Vec<u32>> {
        Ok(self
            .sql
            .exec("SELECT idx FROM chunks ORDER BY idx", None)?
            .to_array::<IndexRow>()?
            .into_iter()
            .map(|row| row.idx)
            .collect())
    }

    fn clear(&self) -> AppResult<()> {
        self.sql.exec("DELETE FROM chunks", None)?;
        self.sql.exec("DELETE FROM meta", None)?;
        Ok(())
    }

    async fn init(&self, req: &mut Request) -> AppResult<Response> {
        let body: InitBody = req.json().await?;
        if self.layout()?.is_none() {
            self.set_meta("size", body.size as i64)?;
            self.set_meta("chunk_size", body.chunk_size as i64)?;
            self.set_meta("chunk_count", i64::from(body.chunk_count))?;
            self.state
                .storage()
                .set_alarm(body.expires_at - crate::platform::now_ms())
                .await?;
        }
        json(
            &ChunkStatus {
                received: self.received()?,
            },
            200,
        )
    }

    async fn put_chunk(&self, req: &mut Request) -> AppResult<Response> {
        let layout = self.require_layout()?;
        if layout.complete {
            return Err(ApiError::conflict("Upload is already complete").into());
        }
        let index: u32 = req
            .url()?
            .query_pairs()
            .find(|(key, _)| key == "index")
            .and_then(|(_, value)| value.parse().ok())
            .ok_or_else(|| ApiError::bad_request("Missing chunk index"))?;
        let expected = chunk_len(layout.size, layout.chunk_size, index)
            .ok_or_else(|| ApiError::bad_request("Chunk index is out of range"))?;
        let checksum = req.headers().get("x-chunk-sha256")?;
        let data = req.bytes().await?;
        if data.len() as u64 != expected {
            return Err(ApiError::bad_request(format!(
                "Chunk {index} must be exactly {expected} bytes, got {}",
                data.len()
            ))
            .into());
        }
        if let Some(checksum) = checksum {
            if !checksum.eq_ignore_ascii_case(&sha256_hex(&data)) {
                return Err(ApiError::bad_request("Chunk checksum does not match").into());
            }
        }
        self.sql.exec(
            "INSERT INTO chunks (idx, data) VALUES (?, ?) ON CONFLICT(idx) DO UPDATE SET data = excluded.data",
            Some(vec![i64::from(index).into(), SqlStorageValue::Blob(data)]),
        )?;
        let received = self.received()?.len() as u32;
        json(&ChunkStored { index, received }, 200)
    }

    fn status(&self) -> AppResult<Response> {
        self.require_layout()?;
        json(
            &ChunkStatus {
                received: self.received()?,
            },
            200,
        )
    }

    async fn complete(&self) -> AppResult<Response> {
        let layout = self.require_layout()?;
        let received = self.received()?;
        if received.len() as u32 != layout.chunk_count {
            let missing = layout.chunk_count as usize - received.len();
            return Err(ApiError::conflict(format!("{missing} chunk(s) are still missing")).into());
        }
        if !layout.complete {
            self.set_meta("complete", 1)?;
            self.state.storage().delete_alarm().await?;
        }
        json(&ChunkStatus { received }, 200)
    }

    async fn purge(&self) -> AppResult<Response> {
        self.clear()?;
        self.state.storage().delete_alarm().await?;
        json(&ChunkStatus { received: vec![] }, 200)
    }

    fn content(&self, req: &Request) -> AppResult<Response> {
        let layout = self.require_layout()?;
        if !layout.complete {
            return Err(ApiError::conflict("Upload is not complete").into());
        }
        let headers = Headers::new();
        headers.set("accept-ranges", "bytes")?;
        let range_header = req.headers().get("range")?;
        let (status, range) = match parse_range(range_header.as_deref(), layout.size) {
            RangeRequest::Full => (
                200,
                ByteRange {
                    start: 0,
                    end: layout.size - 1,
                },
            ),
            RangeRequest::Partial(range) => {
                headers.set("content-range", &range.content_range(layout.size))?;
                (206, range)
            }
            RangeRequest::Unsatisfiable => {
                headers.set("content-range", &format!("bytes */{}", layout.size))?;
                return Ok(Response::empty()?.with_status(416).with_headers(headers));
            }
        };

        let sql = self.sql.clone();
        let chunk_size = layout.chunk_size;
        let first = (range.start / chunk_size) as u32;
        let last = (range.end / chunk_size) as u32;
        let body = stream::iter(first..=last).map(move |index| -> worker::Result<Vec<u8>> {
            let row = sql
                .exec(
                    "SELECT data FROM chunks WHERE idx = ?",
                    Some(vec![i64::from(index).into()]),
                )?
                .raw()
                .next()
                .ok_or_else(|| worker::Error::RustError(format!("chunk {index} is missing")))??;
            let Some(SqlStorageValue::Blob(data)) = row.into_iter().next() else {
                return Err(worker::Error::RustError(format!(
                    "chunk {index} is not a blob"
                )));
            };
            let chunk_start = u64::from(index) * chunk_size;
            let from = range.start.saturating_sub(chunk_start) as usize;
            let to = ((range.end + 1).min(chunk_start + data.len() as u64) - chunk_start) as usize;
            Ok(data[from..to].to_vec())
        });
        let fixed: worker::worker_sys::FixedLengthStream =
            FixedLengthStream::wrap(body, range.len()).into();
        Ok(ResponseBuilder::new()
            .with_status(status)
            .with_headers(headers)
            .stream(fixed.readable()))
    }
}
