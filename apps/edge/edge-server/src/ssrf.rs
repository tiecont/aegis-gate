//! Dial-time SSRF protection (blocking loopback, private, link-local/metadata, CGNAT, ULA, multicast, unspecified).

use crate::metrics::EdgeMetrics;
use hyper_util::client::legacy::connect::dns::Name;
use std::{
    collections::BTreeMap,
    fmt,
    future::Future,
    io,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    pin::Pin,
    sync::{Arc, atomic::Ordering},
    task::{Context, Poll},
};
use tower_service::Service;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SsrfBlockReason {
    Unspecified,
    Loopback,
    PrivateRfc1918,
    LinkLocalOrMetadata,
    Cgnat,
    UniqueLocalIpv6,
    Multicast,
    ReservedOrSpecial,
}

impl fmt::Display for SsrfBlockReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Unspecified => "unspecified address",
            Self::Loopback => "loopback address",
            Self::PrivateRfc1918 => "private RFC1918 address",
            Self::LinkLocalOrMetadata => "link-local or metadata address",
            Self::Cgnat => "CGNAT address",
            Self::UniqueLocalIpv6 => "unique-local IPv6 address",
            Self::Multicast => "multicast address",
            Self::ReservedOrSpecial => "reserved or non-global address",
        })
    }
}

impl std::error::Error for SsrfBlockReason {}

fn validate_ipv4(v4: Ipv4Addr, allow_loopback_lab_origins: bool) -> Result<(), SsrfBlockReason> {
    let octets = v4.octets();
    if v4.is_unspecified() || octets[0] == 0 {
        return Err(SsrfBlockReason::Unspecified);
    }
    if v4.is_loopback() {
        return if allow_loopback_lab_origins {
            Ok(())
        } else {
            Err(SsrfBlockReason::Loopback)
        };
    }
    if v4.is_private() {
        return Err(SsrfBlockReason::PrivateRfc1918);
    }
    if v4.is_link_local() {
        return Err(SsrfBlockReason::LinkLocalOrMetadata);
    }
    if octets[0] == 100 && (octets[1] & 0xc0) == 64 {
        return Err(SsrfBlockReason::Cgnat);
    }
    if v4.is_multicast() {
        return Err(SsrfBlockReason::Multicast);
    }
    if v4.is_broadcast()
        || octets[0] >= 240
        || (octets[0] == 192 && octets[1] == 0 && octets[2] == 0)
        || (octets[0] == 192 && octets[1] == 0 && octets[2] == 2)
        || (octets[0] == 198 && (octets[1] == 18 || octets[1] == 19))
        || (octets[0] == 198 && octets[1] == 51 && octets[2] == 100)
        || (octets[0] == 203 && octets[1] == 0 && octets[2] == 113)
    {
        return Err(SsrfBlockReason::ReservedOrSpecial);
    }
    Ok(())
}

fn validate_ipv6(v6: Ipv6Addr, allow_loopback_lab_origins: bool) -> Result<(), SsrfBlockReason> {
    if v6.is_unspecified() {
        return Err(SsrfBlockReason::Unspecified);
    }
    if v6.is_loopback() {
        return if allow_loopback_lab_origins {
            Ok(())
        } else {
            Err(SsrfBlockReason::Loopback)
        };
    }
    if v6.is_multicast() {
        return Err(SsrfBlockReason::Multicast);
    }
    let segs = v6.segments();
    // Unicast link-local fe80::/10
    if (segs[0] & 0xffc0) == 0xfe80 {
        return Err(SsrfBlockReason::LinkLocalOrMetadata);
    }
    // Unique local fc00::/7
    if (segs[0] & 0xfe00) == 0xfc00 {
        return Err(SsrfBlockReason::UniqueLocalIpv6);
    }
    // IPv4-compatible ::/96 or documentation 2001:db8::/32
    if segs[0..6] == [0, 0, 0, 0, 0, 0] || (segs[0] == 0x2001 && segs[1] == 0x0db8) {
        return Err(SsrfBlockReason::ReservedOrSpecial);
    }
    Ok(())
}

/// Validates a concrete dial `IpAddr` (including canonicalizing IPv4-mapped IPv6 addresses).
pub fn validate_dial_ip(
    ip: IpAddr,
    allow_loopback_lab_origins: bool,
) -> Result<(), SsrfBlockReason> {
    match ip.to_canonical() {
        IpAddr::V4(v4) => validate_ipv4(v4, allow_loopback_lab_origins),
        IpAddr::V6(v6) => validate_ipv6(v6, allow_loopback_lab_origins),
    }
}

