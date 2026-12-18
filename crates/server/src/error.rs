// Copyright (c) 2026 Abolfazlrwm
//! Error type used inside the Worker; always rendered with the v2 error envelope.

use chapar_core::ApiError;
use worker::wasm_bindgen::JsValue;
use worker::{console_error, Response};

#[derive(Debug)]
pub struct AppError(pub ApiError);

pub type AppResult<T> = std::result::Result<T, AppError>;

impl AppError {
    pub fn into_response(self) -> worker::Result<Response> {
        crate::http::raw_json(self.0.to_json(), self.0.status())
            .or_else(|_| Response::error("internal", 500))
    }
}

impl From<ApiError> for AppError {
    fn from(error: ApiError) -> Self {
        AppError(error)
    }
}

impl From<worker::Error> for AppError {
    fn from(error: worker::Error) -> Self {
        console_error!("runtime error: {error}");
        AppError(ApiError::internal())
    }
}

impl From<JsValue> for AppError {
    fn from(error: JsValue) -> Self {
        console_error!("javascript error: {error:?}");
        AppError(ApiError::internal())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(error: serde_json::Error) -> Self {
        console_error!("json error: {error}");
        AppError(ApiError::internal())
    }
}
