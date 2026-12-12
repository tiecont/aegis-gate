package persistence

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"aegisgate.dev/aegisgate/apps/control-api/internal/domain"
	"aegisgate.dev/aegisgate/internal/contracts"
	"github.com/jackc/pgx/v5"
)

// TLSCertificate represents tenant-scoped TLS certificate metadata without private key material.
type TLSCertificate struct {
	ID                string    `json:"id"`
	TenantID          string    `json:"tenant_id"`
	DomainID          string    `json:"domain_id"`
	FingerprintSHA256 string    `json:"fingerprint_sha256"`
	SubjectAltNames   []string  `json:"subject_alt_names"`
	Issuer            string    `json:"issuer"`
	NotBefore         time.Time `json:"not_before"`
	NotAfter          time.Time `json:"not_after"`
	Status            string    `json:"status"`
	SecretRef         string    `json:"secret_ref"`
	RotatedFromID     *string   `json:"rotated_from_id,omitempty"`
	IsExpiringSoon    bool      `json:"is_expiring_soon"`
	CreatedAt         time.Time `json:"created_at"`
	UpdatedAt         time.Time `json:"updated_at"`
}

// APIKey represents a tenant-scoped API key. Token is populated only once on creation.
type APIKey struct {
	ID        string     `json:"id"`
	TenantID  string     `json:"tenant_id"`
	Name      string     `json:"name"`
	KeyPrefix string     `json:"key_prefix"`
	Scopes    []string   `json:"scopes"`
	ExpiresAt *time.Time `json:"expires_at,omitempty"`
	RevokedAt *time.Time `json:"revoked_at,omitempty"`
	CreatedBy string     `json:"created_by"`
	CreatedAt time.Time  `json:"created_at"`
	Token     string     `json:"token,omitempty"`
}

// RateLimitPolicy represents a tenant-scoped edge rate-limit configuration.
type RateLimitPolicy struct {
	ID                string    `json:"id"`
	TenantID          string    `json:"tenant_id"`
	PolicyID          string    `json:"policy_id"`
	RequestsPerMinute int       `json:"requests_per_minute"`
	Burst             int       `json:"burst"`
	FailMode          string    `json:"fail_mode"`
	CreatedAt         time.Time `json:"created_at"`
	UpdatedAt         time.Time `json:"updated_at"`
}

// EdgeNode describes an edge node heartbeat along with computed generation drift.
type EdgeNode struct {
	NodeID              string    `json:"node_id"`
	DeploymentID        string    `json:"deployment_id"`
	TenantScope         []string  `json:"tenant_scope"`
	AppliedGeneration   int64     `json:"applied_generation"`
	PublishedGeneration int64     `json:"published_generation"`
	GenerationDrift     int64     `json:"generation_drift"`
	IsDrifted           bool      `json:"is_drifted"`
	LKGActive           bool      `json:"lkg_active"`
	Status              string    `json:"status"`
	LastSeenAt          time.Time `json:"last_seen_at"`
	UpdatedAt           time.Time `json:"updated_at"`
}

// UsageIngestInput is a single deduplicated telemetry batch submitted by an edge node.
type UsageIngestInput struct {
	TenantID     string    `json:"tenant_id"`
	RouteID      *string   `json:"route_id,omitempty"`
	DedupeID     string    `json:"dedupe_id"`
	RequestCount int64     `json:"request_count"`
	BytesIn      int64     `json:"bytes_in"`
	BytesOut     int64     `json:"bytes_out"`
	Status2xx    int64     `json:"status_2xx"`
	Status4xx    int64     `json:"status_4xx"`
	Status5xx    int64     `json:"status_5xx"`
	WindowStart  time.Time `json:"window_start"`
}

// UsageIngestResult reports whether a usage batch was newly recorded or deduplicated.
type UsageIngestResult struct {
	DedupeID     string `json:"dedupe_id"`
	Accepted     bool   `json:"accepted"`
	Deduplicated bool   `json:"deduplicated"`
}

