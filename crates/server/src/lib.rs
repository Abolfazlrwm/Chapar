// Copyright (c) 2026 Abolfazlrwm
//! Chapar 2 Cloudflare Worker.
//!
//! * `routes`       – public HTTP API under `/v2/`
//! * `conversation` – Durable Object owning one conversation's messages
//! * `inbox`        – Durable Object holding one account's live connections
//! * `media_store`  – Durable Object storing one uploaded file in chunks
//! * `keys`         – device public keys for end-to-end encrypted secret chats

mod admin;
mod conversation;
mod error;
mod http;
mod import;
mod inbox;
mod internal;
mod keys;
mod media_api;
mod media_store;
mod platform;
mod push;
mod routes;
mod social;
mod store;

pub use conversation::Conversation;
pub use inbox::Inbox;
pub use media_store::MediaStore;

use worker::{event, Context, Env, Request, Response, Result};

#[event(fetch)]
async fn fetch(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    let response = match routes::handle(req, env).await {
        Ok(response) => response,
        Err(error) => error.into_response()?,
    };
    http::finish(response)
}
