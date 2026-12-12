//! Deterministic tenant-bound `(hostname, method, path)` router compiled from verified snapshots.

use edge_types::snapshot::{Envelope, Policy, SnapshotError, validate_payload};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompiledEndpoint {
    pub id: String,
    pub tenant_id: String,
    pub url: String,
    pub host: String,
    pub port: u16,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompiledPool {
    pub id: String,
    pub tenant_id: String,
    pub endpoints: Vec<CompiledEndpoint>,
}

#[derive(Clone, Debug)]
pub struct CompiledRoute {
    pub id: String,
    pub tenant_id: String,
    pub domain_id: String,
    pub path: String,
    pub methods: BTreeSet<String>,
    pub policy: Arc<Policy>,
    pub pool: Arc<CompiledPool>,
}

#[derive(Clone, Debug)]
struct CompiledDomain {
    id: String,
    tenant_id: String,
    verified_until_secs: i64,
    routes: Vec<CompiledRoute>,
}

#[derive(Clone, Debug)]
pub struct MatchedRoute<'a> {
    pub tenant_id: &'a str,
    pub domain_id: &'a str,
    pub route_id: &'a str,
    pub policy: &'a Policy,
    pub pool: &'a CompiledPool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RouteMatchError {
    HostNotFound,
    DomainExpired,
    PathNotFound,
    MethodNotAllowed,
}

#[derive(Clone, Debug)]
pub struct CompiledRouter {
    pub generation: u64,
    pub valid_from_secs: i64,
    pub expires_at_secs: i64,
    domains: BTreeMap<String, CompiledDomain>,
}

fn parse_origin_host_port(url: &str) -> Result<(String, u16), SnapshotError> {
    let rest = url.strip_prefix("https://").ok_or(SnapshotError::Origin)?;
    let authority = rest.split('/').next().unwrap_or(rest);
    if authority.is_empty() || authority.contains('@') {
        return Err(SnapshotError::Origin);
    }
    match authority.split_once(':') {
        Some((host, port_str)) => {
            let port = port_str.parse::<u16>().map_err(|_| SnapshotError::Origin)?;
            Ok((host.to_owned(), port))
        }
        None => Ok((authority.to_owned(), 443)),
    }
}

fn path_matches_prefix(route_path: &str, request_path: &str) -> bool {
    if route_path == "/" {
        return request_path.starts_with('/');
    }
    if route_path.ends_with('/') {
        return request_path.starts_with(route_path);
    }
    request_path == route_path
        || (request_path.starts_with(route_path)
            && request_path.as_bytes().get(route_path.len()) == Some(&b'/'))
}