// UsageSummary contains per-project aggregated traffic and status counts.
type UsageSummary struct {
	TenantID     string `json:"tenant_id"`
	RequestCount int64  `json:"request_count"`
	BytesIn      int64  `json:"bytes_in"`
	BytesOut     int64  `json:"bytes_out"`
	Status2xx    int64  `json:"status_2xx"`
	Status4xx    int64  `json:"status_4xx"`
	Status5xx    int64  `json:"status_5xx"`
	EntryCount   int64  `json:"entry_count"`
}

// PlatformMetrics holds live control-plane operational gauges queried from PostgreSQL.
type PlatformMetrics struct {
	ExpiringCertificates int64
	DriftingNodes        int64
	LKGNodes             int64
	UsageLedgerEntries   int64
}

func computeExpiringSoon(status string, notAfter, now time.Time) bool {
	return (status == "active" || status == "pending") && notAfter.Before(now.Add(30*24*time.Hour))
}

func scanTLSCertificate(row pgx.Row, now time.Time) (TLSCertificate, error) {
	var c TLSCertificate
	err := row.Scan(
		&c.ID, &c.TenantID, &c.DomainID, &c.FingerprintSHA256, &c.SubjectAltNames,
		&c.Issuer, &c.NotBefore, &c.NotAfter, &c.Status, &c.SecretRef,
		&c.RotatedFromID, &c.CreatedAt, &c.UpdatedAt,
	)
	if err != nil {
		return TLSCertificate{}, opaque(err)
	}
	if c.SubjectAltNames == nil {
		c.SubjectAltNames = []string{}
	}
	c.IsExpiringSoon = computeExpiringSoon(c.Status, c.NotAfter, now)
	return c, nil
}

func scanAPIKey(row pgx.Row) (APIKey, error) {
	var k APIKey
	err := row.Scan(
		&k.ID, &k.TenantID, &k.Name, &k.KeyPrefix, &k.Scopes,
		&k.ExpiresAt, &k.RevokedAt, &k.CreatedBy, &k.CreatedAt,
	)
	if err != nil {
		return APIKey{}, opaque(err)
	}
	if k.Scopes == nil {
		k.Scopes = []string{}
	}
	return k, nil
}

func scanRateLimitPolicy(row pgx.Row) (RateLimitPolicy, error) {
	var p RateLimitPolicy
	err := row.Scan(
		&p.ID, &p.TenantID, &p.PolicyID, &p.RequestsPerMinute,
		&p.Burst, &p.FailMode, &p.CreatedAt, &p.UpdatedAt,
	)
	return p, opaque(err)
}

func platformKey(ctx context.Context, tx pgx.Tx, p Principal, project, key string, request any) (json.RawMessage, []byte, error) {
	if len(key) < 8 || len(key) > 128 {
		return nil, nil, domain.ErrInvalid
	}
	raw, _ := json.Marshal(request)
	sum := sha256.Sum256(raw)
	lock, _ := json.Marshal([]string{project, p.Issuer, p.Subject, key})
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,9))", string(lock)); err != nil {
		return nil, nil, opaque(err)
	}
	var hash []byte
	var response json.RawMessage
	err := tx.QueryRow(ctx, "SELECT request_hash,response FROM platform_mutation_keys WHERE project_id=$1 AND issuer=$2 AND subject=$3 AND key=$4", project, p.Issuer, p.Subject, key).Scan(&hash, &response)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, sum[:], nil
	}
	if err != nil {
		return nil, nil, opaque(err)
	}
	if subtle.ConstantTimeCompare(hash, sum[:]) != 1 {
		return nil, nil, domain.ErrConflict
	}
	return response, sum[:], nil
}

func savePlatformKey(ctx context.Context, tx pgx.Tx, p Principal, project, key string, hash []byte, value any) error {
	raw, _ := json.Marshal(value)
	_, err := tx.Exec(ctx, "INSERT INTO platform_mutation_keys(project_id,issuer,subject,key,request_hash,response) VALUES($1,$2,$3,$4,$5,$6)", project, p.Issuer, p.Subject, key, hash, raw)
	return opaque(err)
}

