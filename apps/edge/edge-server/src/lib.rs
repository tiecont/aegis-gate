//! Edge data plane library exposing authenticated proxy runtime, SSRF protection, strict HTTP/1.x filter, and metrics.

pub mod body;
pub mod config;
pub mod metrics;
pub mod runtime;
pub mod ssrf;
pub mod strict_h1;
