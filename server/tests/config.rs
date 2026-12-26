use std::collections::HashMap;
use yfokon_server::config::Config;

fn load(changes: &[(&str, Option<&str>)]) -> Result<Config, String> {
    let mut vars = HashMap::from([
        ("PUBLIC_URL", "https://taches.exemple.fr/"),
        ("DATA_DIR", "/data"),
        ("OIDC_ISSUER", "https://sso.exemple.fr"),
        ("OIDC_CLIENT_ID", "yfokon"),
        ("OIDC_CLIENT_SECRET", "secret"),
        ("ALLOWED_EMAILS", " Moi@Exemple.fr, autre@exemple.fr ,"),
    ]);
    for (key, value) in changes {
        match value {
            Some(value) => vars.insert(key, value),
            None => vars.remove(key),
        };
    }
    Config::from_vars(|key| vars.get(key).map(|value| value.to_string()))
}

#[test]
fn reads_a_complete_configuration() {
    let config = load(&[]).unwrap();
    assert_eq!(config.public_url, "https://taches.exemple.fr");
    assert_eq!(config.listen.to_string(), "127.0.0.1:8080");
    assert!(!config.trust_email);
    assert!(config.is_allowed("MOI@exemple.fr"));
    assert!(config.is_allowed("autre@exemple.fr"));
    assert!(!config.is_allowed("intrus@exemple.fr"));
    assert!(!config.is_allowed(""));
}

#[test]
fn names_every_missing_variable() {
    let error = load(&[("OIDC_ISSUER", None), ("ALLOWED_EMAILS", Some(" , "))]).unwrap_err();
    assert!(error.contains("OIDC_ISSUER"), "{error}");
    assert!(error.contains("ALLOWED_EMAILS"), "{error}");
    assert!(!error.contains("DATA_DIR"), "{error}");
}

#[test]
fn requires_https_except_on_localhost() {
    assert!(load(&[("PUBLIC_URL", Some("http://taches.exemple.fr"))]).is_err());
    assert!(load(&[("PUBLIC_URL", Some("http://localhost.evil.fr"))]).is_err());
    assert!(load(&[("PUBLIC_URL", Some("https://exemple.fr/yfokon"))]).is_err());
    assert!(load(&[("PUBLIC_URL", Some("http://localhost:8080"))]).is_ok());
}

#[test]
fn rejects_unreadable_values() {
    assert!(load(&[("LISTEN", Some("partout"))]).unwrap_err().contains("LISTEN"));
    assert!(load(&[("OIDC_TRUST_EMAIL", Some("oui"))]).unwrap_err().contains("OIDC_TRUST_EMAIL"));
    assert!(load(&[("OIDC_TRUST_EMAIL", Some("true"))]).unwrap().trust_email);
}

#[test]
fn administrators_are_enough_to_start() {
    assert!(load(&[("ALLOWED_EMAILS", None), ("ADMIN_EMAILS", Some("chef@exemple.fr"))]).is_ok());
}