// CreateTLSCertificate records validated TLS certificate metadata without private keys.
func (s *Store) CreateTLSCertificate(ctx context.Context, p Principal, project, key string, input domain.CertificateInput) (TLSCertificate, error) {
	var out TLSCertificate
	if len(key) < 8 || len(key) > 128 {
		return out, domain.ErrInvalid
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return out, opaque(err)
	}
	defer tx.Rollback(ctx)
	org, err := scoped(ctx, tx, p, project, "policies")
	if err != nil {
		return out, err
	}
	if err = input.Validate(false); err != nil {
		return out, err
	}
	old, hash, err := platformKey(ctx, tx, p, project, key, []any{"cert_create", input})
	if err != nil {
		return out, err
	}
	if old != nil {
		if err = json.Unmarshal(old, &out); err != nil {
			return out, domain.ErrInvalid
		}
		out.IsExpiringSoon = computeExpiringSoon(out.Status, out.NotAfter, time.Now().UTC())
		return out, nil
	}
	id, err := contracts.RequestID()
	if err != nil {
		return out, err
	}
	now := time.Now().UTC()
	out, err = scanTLSCertificate(tx.QueryRow(ctx, `INSERT INTO tls_certificates(
		id,tenant_id,domain_id,fingerprint_sha256,subject_alt_names,issuer,not_before,not_after,status,secret_ref
	) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
	RETURNING id,tenant_id,domain_id,fingerprint_sha256,subject_alt_names,issuer,not_before,not_after,status,secret_ref,rotated_from_id,created_at,updated_at`,
		id, project, input.DomainID, input.FingerprintSHA256, input.SubjectAltNames, input.Issuer,
		input.NotBefore.UTC(), input.NotAfter.UTC(), input.Status, input.SecretRef), now)
	if err != nil {
		return out, err
	}
	if err = originAudit(ctx, tx, p, org, project, id, "certificate_create"); err != nil {
		return out, err
	}
	if err = savePlatformKey(ctx, tx, p, project, key, hash, out); err != nil {
		return out, err
	}
	return out, opaque(tx.Commit(ctx))
}

