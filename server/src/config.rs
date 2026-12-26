use std::{net::SocketAddr, path::PathBuf};

#[derive(Clone, Debug)]
pub struct Config {
    /// Without a slash at the end.
    pub public_url: String,
    pub listen: SocketAddr,
    pub data_dir: PathBuf,
    pub oidc_issuer: String,
    pub oidc_client_id: String,
    pub oidc_client_secret: String,
    /// In lowercase. They allow the other people from the administration page.
    pub admin_emails: Vec<String>,
    pub trust_email: bool,
}

const REQUIRED: [&str; 6] = [
    "PUBLIC_URL",
    "DATA_DIR",
    "OIDC_ISSUER",
    "OIDC_CLIENT_ID",
    "OIDC_CLIENT_SECRET",
    "ADMIN_EMAILS",
];

impl Config {
    /// Reads the configuration, or explains everything that is wrong with it.
    pub fn from_vars(get: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let text = |key: &str| get(key).unwrap_or_default().trim().to_string();
        let admin_emails: Vec<String> = text("ADMIN_EMAILS")
            .split(',')
            .map(|email| email.trim().to_lowercase())
            .filter(|email| !email.is_empty())
            .collect();

        let mut errors: Vec<String> = REQUIRED
            .iter()
            .filter(|key| match **key {
                "ADMIN_EMAILS" => admin_emails.is_empty(),
                key => text(key).is_empty(),
            })
            .map(|key| format!("{key} is missing"))
            .collect();

        let public_url = text("PUBLIC_URL").trim_end_matches('/').to_string();
        if !public_url.is_empty()
            && let Err(error) = check_public_url(&public_url)
        {
            errors.push(error);
        }
        let listen = match text("LISTEN").as_str() {
            "" => Some(SocketAddr::from(([127, 0, 0, 1], 8080))),
            value => value.parse().ok(),
        };
        if listen.is_none() {
            errors.push("LISTEN must be an address and a port, such as 0.0.0.0:8080".into());
        }
        let trust_email = match text("OIDC_TRUST_EMAIL").as_str() {
            "" | "false" => false,
            "true" => true,
            _ => {
                errors.push("OIDC_TRUST_EMAIL must be true or false".into());
                false
            }
        };

        match listen {
            Some(listen) if errors.is_empty() => Ok(Self {
                public_url,
                listen,
                data_dir: text("DATA_DIR").into(),
                oidc_issuer: text("OIDC_ISSUER"),
                oidc_client_id: text("OIDC_CLIENT_ID"),
                oidc_client_secret: text("OIDC_CLIENT_SECRET"),
                admin_emails,
                trust_email,
            }),
            _ => Err(errors.join("\n")),
        }
    }

    pub fn is_admin(&self, email: &str) -> bool {
        self.admin_emails.contains(&email.trim().to_lowercase())
    }

    /// Browsers only accept secure cookies over HTTPS. Without it, the server only runs on localhost.
    pub fn is_https(&self) -> bool {
        self.public_url.starts_with("https://")
    }
}

fn check_public_url(url: &str) -> Result<(), String> {
    let (scheme, host) = url.split_once("://").unwrap_or_default();
    let name = host.split(':').next().unwrap_or_default();
    if host.is_empty() || host.contains(['/', '?', '#', '@']) {
        return Err("PUBLIC_URL must be a plain address, such as https://tasks.example.com".into());
    }
    match scheme {
        "https" => Ok(()),
        "http" if name == "localhost" || name == "127.0.0.1" => Ok(()),
        _ => Err("PUBLIC_URL must start with https://".into()),
    }
}
