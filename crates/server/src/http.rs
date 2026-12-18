// Copyright (c) 2026 Abolfazlrwm
//! Small HTTP helpers shared by the Worker and the Durable Objects.

use crate::error::{AppError, AppResult};
use chapar_core::limits::REQUEST_BODY_MAX_BYTES;
use chapar_core::{ApiError, ErrorCode};
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::collections::HashMap;
use worker::{Headers, Request, Response};

pub fn raw_json(body: String, status: u16) -> worker::Result<Response> {
    let headers = Headers::new();
    headers.set("content-type", "application/json; charset=utf-8")?;
    Ok(Response::ok(body)?
        .with_status(status)
        .with_headers(headers))
}

pub fn json<T: Serialize>(value: &T, status: u16) -> AppResult<Response> {
    Ok(raw_json(serde_json::to_string(value)?, status)?)
}

pub fn no_content() -> AppResult<Response> {
    Ok(Response::empty()?.with_status(204))
}

/// Reads and decodes a JSON body, enforcing the request size limit.
pub async fn read_json<T: DeserializeOwned>(req: &mut Request) -> AppResult<T> {
    if let Some(length) = req.headers().get("content-length")? {
        if length
            .parse::<usize>()
            .is_ok_and(|n| n > REQUEST_BODY_MAX_BYTES)
        {
            return Err(too_large());
        }
    }
    let bytes = req.bytes().await?;
    if bytes.len() > REQUEST_BODY_MAX_BYTES {
        return Err(too_large());
    }
    serde_json::from_slice(&bytes)
        .map_err(|error| ApiError::bad_request(format!("Invalid JSON body: {error}")).into())
}

fn too_large() -> AppError {
    ApiError::new(ErrorCode::PayloadTooLarge, "Request body is too large").into()
}

pub fn query(req: &Request) -> AppResult<HashMap<String, String>> {
    Ok(req.url()?.query_pairs().into_owned().collect())
}

pub fn query_i64(params: &HashMap<String, String>, name: &str) -> AppResult<Option<i64>> {
    match params.get(name) {
        None => Ok(None),
        Some(raw) => raw
            .parse::<i64>()
            .ok()
            .filter(|value| *value >= 0)
            .map(Some)
            .ok_or_else(|| {
                ApiError::bad_request(format!("{name} must be a non-negative integer")).into()
            }),
    }
}

/// Adds headers every public response carries. WebSocket upgrades pass through untouched.
pub fn finish(mut response: Response) -> worker::Result<Response> {
    if response.status_code() == 101 {
        return Ok(response);
    }
    let headers = response.headers_mut();
    headers.set("access-control-allow-origin", "*")?;
    headers.set("x-content-type-options", "nosniff")?;
    headers.set("referrer-policy", "no-referrer")?;
    if !headers.has("cache-control")? {
        headers.set("cache-control", "no-store")?;
    }
    Ok(response)
}

/// CORS preflight. The API authenticates with bearer tokens (never cookies),
/// so any origin may call it.
pub fn preflight() -> AppResult<Response> {
    let headers = Headers::new();
    headers.set("access-control-allow-origin", "*")?;
    headers.set(
        "access-control-allow-methods",
        "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    )?;
    headers.set(
        "access-control-allow-headers",
        "authorization, content-type, range, if-none-match, x-chunk-sha256",
    )?;
    headers.set("access-control-max-age", "86400")?;
    Ok(Response::empty()?.with_status(204).with_headers(headers))
}
