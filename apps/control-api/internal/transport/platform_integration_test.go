package transport

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"aegisgate.dev/aegisgate/apps/control-api/internal/persistence"
)

func TestIntegrationPlatformOperationsNegativeAndMetrics(t *testing.T) {
	const internalToken = "internal-test-bearer-token-32bytes-minimum"
	lab := newAdminLabWithInternalToken(t, internalToken)
	ownerA := lab.client(t, "owner-a")
	ownerB := lab.client(t, "owner-b")
	viewerA := lab.client(t, "viewer-a")

	call := func(c *http.Client, method, path, body string, headers map[string]string, want int) []byte {
		t.Helper()
		status, raw, _ := lab.request(t, c, method, path, body, headers)
		if status != want {
			t.Fatalf("%s %s status=%d want=%d body=%s", method, path, status, want, raw)
		}
		return raw
	}
	create := func(c *http.Client, path, body string) string {
		t.Helper()
		raw := call(c, "POST", path, body, nil, 200)
		var out struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(raw, &out) != nil || out.ID == "" {
			t.Fatalf("missing id in %s", raw)
		}
		return out.ID
	}

	orgA := create(ownerA, "/v1/organizations", `{"name":"Platform A"}`)
	orgB := create(ownerB, "/v1/organizations", `{"name":"Platform B"}`)
	projA := create(ownerA, "/v1/organizations/"+orgA+"/projects", `{"name":"Prod A"}`)
	_ = create(ownerB, "/v1/organizations/"+orgB+"/projects", `{"name":"Prod B"}`)
	memberBody, _ := json.Marshal(map[string]string{"issuer": lab.idp.URL, "subject": "viewer-a", "role": "viewer"})
	call(ownerA, "POST", "/v1/organizations/"+orgA+"/members", string(memberBody), nil, 200)

	base := "/v1/projects/" + projA
	domainID := "11111111-1111-4111-8111-111111111111"
	now := time.Now().UTC().Truncate(time.Second)

	// 1. Certificates: reject PEM private key (400), create expiring cert, list, rotate, cross-tenant (404).
	pemSecret := strings.Join([]string{"-----BEGIN", "RSA", "PRIVATE", "KEY-----"}, " ")
	badCertPEM := fmt.Sprintf(`{"domain_id":%q,"fingerprint_sha256":%q,"subject_alt_names":["app.example.com"],"issuer":"CN=Aegis","not_before":%q,"not_after":%q,"secret_ref":%q}`,
		domainID, strings.Repeat("a", 64), now.Add(-time.Hour).Format(time.RFC3339), now.Add(48*time.Hour).Format(time.RFC3339), pemSecret)
	call(ownerA, "POST", base+"/certificates", badCertPEM, map[string]string{"Idempotency-Key": "cert-bad-pem-1"}, 400)

	badEmptySecret := fmt.Sprintf(`{"domain_id":%q,"fingerprint_sha256":%q,"subject_alt_names":["app.example.com"],"issuer":"CN=Aegis","not_before":%q,"not_after":%q,"secret_ref":""}`,
		domainID, strings.Repeat("a", 64), now.Add(-time.Hour).Format(time.RFC3339), now.Add(48*time.Hour).Format(time.RFC3339))
	call(ownerA, "POST", base+"/certificates", badEmptySecret, map[string]string{"Idempotency-Key": "cert-empty-ref-1"}, 400)

	expiringBody := fmt.Sprintf(`{"domain_id":%q,"fingerprint_sha256":%q,"subject_alt_names":["app.example.com"],"issuer":"CN=Aegis","not_before":%q,"not_after":%q,"secret_ref":"vault://kv/tls/cert-a"}`,
		domainID, strings.Repeat("a", 64), now.Add(-time.Hour).Format(time.RFC3339), now.Add(7*24*time.Hour).Format(time.RFC3339))
	raw := call(ownerA, "POST", base+"/certificates", expiringBody, map[string]string{"Idempotency-Key": "cert-create-http-1"}, 200)
	var cert1 persistence.TLSCertificate
	if json.Unmarshal(raw, &cert1) != nil || !cert1.IsExpiringSoon {
		t.Fatalf("unexpected created cert: %s", raw)
	}

	rotateBody := fmt.Sprintf(`{"fingerprint_sha256":%q,"issuer":"CN=Aegis","not_before":%q,"not_after":%q,"secret_ref":"vault://kv/tls/cert-b"}`,
		strings.Repeat("b", 64), now.Format(time.RFC3339), now.Add(90*24*time.Hour).Format(time.RFC3339))
	raw = call(ownerA, "POST", base+"/certificates/"+cert1.ID+"/rotate", rotateBody, map[string]string{"Idempotency-Key": "cert-rotate-http-1"}, 200)
	var cert2 persistence.TLSCertificate
	if json.Unmarshal(raw, &cert2) != nil || cert2.RotatedFromID == nil || *cert2.RotatedFromID != cert1.ID || cert2.IsExpiringSoon {
		t.Fatalf("unexpected rotated cert: %s", raw)
	}

	// Add one active expiring cert so expiring gauge > 0 for /metrics test.
	expiringActive := fmt.Sprintf(`{"domain_id":%q,"fingerprint_sha256":%q,"subject_alt_names":["soon.example.com"],"issuer":"CN=Aegis","not_before":%q,"not_after":%q,"secret_ref":"vault://kv/tls/cert-soon"}`,
		domainID, strings.Repeat("d", 64), now.Add(-time.Hour).Format(time.RFC3339), now.Add(5*24*time.Hour).Format(time.RFC3339))
	call(ownerA, "POST", base+"/certificates", expiringActive, map[string]string{"Idempotency-Key": "cert-create-soon-1"}, 200)

	// Cross-tenant and viewer RBAC on certificates.
	call(ownerB, "GET", base+"/certificates", "", map[string]string{"X-Tenant-ID": projA}, 404)
	call(ownerB, "POST", base+"/certificates", expiringBody, map[string]string{"Idempotency-Key": "cert-bola-1"}, 404)
	call(ownerB, "POST", base+"/certificates/"+cert2.ID+"/rotate", rotateBody, nil, 404)
	call(viewerA, "GET", base+"/certificates", "", nil, 200)
	call(viewerA, "POST", base+"/certificates", expiringBody, map[string]string{"Idempotency-Key": "cert-viewer-1"}, 404)

	// 2. API Keys: create (returns token once), list (redacted), revoke + audit, cross-tenant (404).
	raw = call(ownerA, "POST", base+"/api-keys", `{"name":"deploy-key","scopes":["read","config:read"]}`, map[string]string{"Idempotency-Key": "apikey-http-1"}, 200)
	var createdKey persistence.APIKey
	if json.Unmarshal(raw, &createdKey) != nil || !strings.HasPrefix(createdKey.Token, "agk_") || len(createdKey.KeyPrefix) != 8 {
		t.Fatalf("unexpected api key response: %s", raw)
	}
	raw = call(ownerA, "GET", base+"/api-keys", "", nil, 200)
	if strings.Contains(string(raw), createdKey.Token) || strings.Contains(string(raw), "key_hash") {
		t.Fatalf("api key token or hash leaked in GET: %s", raw)
	}
	call(ownerB, "GET", base+"/api-keys", "", nil, 404)
	call(ownerB, "POST", base+"/api-keys/"+createdKey.ID+"/revoke", "", nil, 404)
	call(viewerA, "POST", base+"/api-keys", `{"name":"v","scopes":["read"]}`, map[string]string{"Idempotency-Key": "apikey-viewer-1"}, 404)
	raw = call(ownerA, "POST", base+"/api-keys/"+createdKey.ID+"/revoke", "", nil, 200)
	var revokedKey persistence.APIKey
	if json.Unmarshal(raw, &revokedKey) != nil || revokedKey.RevokedAt == nil || revokedKey.Token != "" {
		t.Fatalf("unexpected revoked api key: %s", raw)
	}

	// 3. Rate limits: upsert, invalid bounds (400), list, cross-tenant (404).
	call(ownerA, "POST", base+"/rate-limits", `{"policy_id":"default","requests_per_minute":0,"burst":10,"fail_mode":"closed"}`, nil, 400)
	call(ownerA, "POST", base+"/rate-limits", `{"policy_id":"default","requests_per_minute":100,"burst":10,"fail_mode":"open"}`, nil, 400)
	call(ownerA, "POST", base+"/rate-limits", `{"policy_id":"default","requests_per_minute":500,"burst":50,"fail_mode":"local_fallback"}`, nil, 200)
	call(ownerA, "GET", base+"/rate-limits", "", nil, 200)
	call(ownerB, "GET", base+"/rate-limits", "", nil, 404)
	call(ownerB, "POST", base+"/rate-limits", `{"policy_id":"default","requests_per_minute":500,"burst":50,"fail_mode":"closed"}`, nil, 404)

	// 4. Internal bearer endpoints: reject bad/missing bearer (401), accept valid bearer, drift & usage dedupe.
	internalReq := func(path, body, bearer string, want int) []byte {
		t.Helper()
		req, err := http.NewRequest("POST", lab.server.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		if bearer != "" {
			req.Header.Set("Authorization", bearer)
		}
		resp, err := lab.server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		out, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != want {
			t.Fatalf("POST %s status=%d want=%d body=%s", path, resp.StatusCode, want, out)
		}
		assertResponseContract(t, "POST", path, resp.StatusCode, out)
		return out
	}

	// Seed published generation = 2 for projA to verify drift calculation.
	if _, err := lab.pool.Exec(context.Background(), "INSERT INTO config_deployments(project_id,generation) VALUES($1,2)", projA); err != nil {
		t.Fatal(err)
	}

	hbBody := fmt.Sprintf(`{"node_id":"edge-01","deployment_id":%q,"tenant_scope":[%q],"applied_generation":1,"lkg_active":true,"status":"degraded","last_seen_at":%q}`,
		projA, projA, now.Format(time.RFC3339))
	internalReq("/v1/internal/nodes/heartbeat", hbBody, "", 401)
	internalReq("/v1/internal/nodes/heartbeat", hbBody, "Bearer weak-token", 401)
	raw = internalReq("/v1/internal/nodes/heartbeat", hbBody, "Bearer "+internalToken, 200)
	var node persistence.EdgeNode
	if json.Unmarshal(raw, &node) != nil || node.PublishedGeneration != 2 || node.GenerationDrift != 1 || !node.IsDrifted || !node.LKGActive {
		t.Fatalf("unexpected heartbeat response: %s", raw)
	}

	raw = call(ownerA, "GET", base+"/nodes", "", nil, 200)
	if !strings.Contains(string(raw), `"edge-01"`) {
		t.Fatalf("expected node edge-01 in list: %s", raw)
	}
	call(ownerB, "GET", base+"/nodes", "", nil, 404)

	usageBody := fmt.Sprintf(`{"tenant_id":%q,"dedupe_id":"batch-1","request_count":42,"bytes_in":1000,"bytes_out":2000,"status_2xx":40,"status_4xx":2,"status_5xx":0,"window_start":%q}`,
		projA, now.Format(time.RFC3339))
	internalReq("/v1/internal/usage", usageBody, "Bearer wrong-token-of-sufficient-length-32b", 401)
	raw1 := internalReq("/v1/internal/usage", usageBody, "Bearer "+internalToken, 200)
	if !strings.Contains(string(raw1), `"deduplicated":false`) {
		t.Fatalf("expected initial usage ingest deduplicated=false: %s", raw1)
	}
	raw2 := internalReq("/v1/internal/usage", usageBody, "Bearer "+internalToken, 200)
	if !strings.Contains(string(raw2), `"deduplicated":true`) {
		t.Fatalf("expected duplicate usage ingest deduplicated=true: %s", raw2)
	}

	raw = call(ownerA, "GET", base+"/usage", "", nil, 200)
	var summary persistence.UsageSummary
	if json.Unmarshal(raw, &summary) != nil || summary.RequestCount != 42 || summary.EntryCount != 1 {
		t.Fatalf("usage summary unexpected (must not double-count): %s", raw)
	}
	call(ownerB, "GET", base+"/usage", "", nil, 404)

	// 5. Prometheus /metrics exposition.
	metricsResp, err := lab.server.Client().Get(lab.server.URL + "/metrics")
	if err != nil {
		t.Fatal(err)
	}
	defer metricsResp.Body.Close()
	metricsBytes, _ := io.ReadAll(metricsResp.Body)
	if metricsResp.StatusCode != 200 {
		t.Fatalf("GET /metrics status=%d", metricsResp.StatusCode)
	}
	metricsText := string(metricsBytes)
	for _, expected := range []string{
		`aegisgate_control_http_requests_total{`,
		`aegisgate_control_expiring_certificates 1`,
		`aegisgate_control_drifting_nodes 1`,
		`aegisgate_control_lkg_nodes 1`,
		`aegisgate_control_usage_ingested_total 1`,
		`aegisgate_control_usage_ledger_entries 1`,
		`aegisgate_control_metrics_db_ok 1`,
	} {
		if !strings.Contains(metricsText, expected) {
			t.Fatalf("Prometheus /metrics missing %q in:\n%s", expected, metricsText)
		}
	}
}
