//! The few pages shown outside the app, in French or in English.

use axum::{
    http::{HeaderMap, StatusCode, header},
    response::{Html, IntoResponse, Response},
};

pub struct Text {
    pub fr: &'static str,
    pub en: &'static str,
}

impl Text {
    pub fn pick(&self, headers: &HeaderMap) -> &'static str {
        let language = headers.get(header::ACCEPT_LANGUAGE).and_then(|value| value.to_str().ok());
        if language.is_some_and(|value| value.to_lowercase().starts_with("fr")) {
            self.fr
        } else {
            self.en
        }
    }
}

pub fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// `body` is HTML: escape what comes from outside.
pub fn page(status: StatusCode, body: &str) -> Response {
    let html = format!(
        r#"<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Yfokon</title>
<style>
:root {{ color-scheme: light dark; }}
body {{ font: 1.1rem/1.5 system-ui, sans-serif; max-width: 28rem; margin: 12vh auto; padding: 0 1.25rem; }}
.code {{ font-size: 2.25rem; font-weight: 700; letter-spacing: .3em; margin: 1rem 0; }}
button {{ font: inherit; font-weight: 600; padding: .7rem 1.4rem; border: 0; border-radius: .5rem; background: #155dfc; color: #fff; cursor: pointer; }}
</style>
</head>
<body>
<h1>Yfokon</h1>
{body}
</body>
</html>"#
    );
    (status, Html(html)).into_response()
}

pub fn message(status: StatusCode, headers: &HeaderMap, text: Text) -> Response {
    page(status, &format!("<p>{}</p>", escape(text.pick(headers))))
}
