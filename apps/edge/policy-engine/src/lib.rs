//! Bootstrap policy gate and runtime policy evaluation modules (routing, auth, rate limiting, circuit breaking).

pub mod auth;
pub mod circuit;
pub mod ratelimit;
pub mod router;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DenyReason {
    NoAuthenticatedConfiguration,
}

#[derive(Default)]
pub struct BootstrapGate;

impl BootstrapGate {
    pub fn readiness(&self) -> bool {
        false
    }

    pub fn authorize(&self) -> Result<(), DenyReason> {
        Err(DenyReason::NoAuthenticatedConfiguration)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn negative_bootstrap_never_authorizes_or_becomes_ready() {
        let gate = BootstrapGate;
        assert!(!gate.readiness());
        assert_eq!(
            gate.authorize(),
            Err(DenyReason::NoAuthenticatedConfiguration)
        );
    }
}