/// Dial-time DNS resolver enforcing SSRF IP policy before `TcpStream::connect`.
#[derive(Clone)]
pub struct SsrfSafeResolver {
    allow_loopback_lab_origins: bool,
    lab_origin_hosts: Arc<BTreeMap<String, IpAddr>>,
    metrics: Arc<EdgeMetrics>,
}

impl SsrfSafeResolver {
    pub fn new(
        allow_loopback_lab_origins: bool,
        lab_origin_hosts: BTreeMap<String, IpAddr>,
        metrics: Arc<EdgeMetrics>,
    ) -> Self {
        Self {
            allow_loopback_lab_origins,
            lab_origin_hosts: Arc::new(lab_origin_hosts),
            metrics,
        }
    }
}

impl Service<Name> for SsrfSafeResolver {
    type Response = std::vec::IntoIter<SocketAddr>;
    type Error = io::Error;
    type Future = Pin<Box<dyn Future<Output = Result<Self::Response, Self::Error>> + Send>>;

    fn poll_ready(&mut self, _: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn call(&mut self, name: Name) -> Self::Future {
        let host = name.as_str().to_ascii_lowercase();
        let allow_loopback = self.allow_loopback_lab_origins;
        let lab_hosts = self.lab_origin_hosts.clone();
        let metrics = self.metrics.clone();

        Box::pin(async move {
            if allow_loopback && let Some(&ip) = lab_hosts.get(&host) {
                if validate_dial_ip(ip, true).is_err() {
                    metrics.ssrf_blocked_total.fetch_add(1, Ordering::Relaxed);
                    return Err(io::Error::new(
                        io::ErrorKind::PermissionDenied,
                        "origin IP blocked by SSRF policy",
                    ));
                }
                return Ok(vec![SocketAddr::new(ip, 0)].into_iter());
            }

            let resolved = tokio::net::lookup_host((host.as_str(), 0)).await?;
            let mut addrs = Vec::new();
            for addr in resolved {
                if validate_dial_ip(addr.ip(), allow_loopback).is_err() {
                    metrics.ssrf_blocked_total.fetch_add(1, Ordering::Relaxed);
                    return Err(io::Error::new(
                        io::ErrorKind::PermissionDenied,
                        "origin IP blocked by SSRF policy",
                    ));
                }
                addrs.push(addr);
            }
            if addrs.is_empty() {
                return Err(io::Error::new(
                    io::ErrorKind::NotFound,
                    "origin DNS returned no addresses",
                ));
            }
            Ok(addrs.into_iter())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn negative_ssrf_blocks_loopback_private_metadata_ula_cgnat_multicast_unspecified() {
        let always_blocked = [
            "10.0.0.1",
            "172.16.0.1",
            "172.31.255.254",
            "192.168.1.1",
            "169.254.169.254",
            "::ffff:169.254.169.254",
            "::ffff:10.0.0.1",
            "100.64.0.1",
            "100.127.255.254",
            "fe80::1",
            "fc00::1",
            "fd12:3456:789a::1",
            "224.0.0.1",
            "ff02::1",
            "0.0.0.0",
            "::",
            "255.255.255.255",
        ];
        for ip_str in always_blocked {
            let ip: IpAddr = ip_str.parse().unwrap();
            assert!(
                validate_dial_ip(ip, false).is_err(),
                "must block {ip_str} in default mode"
            );
            assert!(
                validate_dial_ip(ip, true).is_err(),
                "must still block {ip_str} even with allow_loopback_lab_origins"
            );
        }

        for loopback in ["127.0.0.1", "127.0.0.2", "::1", "::ffff:127.0.0.1"] {
            let ip: IpAddr = loopback.parse().unwrap();
            assert_eq!(validate_dial_ip(ip, false), Err(SsrfBlockReason::Loopback));
            assert_eq!(validate_dial_ip(ip, true), Ok(()));
        }

        // Public global IPs pass
        for public in ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"] {
            let ip: IpAddr = public.parse().unwrap();
            assert_eq!(validate_dial_ip(ip, false), Ok(()));
        }
    }

    #[tokio::test]
    async fn negative_ssrf_resolver_blocks_dial_and_increments_metric() {
        let metrics = Arc::new(EdgeMetrics::default());
        let mut resolver = SsrfSafeResolver::new(false, BTreeMap::new(), metrics.clone());

        let loopback_name: Name = "127.0.0.1".parse().unwrap();
        let err = resolver.call(loopback_name).await.unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);

        let metadata_name: Name = "169.254.169.254".parse().unwrap();
        let err2 = resolver.call(metadata_name).await.unwrap_err();
        assert_eq!(err2.kind(), io::ErrorKind::PermissionDenied);

        assert_eq!(metrics.ssrf_blocked_total.load(Ordering::Relaxed), 2);
    }
}
