use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};

use axum::{
    extract::{ConnectInfo, FromRequestParts},
    http::request::Parts,
};

const WINDOW: Duration = Duration::from_secs(60);

/// Counts the requests of each address, by minute.
#[derive(Default)]
pub struct Limiter(Mutex<HashMap<(IpAddr, &'static str), (Instant, u32)>>);

impl Limiter {
    pub fn allow(&self, ip: IpAddr, action: &'static str, max: u32) -> bool {
        let now = Instant::now();
        let mut counts = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        counts.retain(|_, (start, _)| now.duration_since(*start) < WINDOW);
        let (_, count) = counts.entry((ip, action)).or_insert((now, 0));
        *count += 1;
        *count <= max
    }
}

/// Address of the visitor. Behind a proxy, it is the last one of X-Forwarded-For: the proxy adds it,
/// while the visitor can write anything before.
pub struct ClientIp(pub IpAddr);

impl<S: Sync> FromRequestParts<S> for ClientIp {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Self::Rejection> {
        let forwarded = parts
            .headers
            .get_all("x-forwarded-for")
            .iter()
            .next_back()
            .and_then(|value| value.to_str().ok()?.rsplit(',').next()?.trim().parse().ok());
        let peer = parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|info| info.0.ip());
        Ok(Self(forwarded.or(peer).unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED))))
    }
}
