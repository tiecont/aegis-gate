package persistence

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"testing"
	"time"

	"aegisgate.dev/aegisgate/apps/control-api/internal/domain"
)

func TestIntegrationPlatformOperationsAndSecurityInvariants(t *testing.T) {
	s, dsn := localStore(t)
	ownerPool := testOwner(t, dsn)
	ctx := context.Background()

	ownerA := Principal{Issuer: "https://management.example/", Subject: "owner-a"}
	ownerB := Principal{Issuer: "https://management.example/", Subject: "owner-b"}
	viewerA := Principal{Issuer: ownerA.Issuer, Subject: "viewer-a"}

	orgA, err := s.CreateOrganization(ctx, ownerA, "Org A")
	if err != nil {
		t.Fatal(err)
	}
	if err = s.AddMember(testMFA(ownerA), ownerA, orgA, viewerA, domain.Viewer); err != nil {
		t.Fatal(err)
	}
	projA, err := s.CreateProject(ctx, ownerA, orgA, "Proj A")
	if err != nil {
		t.Fatal(err)
	}
	orgB, err := s.CreateOrganization(ctx, ownerB, "Org B")
	if err != nil {
		t.Fatal(err)
	}
	projB, err := s.CreateProject(ctx, ownerB, orgB, "Proj B")
	if err != nil {
		t.Fatal(err)
	}

	now := time.Now().UTC()
	domainID := "11111111-1111-4111-8111-111111111111"

	// 1. Certificates: create, expiry warning, rotation, PEM rejection, cross-tenant isolation.
	expiringCert, err := s.CreateTLSCertificate(testMFA(ownerA), ownerA, projA, "cert-create-1", domain.CertificateInput{
		DomainID:          domainID,
		FingerprintSHA256: strings.Repeat("a", 64),
		SubjectAltNames:   []string{"edge.example.com"},
		Issuer:            "CN=Aegis Root",
		NotBefore:         now.Add(-24 * time.Hour),
		NotAfter:          now.Add(10 * 24 * time.Hour),
		SecretRef:         "vault://kv/certs/edge-1",
	})
	if err != nil {
		t.Fatalf("create expiring cert: %v", err)
	}
	if !expiringCert.IsExpiringSoon {
		t.Fatal("expected is_expiring_soon=true for cert expiring in 10 days")
	}

	// PEM private key rejection.
	pemMarker := strings.Join([]string{"-----BEGIN", "PRIVATE", "KEY-----"}, " ") + "MIIE"
	if _, err = s.CreateTLSCertificate(testMFA(ownerA), ownerA, projA, "cert-pem-reject", domain.CertificateInput{
		DomainID:          domainID,
		FingerprintSHA256: strings.Repeat("b", 64),
		SubjectAltNames:   []string{"edge.example.com"},
		Issuer:            "CN=Aegis Root",
		NotBefore:         now.Add(-time.Hour),
		NotAfter:          now.Add(60 * 24 * time.Hour),
		SecretRef:         pemMarker,
	}); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("expected ErrInvalid for PEM private key, got %v", err)
	}

	// Rotate expiring cert -> creates replacement linked via rotated_from_id.
	rotatedCert, err := s.RotateTLSCertificate(testMFA(ownerA), ownerA, projA, expiringCert.ID, "cert-rotate-1", domain.CertificateInput{
		FingerprintSHA256: strings.Repeat("c", 64),
		Issuer:            "CN=Aegis Root",
		NotBefore:         now,
		NotAfter:          now.Add(90 * 24 * time.Hour),
		SecretRef:         "vault://kv/certs/edge-2",
	})
	if err != nil {
		t.Fatalf("rotate cert: %v", err)
	}
	if rotatedCert.RotatedFromID == nil || *rotatedCert.RotatedFromID != expiringCert.ID || rotatedCert.IsExpiringSoon {
		t.Fatalf("unexpected rotated cert: %+v", rotatedCert)
	}
	if _, err = s.ListTLSCertificates(ctx, ownerB, projA, "", 50); !errors.Is(err, domain.ErrDenied) {
		t.Fatalf("cross-tenant cert list allowed: %v", err)
	}

	// 2. API keys: CSPRNG token once, SHA-256 hash stored, redacted list, revoke + audit.
	exp := now.Add(30 * 24 * time.Hour)
	createdKey, err := s.CreateAPIKey(testMFA(ownerA), ownerA, projA, "apikey-create-1", "ci-bot", []string{"read", "routes:read"}, &exp)
	if err != nil {
		t.Fatalf("create api key: %v", err)
	}
	if !strings.HasPrefix(createdKey.Token, "agk_") || len(createdKey.Token) < 40 || len(createdKey.KeyPrefix) != 8 || !strings.HasPrefix(createdKey.Token, createdKey.KeyPrefix) {
		t.Fatalf("unexpected generated api key shape: prefix=%q tokenLen=%d", createdKey.KeyPrefix, len(createdKey.Token))
	}
	// Verify DB stores ONLY SHA-256 digest and NEVER raw token.
	var storedHash string
	if err = ownerPool.pool.QueryRow(ctx, "SELECT key_hash_sha256 FROM api_keys WHERE tenant_id=$1 AND id=$2", projA, createdKey.ID).Scan(&storedHash); err != nil {
		t.Fatal(err)
	}
	wantSum := sha256.Sum256([]byte(createdKey.Token))
	if storedHash != hex.EncodeToString(wantSum[:]) {
		t.Fatal("stored API key hash mismatch")
	}
	var mutationHits int
	if err = ownerPool.pool.QueryRow(ctx, "SELECT COUNT(*) FROM platform_mutation_keys WHERE project_id=$1 AND response::text LIKE $2", projA, "%"+createdKey.Token+"%").Scan(&mutationHits); err != nil || mutationHits != 0 {
		t.Fatalf("raw API key leaked into platform_mutation_keys: count=%d err=%v", mutationHits, err)
	}

	listedKeys, err := s.ListAPIKeys(ctx, viewerA, projA, "", 50)
	if err != nil || len(listedKeys) != 1 || listedKeys[0].Token != "" {
		t.Fatalf("list api keys unexpected: %+v err=%v", listedKeys, err)
	}
	if _, err = s.RevokeAPIKey(testMFA(ownerA), ownerA, projA, createdKey.ID, "apikey-revoke-1"); err != nil {
		t.Fatalf("revoke api key: %v", err)
	}
	if _, err = s.RevokeAPIKey(testMFA(ownerA), ownerA, projA, createdKey.ID, ""); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("expected ErrConflict on duplicate revoke, got %v", err)
	}
	if _, err = s.RevokeAPIKey(testMFA(ownerB), ownerB, projA, createdKey.ID, ""); !errors.Is(err, domain.ErrDenied) {
		t.Fatalf("cross-tenant api key revoke allowed: %v", err)
	}

	// 3. Rate-limit policies: upsert & list.
	rl, err := s.UpsertRateLimitPolicy(testMFA(ownerA), ownerA, projA, "rl-upsert-1", "edge-default", 5000, 250, "closed")
	if err != nil || rl.RequestsPerMinute != 5000 || rl.FailMode != "closed" {
		t.Fatalf("upsert rate limit failed: %+v err=%v", rl, err)
	}
	rlUpdated, err := s.UpsertRateLimitPolicy(testMFA(ownerA), ownerA, projA, "rl-upsert-2", "edge-default", 10000, 500, "local_fallback")
	if err != nil || rlUpdated.ID != rl.ID || rlUpdated.RequestsPerMinute != 10000 || rlUpdated.FailMode != "local_fallback" {
		t.Fatalf("upsert rate limit update failed: %+v err=%v", rlUpdated, err)
	}

	// 4. Edge node heartbeats & drift computation against published generation.
	if _, err = ownerPool.pool.Exec(ctx, "INSERT INTO config_deployments(project_id,generation) VALUES($1,3)", projA); err != nil {
		t.Fatal(err)
	}
	node, err := s.UpsertEdgeNodeHeartbeat(ctx, "edge-iad-01", projA, []string{projA}, 1, true, "degraded", now)
	if err != nil {
		t.Fatalf("upsert node heartbeat: %v", err)
	}
	if node.PublishedGeneration != 3 || node.GenerationDrift != 2 || !node.IsDrifted || !node.LKGActive {
		t.Fatalf("unexpected drift computation: %+v", node)
	}
	if _, err = s.UpsertEdgeNodeHeartbeat(ctx, "edge-iad-01", projB, []string{projB}, 1, false, "healthy", now); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("expected conflict on cross-deployment node hijack, got %v", err)
	}

	// 5. Usage ledger idempotency + aggregation.
	in := UsageIngestInput{
		TenantID:     projA,
		DedupeID:     "win-2026-12-12-001",
		RequestCount: 150,
		BytesIn:      1024,
		BytesOut:     4096,
		Status2xx:    140,
		Status4xx:    8,
		Status5xx:    2,
		WindowStart:  now.Add(-5 * time.Minute),
	}
	res1, err := s.IngestUsage(ctx, in)
	if err != nil || !res1.Accepted || res1.Deduplicated {
		t.Fatalf("first ingest unexpected: %+v err=%v", res1, err)
	}
	res2, err := s.IngestUsage(ctx, in)
	if err != nil || !res2.Accepted || !res2.Deduplicated {
		t.Fatalf("duplicate ingest unexpected: %+v err=%v", res2, err)
	}
	summary, err := s.ProjectUsageSummary(ctx, viewerA, projA, nil, nil)
	if err != nil || summary.RequestCount != 150 || summary.EntryCount != 1 {
		t.Fatalf("usage summary double-counted or wrong: %+v err=%v", summary, err)
	}
	if _, err = s.ProjectUsageSummary(ctx, ownerB, projA, nil, nil); !errors.Is(err, domain.ErrDenied) {
		t.Fatalf("cross-tenant usage read allowed: %v", err)
	}

	// Verify audit trail captured all platform mutations.
	auditEvents, err := s.Audit(ctx, ownerA, projA, 0, 50)
	if err != nil {
		t.Fatal(err)
	}
	seenActions := map[string]bool{}
	for _, ev := range auditEvents {
		seenActions[ev.Action] = true
	}
	for _, requiredAction := range []string{"certificate_create", "certificate_rotate", "api_key_create", "api_key_revoke", "rate_limit_upsert"} {
		if !seenActions[requiredAction] {
			t.Fatalf("missing audit action %q in %+v", requiredAction, auditEvents)
		}
	}
}
