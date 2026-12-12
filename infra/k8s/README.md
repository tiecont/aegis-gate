# AegisGate Kubernetes Production Base (`infra/k8s/base`)

This directory contains the hardened Kustomize base manifests for AegisGate `v1.0.0` (Module 10).

## Contents

- `base/kustomization.yaml` — Kustomize entrypoint targeting namespace `aegisgate`.
- `base/edge-deployment.yaml` — `edge-server` Deployment (3+ replicas, `runAsNonRoot: true`, `readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, `capabilities: { drop: ["ALL"] }`) and LoadBalancer Service.
- `base/control-api-deployment.yaml` — `control-api` Deployment and ClusterIP Service.
- `base/config-publisher-deployment.yaml` — `config-publisher` Deployment and ClusterIP Service.
- `base/dashboard-deployment.yaml` — Next.js `dashboard` Deployment and ClusterIP Service.
- `base/network-policies.yaml` — Default-deny Ingress/Egress baseline (`default-deny-all`) plus explicit least-privilege flows:
  - DNS egress to `kube-system`
  - `edge` -> `config-publisher`, `control-api`, `nats`, `redis`, and public HTTPS (`443`, blocking RFC1918/loopback/metadata `169.254.0.0/16`)
  - `dashboard` -> `control-api`
  - `control-api` -> `postgres` and external OIDC IdP (`443`)
  - `config-publisher` -> `postgres` and `nats`
- `base/pdb-hpa.yaml` — `PodDisruptionBudget` and `HorizontalPodAutoscaler` (`autoscaling/v2`) for `edge`, `control-api`, and `dashboard`.

## Prerequisites (Secrets & Dependencies)

Create the namespace and provision all referenced Kubernetes Secrets via your external KMS / Vault / ExternalSecrets operator before applying:

- `aegisgate-edge-runtime-config` (`runtime.json`, mode `0400`)
- `aegisgate-edge-trust-bundle` (`trust.json`)
- `aegisgate-edge-snapshot` (`snapshot.json`)
- `aegisgate-edge-tls` (SNI leaf certs & `0400` keys)
- `aegisgate-origin-ca` (`origin-ca.pem`)
- `aegisgate-control-api-config` (`control-api-config.json`, mode `0400`)
- `aegisgate-control-api-tls`
- `aegisgate-oidc-ca` (`oidc-ca.pem`)
- `aegisgate-internal-token` (`internal-token`, >= 32-byte bearer secret)
- `aegisgate-config-publisher-config` (`config-publisher.json`, mode `0400`)
- `aegisgate-signing-key` (`signing-key.pem`, mode `0400`)
- `aegisgate-nats-client-tls`
- `aegisgate-dashboard-env` (`AEGIS_CONTROL_API_URL`)

## Deployment & Validation

```bash
# Render manifests with Kustomize
kubectl kustomize infra/k8s/base

# Create namespace and label operator ingress namespace for dashboard NetworkPolicy
kubectl create namespace aegisgate
kubectl apply -k infra/k8s/base
```

> [!NOTE]
> `edge-server`, `control-api`, and `config-publisher` bind their administrative/metrics listeners to `127.0.0.1` by default. In clusters where kubelet `httpGet` probes connect over the Pod IP without a service-mesh / loopback-forwarder sidecar, pair each pod with a local mTLS/probe sidecar or explicitly bind the private admin listener in your production overlay.

See [docs/runbooks/](../../docs/runbooks/) for incident response, key rotation, configuration rollback, and disaster recovery procedures.
