// Copyright (c) 2026 Abolfazlrwm
//! Calls between the Worker and the Durable Objects.

use crate::error::{AppError, AppResult};
use chapar_core::protocol::Event;
use chapar_core::{ApiError, ErrorCode};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use worker::wasm_bindgen::JsValue;
use worker::{Env, Headers, Method, Request, RequestInit, Response, Stub};

pub const CONVERSATION_BINDING: &str = "CONVERSATION";
pub const INBOX_BINDING: &str = "INBOX";
/// Status a Conversation object returns before it has been initialised.
pub const UNINITIALIZED_STATUS: u16 = 412;

pub fn conversation_stub(env: &Env, conversation_id: &str) -> AppResult<Stub> {
    Ok(env
        .durable_object(CONVERSATION_BINDING)?
        .id_from_name(conversation_id)?
        .get_stub()?)
}

pub fn inbox_stub(env: &Env, account_id: &str) -> AppResult<Stub> {
    Ok(env
        .durable_object(INBOX_BINDING)?
        .id_from_name(account_id)?
        .get_stub()?)
}

pub fn json_request(url: &str, body: &str) -> AppResult<Request> {
    let headers = Headers::new();
    headers.set("content-type", "application/json")?;
    let mut init = RequestInit::new();
    init.with_method(Method::Post)
        .with_headers(headers)
        .with_body(Some(JsValue::from_str(body)));
    Ok(Request::new_with_init(url, &init)?)
}

#[derive(Deserialize)]
struct Envelope {
    error: EnvelopeError,
}

#[derive(Deserialize)]
struct EnvelopeError {
    code: String,
    message: String,
}

fn parse_code(code: &str) -> ErrorCode {
    match code {
        "bad_request" => ErrorCode::BadRequest,
        "unauthorized" => ErrorCode::Unauthorized,
        "forbidden" => ErrorCode::Forbidden,
        "not_found" => ErrorCode::NotFound,
        "conflict" => ErrorCode::Conflict,
        "payload_too_large" => ErrorCode::PayloadTooLarge,
        "rate_limited" => ErrorCode::RateLimited,
        _ => ErrorCode::Internal,
    }
}

pub enum Outcome<T> {
    Done(T),
    Uninitialized,
}

/// Posts `body` to `op` on a conversation object and decodes the JSON answer.
pub async fn conversation_call<T: DeserializeOwned>(
    env: &Env,
    conversation_id: &str,
    op: &str,
    body: &serde_json::Value,
) -> AppResult<Outcome<T>> {
    let stub = conversation_stub(env, conversation_id)?;
    let request = json_request(
        &format!("https://conversation.internal/{op}"),
        &body.to_string(),
    )?;
    let mut response = stub.fetch_with_request(request).await?;
    decode(&mut response).await
}

pub async fn decode<T: DeserializeOwned>(response: &mut Response) -> AppResult<Outcome<T>> {
    let status = response.status_code();
    if status == UNINITIALIZED_STATUS {
        return Ok(Outcome::Uninitialized);
    }
    let text = response.text().await?;
    if status >= 400 {
        let error = serde_json::from_str::<Envelope>(&text)
            .map(|envelope| ApiError::new(parse_code(&envelope.error.code), envelope.error.message))
            .unwrap_or_else(|_| ApiError::internal());
        return Err(AppError(error));
    }
    Ok(Outcome::Done(serde_json::from_str(&text)?))
}

/// Delivers an already-serialised event to one account's inbox.
pub async fn deliver(env: &Env, account_id: &str, event_json: &str) -> AppResult<()> {
    let stub = inbox_stub(env, account_id)?;
    let request = json_request("https://inbox.internal/deliver", event_json)?;
    request.headers().set("x-chapar-account", account_id)?;
    let response = stub.fetch_with_request(request).await?;
    if response.status_code() >= 300 {
        return Err(ApiError::internal().into());
    }
    Ok(())
}

pub fn event_json(event: &Event) -> AppResult<String> {
    Ok(serde_json::to_string(event)?)
}
