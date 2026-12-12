-- Modules 04-09 platform operations: TLS certificate metadata, API key hashes,
-- rate-limit policies, edge node heartbeats, and idempotent usage ledger.

CREATE TABLE IF NOT EXISTS tls_certificates (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL REFERENCES projects(id),
    domain_id uuid NOT NULL,
    fingerprint_sha256 text NOT NULL CHECK (fingerprint_sha256 ~ '^[0-9a-f]{64}$'),
    subject_alt_names text[] NOT NULL CHECK (cardinality(subject_alt_names) BETWEEN 1 AND 100),
    issuer text NOT NULL CHECK (
        length(issuer) BETWEEN 1 AND 512
        AND issuer !~* 'PRIVATE[[:space:]]+KEY'
        AND issuer NOT LIKE '%-----BEGIN%'
    ),
    not_before timestamptz NOT NULL,
    not_after timestamptz NOT NULL CHECK (not_after > not_before),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'rotated', 'revoked', 'expired')),
    secret_ref text NOT NULL CHECK (
        length(secret_ref) BETWEEN 1 AND 512
        AND secret_ref !~* 'PRIVATE[[:space:]]+KEY'
        AND secret_ref NOT LIKE '%-----BEGIN%'
    ),
    rotated_from_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, rotated_from_id) REFERENCES tls_certificates(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS tls_certificates_tenant_expiry
    ON tls_certificates(tenant_id, not_after, id);

CREATE TABLE IF NOT EXISTS api_keys (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL REFERENCES projects(id),
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 128),
    key_prefix text NOT NULL CHECK (length(key_prefix) = 8 AND key_prefix LIKE 'agk_%'),
    key_hash_sha256 text NOT NULL UNIQUE CHECK (key_hash_sha256 ~ '^[0-9a-f]{64}$'),
    scopes text[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 32),
    expires_at timestamptz CHECK (expires_at IS NULL OR expires_at > created_at),
    revoked_at timestamptz,
    created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 1024),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS api_keys_tenant_created
    ON api_keys(tenant_id, id);

CREATE TABLE IF NOT EXISTS rate_limit_policies (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL REFERENCES projects(id),
    policy_id text NOT NULL CHECK (length(policy_id) BETWEEN 1 AND 128),
    requests_per_minute integer NOT NULL CHECK (requests_per_minute BETWEEN 1 AND 1000000),
    burst integer NOT NULL CHECK (burst >= 1),
    fail_mode text NOT NULL CHECK (fail_mode IN ('closed', 'local_fallback')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id),
    UNIQUE (tenant_id, policy_id)
);

CREATE TABLE IF NOT EXISTS edge_node_heartbeats (
    node_id text PRIMARY KEY CHECK (length(node_id) BETWEEN 1 AND 128),
    deployment_id uuid NOT NULL REFERENCES projects(id),
    tenant_scope text[] NOT NULL DEFAULT '{}',
    applied_generation bigint NOT NULL CHECK (applied_generation BETWEEN 0 AND 9007199254740991),
    lkg_active boolean NOT NULL DEFAULT false,
    status text NOT NULL CHECK (status IN ('healthy', 'degraded', 'drifted', 'offline', 'bootstrapping')),
    last_seen_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS edge_node_heartbeats_deployment
    ON edge_node_heartbeats(deployment_id, node_id);

CREATE TABLE IF NOT EXISTS usage_ledger (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL REFERENCES projects(id),
    route_id uuid,
    dedupe_id text NOT NULL UNIQUE CHECK (length(dedupe_id) BETWEEN 1 AND 256),
    request_count bigint NOT NULL CHECK (request_count >= 0),
    bytes_in bigint NOT NULL CHECK (bytes_in >= 0),
    bytes_out bigint NOT NULL CHECK (bytes_out >= 0),
    status_2xx bigint NOT NULL CHECK (status_2xx >= 0),
    status_4xx bigint NOT NULL CHECK (status_4xx >= 0),
    status_5xx bigint NOT NULL CHECK (status_5xx >= 0),
    window_start timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS usage_ledger_tenant_window
    ON usage_ledger(tenant_id, window_start, recorded_at);

CREATE TABLE IF NOT EXISTS platform_mutation_keys (
    project_id uuid NOT NULL REFERENCES projects(id),
    issuer text NOT NULL,
    subject text NOT NULL,
    key text NOT NULL CHECK (length(key) BETWEEN 8 AND 128),
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    response jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, issuer, subject, key)
);