// ListTLSCertificates lists tenant certificates with expiry alerts evaluated against now + 30 days.
func (s *Store) ListTLSCertificates(ctx context.Context, p Principal, project, after string, limit int) ([]TLSCertificate, error) {
	if limit < 1 || limit > 100 {
		return nil, domain.ErrInvalid
	}
	if after == "" {
		after = "00000000-0000-0000-0000-000000000000"
	} else {
		var err error
		if after, err = domain.ValidateUUID(after); err != nil {
			return nil, domain.ErrInvalid
		}
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, opaque(err)
	}
	defer tx.Rollback(ctx)
	if _, err = scoped(ctx, tx, p, project, "read"); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT id,tenant_id,domain_id,fingerprint_sha256,subject_alt_names,issuer,not_before,not_after,status,secret_ref,rotated_from_id,created_at,updated_at
		FROM tls_certificates WHERE tenant_id=$1 AND id>$2 ORDER BY id LIMIT $3`, project, after, limit)
	if err != nil {
		return nil, opaque(err)
	}
	defer rows.Close()
	now := time.Now().UTC()
	items := []TLSCertificate{}
	for rows.Next() {
		item, err := scanTLSCertificate(rows, now)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, opaque(rows.Err())
}

// RotateTLSCertificate supersedes an existing certificate and links the replacement via rotated_from_id.
func (s *Store) RotateTLSCertificate(ctx context.Context, p Principal, project, certID, key string, input domain.CertificateInput) (TLSCertificate, error) {
	var out TLSCertificate
	if key != "" && (len(key) < 8 || len(key) > 128) {
		return out, domain.ErrInvalid
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return out, opaque(err)
	}
	defer tx.Rollback(ctx)
	org, err := scoped(ctx, tx, p, project, "policies")
	if err != nil {
		return out, err
	}
	normCertID, err := domain.ValidateUUID(certID)
	if err != nil {
		return out, domain.ErrInvalid
	}
	var hash []byte
	if key != "" {
		old, h, err := platformKey(ctx, tx, p, project, key, []any{"cert_rotate", normCertID, input})
		if err != nil {
			return out, err
		}
		if old != nil {
			if err = json.Unmarshal(old, &out); err != nil {
				return out, domain.ErrInvalid
			}
			out.IsExpiringSoon = computeExpiringSoon(out.Status, out.NotAfter, time.Now().UTC())
			return out, nil
		}
		hash = h
	}
	now := time.Now().UTC()
	existing, err := scanTLSCertificate(tx.QueryRow(ctx, `SELECT id,tenant_id,domain_id,fingerprint_sha256,subject_alt_names,issuer,not_before,not_after,status,secret_ref,rotated_from_id,created_at,updated_at
		FROM tls_certificates WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, project, normCertID), now)
	if err != nil {
		if errors.Is(err, domain.ErrDenied) {
			return out, denied(ctx, tx, p, org, project, "certificate_rotate_denied")
		}
		return out, err
	}
	if existing.Status == "rotated" || existing.Status == "revoked" {
		return out, domain.ErrConflict
	}
	if len(input.SubjectAltNames) == 0 {
		input.SubjectAltNames = append([]string(nil), existing.SubjectAltNames...)
	}
	input.DomainID = existing.DomainID
	input.Status = "active"
	if err = input.Validate(false); err != nil {
		return out, err
	}
	if _, err = tx.Exec(ctx, "UPDATE tls_certificates SET status='rotated',updated_at=now() WHERE tenant_id=$1 AND id=$2", project, normCertID); err != nil {
		return out, opaque(err)
	}
	newID, err := contracts.RequestID()
	if err != nil {
		return out, err
	}
	out, err = scanTLSCertificate(tx.QueryRow(ctx, `INSERT INTO tls_certificates(
		id,tenant_id,domain_id,fingerprint_sha256,subject_alt_names,issuer,not_before,not_after,status,secret_ref,rotated_from_id
	) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'active',$9,$10)
	RETURNING id,tenant_id,domain_id,fingerprint_sha256,subject_alt_names,issuer,not_before,not_after,status,secret_ref,rotated_from_id,created_at,updated_at`,
		newID, project, input.DomainID, input.FingerprintSHA256, input.SubjectAltNames, input.Issuer,
		input.NotBefore.UTC(), input.NotAfter.UTC(), input.SecretRef, normCertID), now)
	if err != nil {
		return out, err
	}
	if err = originAudit(ctx, tx, p, org, project, newID, "certificate_rotate"); err != nil {
		return out, err
	}
	if key != "" {
		if err = savePlatformKey(ctx, tx, p, project, key, hash, out); err != nil {
			return out, err
		}
	}
	return out, opaque(tx.Commit(ctx))
}

