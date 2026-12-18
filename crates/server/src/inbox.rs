// Copyright (c) 2026 Abolfazlrwm
//! Durable Object holding one account's live WebSocket connections and a
//! short replay buffer of recent events.

use crate::error::AppResult;
use crate::http::json;
use crate::platform::now_ms;
use chapar_core::limits::{INBOX_EVENTS_KEPT, INBOX_EVENT_TTL_MS};
use chapar_core::protocol::{
    resume_decision, Event, Resume, ServerFrame, UpdatesPage, LIVE_SUBPROTOCOL,
};
use chapar_core::ApiError;
use serde::{Deserialize, Serialize};
use worker::{
    console_error, durable_object, DurableObject, Env, Request, Response, SqlStorage,
    SqlStorageValue, State, WebSocket, WebSocketIncomingMessage, WebSocketPair,
    WebSocketRequestResponsePair,
};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, body TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
";
const PRUNE_EVERY: i64 = 50;
const REPLAY_MAX: i64 = 1000;

#[derive(Serialize, Deserialize)]
struct Attachment {
    session_id: String,
}

#[derive(Deserialize)]
struct ValueRow {
    value: Option<i64>,
}

#[derive(Deserialize)]
struct EventRow {
    seq: i64,
    body: String,
}

#[derive(Deserialize)]
struct RevokeBody {
    session_id: String,
}

#[derive(Serialize)]
struct Revoked {
    closed: usize,
}

#[derive(Serialize)]
struct Delivered {
    seq: Option<i64>,
    sockets: usize,
}

#[durable_object]
pub struct Inbox {
    state: State,
    env: Env,
    sql: SqlStorage,
}

impl DurableObject for Inbox {
    fn new(state: State, env: Env) -> Self {
        let sql = state.storage().sql();
        if let Err(error) = sql.exec(SCHEMA, None) {
            console_error!("inbox schema failed: {error}");
        }
        match WebSocketRequestResponsePair::new("ping", "pong") {
            Ok(pair) => state.set_websocket_auto_response(&pair),
            Err(error) => console_error!("auto response failed: {error:?}"),
        }
        Self { state, env, sql }
    }

    async fn fetch(&self, mut req: Request) -> worker::Result<Response> {
        let result = match req.path().as_str() {
            "/connect" => self.open_socket(&req),
            "/deliver" => self.deliver(&mut req).await,
            "/revoke" => self.revoke(&mut req).await,
            "/events" => self.events(&req),
            _ => Err(ApiError::not_found("Operation").into()),
        };
        match result {
            Ok(response) => Ok(response),
            Err(error) => error.into_response(),
        }
    }

    async fn websocket_message(
        &self,
        ws: WebSocket,
        message: WebSocketIncomingMessage,
    ) -> worker::Result<()> {
        // The runtime answers "ping" itself; this only runs if auto-response is unavailable.
        if let WebSocketIncomingMessage::String(text) = message {
            if text == "ping" {
                ws.send_with_str("pong")?;
            }
        }
        Ok(())
    }

    async fn websocket_close(
        &self,
        ws: WebSocket,
        _code: usize,
        _reason: String,
        _was_clean: bool,
    ) -> worker::Result<()> {
        let _ = ws.close(Some(1000), Some("closed"));
        Ok(())
    }

    async fn websocket_error(&self, ws: WebSocket, _error: worker::Error) -> worker::Result<()> {
        let _ = ws.close(Some(1011), Some("error"));
        Ok(())
    }
}

impl Inbox {
    fn scalar(&self, query: &str, bindings: Vec<SqlStorageValue>) -> AppResult<Option<i64>> {
        Ok(self
            .sql
            .exec(query, Some(bindings))?
            .to_array::<ValueRow>()?
            .into_iter()
            .next()
            .and_then(|row| row.value))
    }

    fn latest_seq(&self) -> AppResult<i64> {
        Ok(self
            .scalar("SELECT value FROM counters WHERE name = 'events'", vec![])?
            .unwrap_or(0))
    }

    fn open_socket(&self, req: &Request) -> AppResult<Response> {
        let session_id = req
            .headers()
            .get("x-chapar-session")?
            .ok_or_else(|| ApiError::bad_request("Missing session"))?;
        let since = req
            .url()?
            .query_pairs()
            .find(|(key, _)| key == "since")
            .and_then(|(_, value)| value.parse::<i64>().ok());

        let pair = WebSocketPair::new()?;
        let server = pair.server;
        self.state.accept_web_socket(&server);
        server.serialize_attachment(Attachment { session_id })?;

        let latest = self.latest_seq()?;
        let oldest = self.scalar("SELECT MIN(seq) AS value FROM events", vec![])?;
        let decision = resume_decision(since, oldest, latest);
        if decision == Resume::Resync {
            server.send_with_str(serde_json::to_string(&ServerFrame::Resync)?)?;
        }
        server.send_with_str(serde_json::to_string(&ServerFrame::Hello {
            seq: latest,
            server_time: now_ms(),
        })?)?;
        if let (Resume::Replay, Some(since)) = (decision, since) {
            let rows = self
                .sql
                .exec(
                    "SELECT seq, body FROM events WHERE seq > ? ORDER BY seq ASC LIMIT ?",
                    Some(vec![since.into(), REPLAY_MAX.into()]),
                )?
                .to_array::<EventRow>()?;
            for row in rows {
                server.send_with_str(event_frame(Some(row.seq), &row.body))?;
            }
        }

        let mut response = Response::from_websocket(pair.client)?;
        response
            .headers_mut()
            .set("sec-websocket-protocol", LIVE_SUBPROTOCOL)?;
        Ok(response)
    }

