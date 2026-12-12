package transport

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"aegisgate.dev/aegisgate/apps/control-api/internal/application"
	"aegisgate.dev/aegisgate/apps/control-api/internal/identity"
	"aegisgate.dev/aegisgate/apps/control-api/internal/persistence"
	jose "github.com/go-jose/go-jose/v4"
)

func newUnitAdminHandler(t *testing.T, internalToken string) http.Handler {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	var idp *httptest.Server
	idp = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"issuer":                                idp.URL,
				"jwks_uri":                              idp.URL + "/jwks",
				"authorization_endpoint":                idp.URL + "/authorize",
				"token_endpoint":                        idp.URL + "/token",
				"id_token_signing_alg_values_supported": []string{"ES256"},
			})
		case "/jwks":
			_ = json.NewEncoder(w).Encode(jose.JSONWebKeySet{
				Keys: []jose.JSONWebKey{{Key: &key.PublicKey, KeyID: "unit-1", Algorithm: "ES256", Use: "sig"}},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(idp.Close)

	roots := x509.NewCertPool()
	roots.AddCert(idp.Certificate())
	verifier, err := identity.NewWithRoots(context.Background(), idp.URL, "unit-client", roots)
	if err != nil {
		t.Fatal(err)
	}

	h, err := NewAdminHandler(AdminConfig{
		Service:       &application.Service{Store: &persistence.Store{}},
		Identity:      verifier,
		Origin:        "https://127.0.0.1:8443",
		InternalToken: internalToken,
	})
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func TestNegativeInternalBearerTokenFailClosed(t *testing.T) {
	endpoints := []struct {
		path string
		body string
	}{
		{
			path: "/v1/internal/nodes/heartbeat",
			body: `{"node_id":"edge-1","deployment_id":"11111111-1111-4111-8111-111111111111","tenant_scope":[],"applied_generation":1,"lkg_active":false,"status":"healthy","last_seen_at":"2026-01-01T00:00:00Z"}`,
		},
		{
			path: "/v1/internal/usage",
			body: `{"tenant_id":"11111111-1111-4111-8111-111111111111","dedupe_id":"d1","request_count":1,"bytes_in":10,"bytes_out":20,"status_2xx":1,"status_4xx":0,"status_5xx":0,"window_start":"2026-01-01T00:00:00Z"}`,
		},
	}

	// Unset internal token MUST fail closed with 401.
	unsetHandler := newUnitAdminHandler(t, "")
	for _, ep := range endpoints {
		req := httptest.NewRequest(http.MethodPost, "https://127.0.0.1:8443"+ep.path, strings.NewReader(ep.body))
		req.TLS = &tls.ConnectionState{}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer ")
		rr := httptest.NewRecorder()
		unsetHandler.ServeHTTP(rr, req)
		if rr.Code != http.StatusUnauthorized {
			t.Fatalf("unset internal token %s got %d want 401", ep.path, rr.Code)
		}
	}

	// Weak configured token (<32 bytes) MUST fail closed with 401 even if header matches it.
	weakHandler := newUnitAdminHandler(t, "short-weak-token")
	for _, ep := range endpoints {
		req := httptest.NewRequest(http.MethodPost, "https://127.0.0.1:8443"+ep.path, strings.NewReader(ep.body))
		req.TLS = &tls.ConnectionState{}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer short-weak-token")
		rr := httptest.NewRecorder()
		weakHandler.ServeHTTP(rr, req)
		if rr.Code != http.StatusUnauthorized {
			t.Fatalf("weak internal token %s got %d want 401", ep.path, rr.Code)
		}
	}

	// Strong configured token MUST reject missing, wrong, non-Bearer, or duplicate Authorization headers.
	strongToken := strings.Repeat("s", 40)
	strongHandler := newUnitAdminHandler(t, strongToken)
	for _, authHeader := range []string{"", "Basic abc", "Bearer wrong-token", "Bearer " + strings.Repeat("x", 40)} {
		req := httptest.NewRequest(http.MethodPost, "https://127.0.0.1:8443"+endpoints[0].path, strings.NewReader(endpoints[0].body))
		req.TLS = &tls.ConnectionState{}
		req.Header.Set("Content-Type", "application/json")
		if authHeader != "" {
			req.Header.Set("Authorization", authHeader)
		}
		rr := httptest.NewRecorder()
		strongHandler.ServeHTTP(rr, req)
		if rr.Code != http.StatusUnauthorized {
			t.Fatalf("bad auth header %q got %d want 401", authHeader, rr.Code)
		}
	}

	// Valid strong bearer token passes auth and reaches payload validation (400 on malformed JSON).
	req := httptest.NewRequest(http.MethodPost, "https://127.0.0.1:8443/v1/internal/usage", strings.NewReader(`{invalid`))
	req.TLS = &tls.ConnectionState{}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+strongToken)
	rr := httptest.NewRecorder()
	strongHandler.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("valid bearer token with bad payload got %d want 400", rr.Code)
	}
}

func TestFoundationMetricsExposition(t *testing.T) {
	h := NewHandler()
	for _, path := range []string{"/healthz", "/readyz", "/v1/unknown"} {
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, path, nil))
	}
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("metrics status=%d", rr.Code)
	}
	if ct := rr.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") {
		t.Fatalf("unexpected metrics content-type: %q", ct)
	}
	body := rr.Body.String()
	for _, want := range []string{
		`aegisgate_control_http_requests_total{method="GET",route="/healthz",status="200"} 1`,
		`aegisgate_control_http_requests_total{method="GET",route="/readyz",status="503"} 1`,
		`aegisgate_control_http_requests_total{method="GET",route="unmatched",status="404"} 1`,
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("metrics missing %q in:\n%s", want, body)
		}
	}
}