// CreateAPIKey generates a 32-byte CSPRNG API key with an agk_ prefix, stores only its
// SHA-256 hex digest and 8-character prefix, and returns the raw token once.
func (s *Store) CreateAPIKey(ctx context.Context, p Principal, project, key, name string, scopes []string, expiresAt *time.Time) (APIKey, error) {
	var out APIKey
	if len(key) < 8 || len(key) > 128 {
		return out, domain.ErrInvalid
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return out, opaque(err)
	}
	defer tx.Rollback(ctx)
	org, err := scoped(ctx, tx, p, project, "policies")
	if err != nil {
		return out, err
	}
	now := time.Now().UTC()
	normalizedScopes, err := domain.ValidateAPIKeyInput(name, scopes, expiresAt, now)
	if err != nil {
		return out, err
	}
	old, hash, err := platformKey(ctx, tx, p, project, key, []any{"api_key_create", name, normalizedScopes, expiresAt})
	if err != nil {
		return out, err
	}
	if old != nil {
		if err = json.Unmarshal(old, &out); err != nil {
			return out, domain.ErrInvalid
		}
		out.Token = ""
		return out, nil
	}
	var entropy [32]byte
	if _, err = rand.Read(entropy[:]); err != nil {
		return out, errors.New("randomness unavailable")
	}
	token := "agk_" + base64.RawURLEncoding.EncodeToString(entropy[:])
	prefix := token[:8]
	digest := sha256.Sum256([]byte(token))
	hashHex := hex.EncodeToString(digest[:])

	id, err := contracts.RequestID()
	if err != nil {
		return out, err
	}
	createdBy := p.Issuer + "|" + p.Subject
	var exp *time.Time
	if expiresAt != nil {
		utc := expiresAt.UTC()
		exp = &utc
	}
	out, err = scanAPIKey(tx.QueryRow(ctx, `INSERT INTO api_keys(
		id,tenant_id,name,key_prefix,key_hash_sha256,scopes,expires_at,created_by
	) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
	RETURNING id,tenant_id,name,key_prefix,scopes,expires_at,revoked_at,created_by,created_at`,
		id, project, name, prefix, hashHex, normalizedScopes, exp, createdBy))
	if err != nil {
		return out, err
	}
	if err = originAudit(ctx, tx, p, org, project, id, "api_key_create"); err != nil {
		return out, err
	}
	// Persist only redacted metadata in idempotency store; never store plaintext token.
	if err = savePlatformKey(ctx, tx, p, project, key, hash, out); err != nil {
		return out, err
	}
	if err = tx.Commit(ctx); err != nil {
		return APIKey{}, opaque(err)
	}
	out.Token = token
	return out, nil
}

// ListAPIKeys lists redacted API key metadata for a project without hashes or raw tokens.
func (s *Store) ListAPIKeys(ctx context.Context, p Principal, project, after string, limit int) ([]APIKey, error) {
	if limit < 1 || limit > 100 {
		return nil, domain.ErrInvalid
	}
	if after == "" {
		after = "00000000-0000-0000-0000-000000000000"
	} else {
		var err error
		if after, err = domain.ValidateUUID(after); err != nil {
			return nil, domain.ErrInvalid
		}
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, opaque(err)
	}
	defer tx.Rollback(ctx)
	if _, err = scoped(ctx, tx, p, project, "read"); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT id,tenant_id,name,key_prefix,scopes,expires_at,revoked_at,created_by,created_at
		FROM api_keys WHERE tenant_id=$1 AND id>$2 ORDER BY id LIMIT $3`, project, after, limit)
	if err != nil {
		return nil, opaque(err)
	}
	defer rows.Close()
	items := []APIKey{}
	for rows.Next() {
		item, err := scanAPIKey(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, opaque(rows.Err())
}

// RevokeAPIKey revokes a tenant API key and emits an audit event.
func (s *Store) RevokeAPIKey(ctx context.Context, p Principal, project, keyID, idempotencyKey string) (APIKey, error) {
	var out APIKey
	if idempotencyKey != "" && (len(idempotencyKey) < 8 || len(idempotencyKey) > 128) {
		return out, domain.ErrInvalid
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return out, opaque(err)
	}
	defer tx.Rollback(ctx)
	org, err := scoped(ctx, tx, p, project, "policies")
	if err != nil {
		return out, err
	}
	normID, err := domain.ValidateUUID(keyID)
	if err != nil {
		return out, domain.ErrInvalid
	}
	var hash []byte
	if idempotencyKey != "" {
		old, h, err := platformKey(ctx, tx, p, project, idempotencyKey, []string{"api_key_revoke", normID})
		if err != nil {
			return out, err
		}
		if old != nil {
			if err = json.Unmarshal(old, &out); err != nil {
				return out, domain.ErrInvalid
			}
			out.Token = ""
			return out, nil
		}
		hash = h
	}
	existing, err := scanAPIKey(tx.QueryRow(ctx, `SELECT id,tenant_id,name,key_prefix,scopes,expires_at,revoked_at,created_by,created_at
		FROM api_keys WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, project, normID))
	if err != nil {
		if errors.Is(err, domain.ErrDenied) {
			return out, denied(ctx, tx, p, org, project, "api_key_revoke_denied")
		}
		return out, err
	}
	if existing.RevokedAt != nil {
		return out, domain.ErrConflict
	}
	out, err = scanAPIKey(tx.QueryRow(ctx, `UPDATE api_keys SET revoked_at=now() WHERE tenant_id=$1 AND id=$2 AND revoked_at IS NULL
		RETURNING id,tenant_id,name,key_prefix,scopes,expires_at,revoked_at,created_by,created_at`, project, normID))
	if err != nil {
		return out, err
	}
	if err = originAudit(ctx, tx, p, org, project, normID, "api_key_revoke"); err != nil {
		return out, err
	}
	if idempotencyKey != "" {
		if err = savePlatformKey(ctx, tx, p, project, idempotencyKey, hash, out); err != nil {
			return out, err
		}
	}
	return out, opaque(tx.Commit(ctx))
}

