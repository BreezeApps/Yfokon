use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;

use crate::sync::SyncError;

/// An error of the API, as `{"error": "<code>"}`: the app translates the code.
#[derive(Debug)]
pub struct ApiError(pub StatusCode, pub &'static str);

impl ApiError {
    pub const UNAUTHORIZED: Self = Self(StatusCode::UNAUTHORIZED, "unauthorized");
    pub const FORBIDDEN: Self = Self(StatusCode::FORBIDDEN, "forbidden");
    pub const NOT_FOUND: Self = Self(StatusCode::NOT_FOUND, "not_found");
    pub const TOO_MANY: Self = Self(StatusCode::TOO_MANY_REQUESTS, "too_many_requests");
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

impl From<rusqlite::Error> for ApiError {
    fn from(error: rusqlite::Error) -> Self {
        tracing::error!("Database error: {error}");
        Self(StatusCode::INTERNAL_SERVER_ERROR, "internal")
    }
}

impl From<SyncError> for ApiError {
    fn from(error: SyncError) -> Self {
        match error {
            SyncError::Protocol => Self(StatusCode::UPGRADE_REQUIRED, "protocol"),
            SyncError::Invalid(what) => {
                tracing::warn!("Invalid sync request: {what}");
                Self(StatusCode::BAD_REQUEST, "invalid")
            }
            SyncError::Database(error) => error.into(),
        }
    }
}