impl CompiledRouter {
    /// Compiles a deterministic router from an already-verified `Envelope`.
    pub fn compile(env: &Envelope, now_unix_secs: i64) -> Result<Self, SnapshotError> {
        validate_payload(&env.payload, now_unix_secs)?;
        let valid_from_secs = edge_types::codec::parse_rfc3339_utc_secs(&env.valid_from)
            .map_err(|_| SnapshotError::Time)?;
        let expires_at_secs = edge_types::codec::parse_rfc3339_utc_secs(&env.expires_at)
            .map_err(|_| SnapshotError::Time)?;

        let mut domains = BTreeMap::new();

        for tenant in &env.payload.tenants {
            let mut domain_hosts: BTreeMap<&str, &str> = BTreeMap::new();
            for d in &tenant.domains {
                let verified_until_secs =
                    edge_types::codec::parse_rfc3339_utc_secs(&d.verified_until)
                        .map_err(|_| SnapshotError::DomainExpired)?;
                domain_hosts.insert(d.id.as_str(), d.hostname.as_str());
                domains.insert(
                    d.hostname.clone(),
                    CompiledDomain {
                        id: d.id.clone(),
                        tenant_id: tenant.id.clone(),
                        verified_until_secs,
                        routes: Vec::new(),
                    },
                );
            }

            let mut pools: BTreeMap<&str, Arc<CompiledPool>> = BTreeMap::new();
            for p in &tenant.origin_pools {
                let mut endpoints = Vec::with_capacity(p.endpoints.len());
                for ep in &p.endpoints {
                    let (host, port) = parse_origin_host_port(&ep.url)?;
                    endpoints.push(CompiledEndpoint {
                        id: ep.id.clone(),
                        tenant_id: tenant.id.clone(),
                        url: ep.url.clone(),
                        host,
                        port,
                    });
                }
                pools.insert(
                    p.id.as_str(),
                    Arc::new(CompiledPool {
                        id: p.id.clone(),
                        tenant_id: tenant.id.clone(),
                        endpoints,
                    }),
                );
            }

            let mut policies: BTreeMap<&str, Arc<Policy>> = BTreeMap::new();
            for pol in &tenant.policies {
                policies.insert(pol.id.as_str(), Arc::new(pol.clone()));
            }

            for r in &tenant.routes {
                let hostname = *domain_hosts
                    .get(r.domain_id.as_str())
                    .ok_or(SnapshotError::TenantReference)?;
                let pool = pools
                    .get(r.origin_pool_id.as_str())
                    .ok_or(SnapshotError::TenantReference)?
                    .clone();
                let policy = policies
                    .get(r.policy_id.as_str())
                    .ok_or(SnapshotError::TenantReference)?
                    .clone();
                let dom = domains
                    .get_mut(hostname)
                    .ok_or(SnapshotError::TenantReference)?;
                if dom.tenant_id != tenant.id
                    || pool.tenant_id != tenant.id
                    || policy.tenant_id != tenant.id
                {
                    return Err(SnapshotError::TenantReference);
                }
                dom.routes.push(CompiledRoute {
                    id: r.id.clone(),
                    tenant_id: tenant.id.clone(),
                    domain_id: dom.id.clone(),
                    path: r.path.clone(),
                    methods: r.methods.iter().cloned().collect(),
                    policy,
                    pool,
                });
            }
        }

        for dom in domains.values_mut() {
            dom.routes.sort_by(|a, b| {
                b.path
                    .len()
                    .cmp(&a.path.len())
                    .then_with(|| a.path.cmp(&b.path))
                    .then_with(|| a.id.cmp(&b.id))
            });
        }

        Ok(Self {
            generation: env.generation,
            valid_from_secs,
            expires_at_secs,
            domains,
        })
    }

    pub fn has_hostname(&self, hostname: &str) -> bool {
        self.domains.contains_key(hostname)
    }

    pub fn match_request(
        &self,
        hostname: &str,
        method: &str,
        raw_path: &str,
        now_unix_secs: i64,
    ) -> Result<MatchedRoute<'_>, RouteMatchError> {
        let dom = self
            .domains
            .get(hostname)
            .ok_or(RouteMatchError::HostNotFound)?;
        if dom.verified_until_secs <= now_unix_secs {
            return Err(RouteMatchError::DomainExpired);
        }
        let req_path = raw_path.split('?').next().unwrap_or(raw_path);
        let mut longest_len: Option<usize> = None;

        for route in &dom.routes {
            if !path_matches_prefix(&route.path, req_path) {
                continue;
            }
            match longest_len {
                None => longest_len = Some(route.path.len()),
                Some(len) if route.path.len() < len => break,
                Some(_) => {}
            }
            if route.methods.contains(method) {
                return Ok(MatchedRoute {
                    tenant_id: &route.tenant_id,
                    domain_id: &route.domain_id,
                    route_id: &route.id,
                    policy: &route.policy,
                    pool: &route.pool,
                });
            }
        }