// UpsertRateLimitPolicy creates or updates a tenant-scoped rate-limit policy.
func (s *Store) UpsertRateLimitPolicy(ctx context.Context, p Principal, project, idempotencyKey, policyID string, rpm, burst int, failMode string) (RateLimitPolicy, error) {
	var out RateLimitPolicy
	if idempotencyKey != "" && (len(idempotencyKey) < 8 || len(idempotencyKey) > 128) {
		return out, domain.ErrInvalid
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return out, opaque(err)
	}
	defer tx.Rollback(ctx)
	org, err := scoped(ctx, tx, p, project, "policies")
	if err != nil {
		return out, err
	}
	if err = domain.ValidateRateLimitInput(policyID, rpm, burst, failMode); err != nil {
		return out, err
	}
	var hash []byte
	if idempotencyKey != "" {
		old, h, err := platformKey(ctx, tx, p, project, idempotencyKey, []any{"rate_limit_upsert", policyID, rpm, burst, failMode})
		if err != nil {
			return out, err
		}
		if old != nil {
			if err = json.Unmarshal(old, &out); err != nil {
				return out, domain.ErrInvalid
			}
			return out, nil
		}
		hash = h
	}
	id, err := contracts.RequestID()
	if err != nil {
		return out, err
	}
	out, err = scanRateLimitPolicy(tx.QueryRow(ctx, `INSERT INTO rate_limit_policies(
		id,tenant_id,policy_id,requests_per_minute,burst,fail_mode
	) VALUES($1,$2,$3,$4,$5,$6)
	ON CONFLICT(tenant_id,policy_id) DO UPDATE
	SET requests_per_minute=EXCLUDED.requests_per_minute,
		burst=EXCLUDED.burst,
		fail_mode=EXCLUDED.fail_mode,
		updated_at=now()
	RETURNING id,tenant_id,policy_id,requests_per_minute,burst,fail_mode,created_at,updated_at`,
		id, project, policyID, rpm, burst, failMode))
	if err != nil {
		return out, err
	}
	if err = originAudit(ctx, tx, p, org, project, out.ID, "rate_limit_upsert"); err != nil {
		return out, err
	}
	if idempotencyKey != "" {
		if err = savePlatformKey(ctx, tx, p, project, idempotencyKey, hash, out); err != nil {
			return out, err
		}
	}
	return out, opaque(tx.Commit(ctx))
}

