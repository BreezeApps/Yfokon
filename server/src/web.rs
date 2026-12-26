//! The web version of Yfokon, built by `pnpm build:web` and included in the program.

use axum::{
    http::{StatusCode, Uri, header},
    response::{IntoResponse, Response},
};
use rust_embed::RustEmbed;

use crate::error::ApiError;

/// Debug builds read the folder when a file is asked.
#[derive(RustEmbed)]
#[folder = "../dist-web"]
#[allow_missing = true]
struct Files;

pub async fn file(uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    if path.starts_with("api/") {
        return ApiError::NOT_FOUND.into_response();
    }
    let path = if path.is_empty() { "index.html" } else { path };
    let Some(file) = Files::get(path) else {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    };
    // The names of the files in assets/ change with their content
    let cache = if path.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let kind = mime_guess::from_path(path).first_or_octet_stream();
    (
        [(header::CONTENT_TYPE, kind.as_ref()), (header::CACHE_CONTROL, cache)],
        file.data,
    )
        .into_response()
}
