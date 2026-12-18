// Copyright (c) 2026 Abolfazlrwm
//! WebRTC ICE server lists returned by TURN providers.

use serde_json::{json, Value};

/// Normalises the `iceServers` field of a Cloudflare Realtime TURN response
/// (an object from `credentials/generate`, an array from
/// `credentials/generate-ice-servers`) into a list of `RTCIceServer` objects.
///
/// URLs on port 53 are dropped: browsers block or time out on them.
pub fn normalize(response: &Value) -> Vec<Value> {
    let entries: Vec<&Value> = match response.get("iceServers") {
        Some(Value::Array(list)) => list.iter().collect(),
        Some(object @ Value::Object(_)) => vec![object],
        _ => Vec::new(),
    };
    entries
        .into_iter()
        .filter_map(|entry| {
            let urls: Vec<String> = match entry.get("urls") {
                Some(Value::String(url)) => vec![url.clone()],
                Some(Value::Array(list)) => list
                    .iter()
                    .filter_map(|url| url.as_str().map(str::to_string))
                    .collect(),
                _ => Vec::new(),
            };
            let urls: Vec<String> = urls.into_iter().filter(|url| !uses_port_53(url)).collect();
            if urls.is_empty() {
                return None;
            }
            let mut server = json!({ "urls": urls });
            for field in ["username", "credential"] {
                if let Some(value) = entry.get(field).and_then(Value::as_str) {
                    server[field] = Value::String(value.to_string());
                }
            }
            Some(server)
        })
        .collect()
}

fn uses_port_53(url: &str) -> bool {
    let without_query = url.split('?').next().unwrap_or(url);
    without_query.ends_with(":53")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_both_response_shapes() {
        let single = json!({ "iceServers": {
            "urls": ["turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp",
                     "turns:turn.cloudflare.com:443?transport=tcp"],
            "username": "u", "credential": "c" } });
        let servers = normalize(&single);
        assert_eq!(servers.len(), 1);
        assert_eq!(servers[0]["urls"].as_array().unwrap().len(), 2);
        assert_eq!(servers[0]["username"], "u");
        assert_eq!(servers[0]["credential"], "c");

        let list = json!({ "iceServers": [
            { "urls": "stun:stun.cloudflare.com:3478" },
            { "urls": ["turn:turn.cloudflare.com:53"], "username": "u", "credential": "c" },
            { "urls": ["turns:turn.cloudflare.com:5349?transport=tcp"], "username": "u", "credential": "c" } ] });
        let servers = normalize(&list);
        assert_eq!(servers.len(), 2);
        assert_eq!(
            servers[0],
            json!({ "urls": ["stun:stun.cloudflare.com:3478"] })
        );
        assert!(normalize(&json!({ "error": "x" })).is_empty());
    }
}