// ListRateLimitPolicies lists tenant-scoped rate-limit policies.
func (s *Store) ListRateLimitPolicies(ctx context.Context, p Principal, project, after string, limit int) ([]RateLimitPolicy, error) {
	if limit < 1 || limit > 100 {
		return nil, domain.ErrInvalid
	}
	if after == "" {
		after = "00000000-0000-0000-0000-000000000000"
	} else {
		var err error
		if after, err = domain.ValidateUUID(after); err != nil {
			return nil, domain.ErrInvalid
		}
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, opaque(err)
	}
	defer tx.Rollback(ctx)
	if _, err = scoped(ctx, tx, p, project, "read"); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT id,tenant_id,policy_id,requests_per_minute,burst,fail_mode,created_at,updated_at
		FROM rate_limit_policies WHERE tenant_id=$1 AND id>$2 ORDER BY id LIMIT $3`, project, after, limit)
	if err != nil {
		return nil, opaque(err)
	}
	defer rows.Close()
	items := []RateLimitPolicy{}
	for rows.Next() {
		item, err := scanRateLimitPolicy(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, opaque(rows.Err())
}

// UpsertEdgeNodeHeartbeat updates or inserts an edge node heartbeat and computes generation drift.
func (s *Store) UpsertEdgeNodeHeartbeat(ctx context.Context, nodeID, deploymentID string, tenantScope []string, appliedGen int64, lkgActive bool, status string, lastSeenAt time.Time) (EdgeNode, error) {
	var out EdgeNode
	depID, normScope, err := domain.ValidateNodeHeartbeatInput(nodeID, deploymentID, tenantScope, appliedGen, status, lastSeenAt)
	if err != nil {
		return out, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return out, opaque(err)
	}
	defer tx.Rollback(ctx)
	err = tx.QueryRow(ctx, `INSERT INTO edge_node_heartbeats(
		node_id,deployment_id,tenant_scope,applied_generation,lkg_active,status,last_seen_at,updated_at
	) VALUES($1,$2,$3,$4,$5,$6,$7,now())
	ON CONFLICT(node_id) DO UPDATE
	SET tenant_scope=EXCLUDED.tenant_scope,
		applied_generation=EXCLUDED.applied_generation,
		lkg_active=EXCLUDED.lkg_active,
		status=EXCLUDED.status,
		last_seen_at=EXCLUDED.last_seen_at,
		updated_at=now()
	WHERE edge_node_heartbeats.deployment_id=EXCLUDED.deployment_id
	RETURNING node_id,deployment_id,tenant_scope,applied_generation,lkg_active,status,last_seen_at,updated_at`,
		nodeID, depID, normScope, appliedGen, lkgActive, status, lastSeenAt.UTC()).
		Scan(&out.NodeID, &out.DeploymentID, &out.TenantScope, &out.AppliedGeneration, &out.LKGActive, &out.Status, &out.LastSeenAt, &out.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, domain.ErrConflict
	}
	if err != nil {
		return out, opaque(err)
	}
	if out.TenantScope == nil {
		out.TenantScope = []string{}
	}
	if err = tx.QueryRow(ctx, "SELECT COALESCE((SELECT generation FROM config_deployments WHERE project_id=$1),0)", depID).Scan(&out.PublishedGeneration); err != nil {
		return out, opaque(err)
	}
	out.GenerationDrift = out.PublishedGeneration - out.AppliedGeneration
	out.IsDrifted = out.PublishedGeneration != out.AppliedGeneration || out.Status == "drifted"
	return out, opaque(tx.Commit(ctx))
}

// ListEdgeNodes lists edge node heartbeats and drift status for an authorized project.
func (s *Store) ListEdgeNodes(ctx context.Context, p Principal, project, after string, limit int) ([]EdgeNode, error) {
	if limit < 1 || limit > 100 {
		return nil, domain.ErrInvalid
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, opaque(err)
	}
	defer tx.Rollback(ctx)
	if _, err = scoped(ctx, tx, p, project, "read"); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT h.node_id,h.deployment_id,h.tenant_scope,h.applied_generation,COALESCE(d.generation,0),h.lkg_active,h.status,h.last_seen_at,h.updated_at
		FROM edge_node_heartbeats h
		LEFT JOIN config_deployments d ON d.project_id=h.deployment_id
		WHERE h.deployment_id=$1 AND h.node_id>$2
		ORDER BY h.node_id LIMIT $3`, project, after, limit)
	if err != nil {
		return nil, opaque(err)
	}
	defer rows.Close()
	items := []EdgeNode{}
	for rows.Next() {
		var item EdgeNode
		if err = rows.Scan(&item.NodeID, &item.DeploymentID, &item.TenantScope, &item.AppliedGeneration, &item.PublishedGeneration, &item.LKGActive, &item.Status, &item.LastSeenAt, &item.UpdatedAt); err != nil {
			return nil, opaque(err)
		}
		if item.TenantScope == nil {
			item.TenantScope = []string{}
		}
		item.GenerationDrift = item.PublishedGeneration - item.AppliedGeneration
		item.IsDrifted = item.PublishedGeneration != item.AppliedGeneration || item.Status == "drifted"
		items = append(items, item)
	}
	return items, opaque(rows.Err())
}

