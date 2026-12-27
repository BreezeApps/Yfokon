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
button, .button {{ display: inline-block; text-decoration: none; font: inherit; font-weight: 600; padding: .7rem 1.4rem; border: 0; border-radius: .5rem; background: #155dfc; color: #fff; cursor: pointer; }}
main.wide {{ font-size: 1rem; overflow-wrap: anywhere; max-width: 44rem; margin: 0 auto; }}
body:has(main.wide) {{ max-width: 44rem; margin: 2rem auto; }}
.wide h2 {{ font-size: 1.15rem; margin: 2.5rem 0 .5rem; }}
.wide ul {{ list-style: none; margin: 0; padding: 0; }}
.wide li {{ display: flex; flex-wrap: wrap; align-items: center; gap: .25rem 1rem; padding: .75rem 0; border-top: 1px solid #8884; }}
.wide li > div {{ flex: 1 1 14rem; min-width: 0; }}
.wide small, .wide dt {{ opacity: .75; }}
.wide button {{ font-size: .95rem; padding: .5rem .9rem; }}
.wide button.quiet {{ background: none; color: inherit; box-shadow: inset 0 0 0 1px #8888; }}
.wide button.danger {{ background: #c10007; }}
.wide input[type=email] {{ font: inherit; padding: .45rem .7rem; border: 1px solid #8888; border-radius: .5rem; flex: 1 1 14rem; min-width: 0; }}
.wide .row {{ display: flex; flex-wrap: wrap; gap: .75rem; margin: 1rem 0; }}
.wide dl {{ display: grid; grid-template-columns: auto 1fr; gap: .4rem 1.5rem; margin: 0; }}
.wide dd {{ margin: 0; font-weight: 600; }}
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
