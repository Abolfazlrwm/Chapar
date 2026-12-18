// Copyright (c) 2026 Abolfazlrwm
//! Login throttling: a fixed window of failures followed by a temporary lock.

use crate::limits::{LOGIN_LOCK_MS, LOGIN_WINDOW_MS};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Attempts {
    pub failures: i64,
    pub window_started_at: i64,
    pub locked_until: Option<i64>,
}

/// Returns the lock expiry when the key is currently locked.
pub fn locked_until(record: Option<Attempts>, now: i64) -> Option<i64> {
    record
        .and_then(|r| r.locked_until)
        .filter(|until| *until > now)
}

/// Record after one more failed attempt; locks once `max_failures` is reached.
pub fn after_failure(record: Option<Attempts>, now: i64, max_failures: i64) -> Attempts {
    let fresh = Attempts {
        failures: 0,
        window_started_at: now,
        locked_until: None,
    };
    let mut next = match record {
        Some(r) if r.locked_until.is_none() && now - r.window_started_at < LOGIN_WINDOW_MS => r,
        _ => fresh,
    };
    next.failures += 1;
    if next.failures >= max_failures {
        next.locked_until = Some(now + LOGIN_LOCK_MS);
    }
    next
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::limits::LOGIN_MAX_FAILURES;

    #[test]
    fn locks_after_too_many_failures() {
        let mut record = None;
        for _ in 0..LOGIN_MAX_FAILURES - 1 {
            record = Some(after_failure(record, 1_000, LOGIN_MAX_FAILURES));
            assert_eq!(locked_until(record, 1_000), None);
        }
        record = Some(after_failure(record, 1_000, LOGIN_MAX_FAILURES));
        assert_eq!(locked_until(record, 1_000), Some(1_000 + LOGIN_LOCK_MS));
        assert_eq!(locked_until(record, 1_000 + LOGIN_LOCK_MS), None);
    }

    #[test]
    fn window_and_lock_expiry_reset_the_count() {
        let first = after_failure(None, 0, LOGIN_MAX_FAILURES);
        let later = after_failure(Some(first), LOGIN_WINDOW_MS + 1, LOGIN_MAX_FAILURES);
        assert_eq!(later.failures, 1);
        let expired_lock = Attempts {
            failures: 10,
            window_started_at: 0,
            locked_until: Some(5),
        };
        assert_eq!(
            after_failure(Some(expired_lock), 10, LOGIN_MAX_FAILURES).failures,
            1
        );
    }
}