// IngestUsage performs idempotent usage ledger ingestion keyed by dedupe_id.
func (s *Store) IngestUsage(ctx context.Context, in UsageIngestInput) (UsageIngestResult, error) {
	var out UsageIngestResult
	tenantID, routeID, err := domain.ValidateUsageIngestInput(
		in.TenantID, in.RouteID, in.DedupeID,
		in.RequestCount, in.BytesIn, in.BytesOut, in.Status2xx, in.Status4xx, in.Status5xx,
		in.WindowStart,
	)
	if err != nil {
		return out, err
	}
	id, err := contracts.RequestID()
	if err != nil {
		return out, err
	}
	tag, err := s.pool.Exec(ctx, `INSERT INTO usage_ledger(
		id,tenant_id,route_id,dedupe_id,request_count,bytes_in,bytes_out,status_2xx,status_4xx,status_5xx,window_start
	) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
	ON CONFLICT(dedupe_id) DO NOTHING`,
		id, tenantID, routeID, in.DedupeID,
		in.RequestCount, in.BytesIn, in.BytesOut, in.Status2xx, in.Status4xx, in.Status5xx,
		in.WindowStart.UTC(),
	)
	if err != nil {
		return out, opaque(err)
	}
	return UsageIngestResult{
		DedupeID:     in.DedupeID,
		Accepted:     true,
		Deduplicated: tag.RowsAffected() == 0,
	}, nil
}

// ProjectUsageSummary computes aggregated request and byte totals for an authorized project.
func (s *Store) ProjectUsageSummary(ctx context.Context, p Principal, project string, from, to *time.Time) (UsageSummary, error) {
	var out UsageSummary
	if from != nil && to != nil && to.Before(*from) {
		return out, domain.ErrInvalid
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return out, opaque(err)
	}
	defer tx.Rollback(ctx)
	if _, err = scoped(ctx, tx, p, project, "read"); err != nil {
		return out, err
	}
	out.TenantID = project
	err = tx.QueryRow(ctx, `SELECT
		COALESCE(SUM(request_count),0),
		COALESCE(SUM(bytes_in),0),
		COALESCE(SUM(bytes_out),0),
		COALESCE(SUM(status_2xx),0),
		COALESCE(SUM(status_4xx),0),
		COALESCE(SUM(status_5xx),0),
		COUNT(*)
		FROM usage_ledger
		WHERE tenant_id=$1
		  AND ($2::timestamptz IS NULL OR window_start>=$2)
		  AND ($3::timestamptz IS NULL OR window_start<=$3)`,
		project, from, to).
		Scan(&out.RequestCount, &out.BytesIn, &out.BytesOut, &out.Status2xx, &out.Status4xx, &out.Status5xx, &out.EntryCount)
	return out, opaque(err)
}

// ReadPlatformMetrics queries live operational gauges for Prometheus exposition.
func (s *Store) ReadPlatformMetrics(ctx context.Context) (PlatformMetrics, error) {
	var m PlatformMetrics
	if err := s.pool.QueryRow(ctx, `SELECT
		(SELECT COUNT(*) FROM tls_certificates WHERE status IN ('pending','active') AND not_after < now() + interval '30 days'),
		(SELECT COUNT(*) FROM edge_node_heartbeats h LEFT JOIN config_deployments d ON d.project_id=h.deployment_id WHERE h.applied_generation <> COALESCE(d.generation,0) OR h.status='drifted'),
		(SELECT COUNT(*) FROM edge_node_heartbeats WHERE lkg_active),
		(SELECT COUNT(*) FROM usage_ledger)`).
		Scan(&m.ExpiringCertificates, &m.DriftingNodes, &m.LKGNodes, &m.UsageLedgerEntries); err != nil {
		return PlatformMetrics{}, opaque(err)
	}
	return m, nil
}