    async fn deliver(&self, req: &mut Request) -> AppResult<Response> {
        let body = req.text().await?;
        let event: Event = serde_json::from_str(&body)
            .map_err(|error| ApiError::bad_request(format!("Invalid event: {error}")))?;
        let seq = if event.is_ephemeral() {
            None
        } else {
            let seq = self
                .scalar(
                    "INSERT INTO counters (name, value) VALUES ('events', 1)
                     ON CONFLICT(name) DO UPDATE SET value = value + 1 RETURNING value",
                    vec![],
                )?
                .ok_or_else(ApiError::internal)?;
            self.sql.exec(
                "INSERT INTO events (seq, body, at) VALUES (?, ?, ?)",
                Some(vec![seq.into(), body.as_str().into(), now_ms().into()]),
            )?;
            if seq % PRUNE_EVERY == 0 {
                self.sql.exec(
                    "DELETE FROM events WHERE seq <= ? OR at < ?",
                    Some(vec![
                        (seq - INBOX_EVENTS_KEPT).into(),
                        (now_ms() - INBOX_EVENT_TTL_MS).into(),
                    ]),
                )?;
            }
            Some(seq)
        };

        let frame = event_frame(seq, &body);
        let sockets = self.state.get_websockets();
        for socket in &sockets {
            let _ = socket.send_with_str(&frame);
        }

        // Nobody is online: wake the user's devices with a push notification.
        if sockets.is_empty() {
            if let (
                Some(account_id),
                Event::MessageNew {
                    conversation_id,
                    message,
                },
            ) = (req.headers().get("x-chapar-account")?, event)
            {
                if message.sender_id != account_id {
                    self.state.wait_until(crate::push::notify(
                        self.env.clone(),
                        account_id,
                        conversation_id,
                        *message,
                    ));
                }
            }
        }
        json(
            &Delivered {
                seq,
                sockets: sockets.len(),
            },
            200,
        )
    }

    /// Buffered events after `since`, for HTTP polling clients such as bots.
    fn events(&self, req: &Request) -> AppResult<Response> {
        let url = req.url()?;
        let param = |name: &str| {
            url.query_pairs()
                .find(|(key, _)| key == name)
                .and_then(|(_, value)| value.parse::<i64>().ok())
        };
        let since = param("since").unwrap_or(0).max(0);
        let limit = param("limit").unwrap_or(100).clamp(1, 500);
        let latest = self.latest_seq()?;
        let oldest = self.scalar("SELECT MIN(seq) AS value FROM events", vec![])?;
        let resync = resume_decision(Some(since), oldest, latest) == Resume::Resync && since > 0;
        let rows = self
            .sql
            .exec(
                "SELECT seq, body FROM events WHERE seq > ? ORDER BY seq ASC LIMIT ?",
                Some(vec![since.into(), limit.into()]),
            )?
            .to_array::<EventRow>()?;
        let next = rows.last().map_or(latest.max(since), |row| row.seq);
        let mut events = Vec::with_capacity(rows.len());
        for row in rows {
            let event: serde_json::Value = serde_json::from_str(&row.body)?;
            events.push(serde_json::json!({ "seq": row.seq, "event": event }));
        }
        json(
            &UpdatesPage {
                events,
                latest: next,
                resync,
            },
            200,
        )
    }

    async fn revoke(&self, req: &mut Request) -> AppResult<Response> {
        let body: RevokeBody = req.json().await?;
        let mut closed = 0;
        for socket in self.state.get_websockets() {
            let attachment = match socket.deserialize_attachment::<Attachment>() {
                Ok(value) => value,
                Err(error) => {
                    console_error!("attachment read failed: {error}");
                    None
                }
            };
            if body.session_id == "*" || attachment.is_some_and(|a| a.session_id == body.session_id)
            {
                match socket.close(Some(4001), Some("session revoked")) {
                    Ok(()) => closed += 1,
                    Err(error) => console_error!("socket close failed: {error}"),
                }
            }
        }
        json(&Revoked { closed }, 200)
    }
}

/// `{"type":"event","seq":N,"event":<body>}` without re-serialising the stored event.
fn event_frame(seq: Option<i64>, event_json: &str) -> String {
    match seq {
        Some(seq) => format!(r#"{{"type":"event","seq":{seq},"event":{event_json}}}"#),
        None => format!(r#"{{"type":"event","event":{event_json}}}"#),
    }
}
