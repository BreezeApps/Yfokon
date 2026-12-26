pub mod config;
pub mod db;
pub mod sync;

use std::time::{SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};

/// 256 random bits, as text.
pub fn random_token() -> String {
    hex::encode(rand::random::<[u8; 32]>())
}

pub fn hash_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

/// Milliseconds since 1970, like JavaScript's Date.now().
pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as i64)
}