        if longest_len.is_some() {
            Err(RouteMatchError::MethodNotAllowed)
        } else {
            Err(RouteMatchError::PathNotFound)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use edge_types::codec::{format_rfc3339_utc_secs, parse_rfc3339_utc_secs};
    use edge_types::snapshot::{
        Domain, Endpoint, OriginPool, Payload, Route, SCHEMA_VERSION, SNAPSHOT_CONTEXT, Tenant,
    };

    fn test_envelope(now: i64) -> Envelope {
        Envelope {
            schema_version: SCHEMA_VERSION.into(),
            context: SNAPSHOT_CONTEXT.into(),
            generation: 1,
            deployment_id: "deployment-local".into(),
            created_at: format_rfc3339_utc_secs(now),
            valid_from: format_rfc3339_utc_secs(now),
            expires_at: format_rfc3339_utc_secs(now + 3600),
            content_sha256: "0".repeat(64),
            signing_key_id: "key-a".into(),
            payload: Payload {
                tenants: vec![Tenant {
                    id: "tenant-a".into(),
                    domains: vec![Domain {
                        id: "dom-a".into(),
                        tenant_id: "tenant-a".into(),
                        hostname: "api.a.example".into(),
                        verified_until: format_rfc3339_utc_secs(now + 7200),
                    }],
                    origin_pools: vec![OriginPool {
                        id: "pool-a".into(),
                        tenant_id: "tenant-a".into(),
                        generation: 1,
                        endpoints: vec![Endpoint {
                            id: "ep-a".into(),
                            tenant_id: "tenant-a".into(),
                            url: "https://origin.a.example".into(),
                            generation: 1,
                        }],
                    }],
                    policies: vec![Policy {
                        id: "pol-a".into(),
                        tenant_id: "tenant-a".into(),
                        generation: 1,
                        auth_required: true,
                        jwt_issuer: "https://id.a.example".into(),
                        jwt_audience: "a-api".into(),
                        auth_mode: None,
                        api_key_hashes: None,
                        rate_limit_rpm: None,
                        rate_limit_burst: None,
                        rate_limit_fail_mode: None,
                        jwks_keys: None,
                    }],
                    routes: vec![
                        Route {
                            id: "r-root".into(),
                            tenant_id: "tenant-a".into(),
                            generation: 1,
                            domain_id: "dom-a".into(),
                            origin_pool_id: "pool-a".into(),
                            policy_id: "pol-a".into(),
                            path: "/v1".into(),
                            methods: vec!["GET".into()],
                        },
                        Route {
                            id: "r-items".into(),
                            tenant_id: "tenant-a".into(),
                            generation: 1,
                            domain_id: "dom-a".into(),
                            origin_pool_id: "pool-a".into(),
                            policy_id: "pol-a".into(),
                            path: "/v1/items".into(),
                            methods: vec!["POST".into()],
                        },
                    ],
                }],
            },
            signature: String::new(),
        }
    }

    #[test]
    fn longest_prefix_and_method_filtering_and_boundary() {
        let now = parse_rfc3339_utc_secs("2026-11-11T00:00:00Z").unwrap();
        let router = CompiledRouter::compile(&test_envelope(now), now).unwrap();

        let m1 = router
            .match_request("api.a.example", "GET", "/v1/other", now)
            .unwrap();
        assert_eq!(m1.route_id, "r-root");
        assert_eq!(m1.tenant_id, "tenant-a");

        let m2 = router
            .match_request("api.a.example", "POST", "/v1/items/42", now)
            .unwrap();
        assert_eq!(m2.route_id, "r-items");

        assert_eq!(
            router
                .match_request("api.a.example", "GET", "/v1/items", now)
                .unwrap_err(),
            RouteMatchError::MethodNotAllowed
        );
        // Must not prefix-match /v10 against /v1
        assert_eq!(
            router
                .match_request("api.a.example", "GET", "/v10", now)
                .unwrap_err(),
            RouteMatchError::PathNotFound
        );
        // Expired domain fails closed
        assert_eq!(
            router
                .match_request("api.a.example", "GET", "/v1", now + 7200)
                .unwrap_err(),
            RouteMatchError::DomainExpired
        );
        // Unknown host fails closed
        assert_eq!(
            router
                .match_request("unknown.example", "GET", "/v1", now)
                .unwrap_err(),
            RouteMatchError::HostNotFound
        );
    }
}
