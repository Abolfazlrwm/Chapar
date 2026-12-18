// Copyright (c) 2026 Abolfazlrwm
//! Text normalisation helpers.

/// Normalises line endings to `\n` and trims surrounding whitespace.
pub fn normalize_multiline(input: &str) -> String {
    input
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .trim()
        .to_string()
}

/// True for characters that must never appear in single-line user text.
pub fn is_forbidden_inline(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

/// True for characters that must never appear in message bodies (newlines and tabs are allowed).
pub fn is_forbidden_multiline(c: char) -> bool {
    c != '\n' && c != '\t' && c.is_control()
}

/// Single-line preview of a message for conversation lists.
pub fn preview(text: &str, max_chars: usize) -> String {
    let flattened: String = text
        .chars()
        .map(|c| if c == '\n' || c == '\t' { ' ' } else { c })
        .collect();
    let mut out = String::new();
    for (count, c) in flattened.chars().enumerate() {
        if count == max_chars {
            out.push('…');
            return out;
        }
        out.push(c);
    }
    out
}

pub fn char_len(text: &str) -> usize {
    text.chars().count()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_line_endings() {
        assert_eq!(normalize_multiline("  a\r\nb\rc  "), "a\nb\nc");
    }

    #[test]
    fn previews_are_single_line_and_bounded() {
        assert_eq!(preview("سلام\nدنیا", 120), "سلام دنیا");
        assert_eq!(preview("abcdef", 3), "abc…");
        assert_eq!(preview("abc", 3), "abc");
    }

    #[test]
    fn rejects_bidi_overrides_inline() {
        assert!(is_forbidden_inline('\u{202E}'));
        assert!(is_forbidden_inline('\n'));
        assert!(!is_forbidden_inline('ا'));
        assert!(!is_forbidden_multiline('\n'));
        assert!(is_forbidden_multiline('\u{0007}'));
    }
}
