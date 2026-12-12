package transport

import (
	"crypto/sha256"
	"crypto/subtle"
	"net/http"
	"strings"
	"time"

	"aegisgate.dev/aegisgate/apps/control-api/internal/application"
	"aegisgate.dev/aegisgate/apps/control-api/internal/domain"
	"aegisgate.dev/aegisgate/apps/control-api/internal/persistence"
)

func (h *adminHandler) registerPlatform() {
	h.mux.HandleFunc("GET /metrics", func(w http.ResponseWriter, r *http.Request) {
		if !h.allow("metrics", 600) {
			w.Header().Set("Retry-After", "60")
			h.error(w, "rate_limited", 429)
			return
		}
		h.metrics.writePrometheus(w, r, h.config.Service.Store)
	})

	// Certificates
	h.protected("GET /v1/projects/{project}/certificates", func(w http.ResponseWriter, r *http.Request, p persistence.Principal) {
		after, limit, err := pagination(r)
		if err != nil {
			h.fail(w, r, err)
			return
		}
		items, err := h.config.Service.Store.ListTLSCertificates(r.Context(), p, r.PathValue("project"), after, limit)
		h.result(w, r, items, err)
	})
	h.protected("POST /v1/projects/{project}/certificates", func(w http.ResponseWriter, r *http.Request, p persistence.Principal) {
		var input struct {
			DomainID          string    `json:"domain_id"`
			FingerprintSHA256 string    `json:"fingerprint_sha256"`
			SubjectAltNames   []string  `json:"subject_alt_names"`
			Issuer            string    `json:"issuer"`
			NotBefore         time.Time `json:"not_before"`
			NotAfter          time.Time `json:"not_after"`
			SecretRef         string    `json:"secret_ref"`
			Status            string    `json:"status,omitempty"`
		}
		raw, err := body(w, r)
		if err != nil || application.Decode(raw, &input) != nil || len(r.Header.Values("Idempotency-Key")) != 1 {
			h.fail(w, r, domain.ErrInvalid)
			return
		}
		cert, err := h.config.Service.Store.CreateTLSCertificate(r.Context(), p, r.PathValue("project"), r.Header.Get("Idempotency-Key"), domain.CertificateInput{
			DomainID:          input.DomainID,
			FingerprintSHA256: input.FingerprintSHA256,
			SubjectAltNames:   input.SubjectAltNames,
			Issuer:            input.Issuer,
			NotBefore:         input.NotBefore,
			NotAfter:          input.NotAfter,
			SecretRef:         input.SecretRef,
			Status:            input.Status,
		})
		h.result(w, r, cert, err)
	})
	h.protected("POST /v1/projects/{project}/certificates/{id}/rotate", func(w http.ResponseWriter, r *http.Request, p persistence.Principal) {
		var input struct {
			FingerprintSHA256 string    `json:"fingerprint_sha256"`
			SubjectAltNames   []string  `json:"subject_alt_names,omitempty"`
			Issuer            string    `json:"issuer"`
			NotBefore         time.Time `json:"not_before"`
			NotAfter          time.Time `json:"not_after"`
			SecretRef         string    `json:"secret_ref"`
		}
		raw, err := body(w, r)
		if err != nil || application.Decode(raw, &input) != nil {
			h.fail(w, r, domain.ErrInvalid)
			return
		}
		cert, err := h.config.Service.Store.RotateTLSCertificate(r.Context(), p, r.PathValue("project"), r.PathValue("id"), r.Header.Get("Idempotency-Key"), domain.CertificateInput{
			FingerprintSHA256: input.FingerprintSHA256,
			SubjectAltNames:   input.SubjectAltNames,
			Issuer:            input.Issuer,
			NotBefore:         input.NotBefore,
			NotAfter:          input.NotAfter,
			SecretRef:         input.SecretRef,
		})
		h.result(w, r, cert, err)
	})

	// API Keys
	h.protected("GET /v1/projects/{project}/api-keys", func(w http.ResponseWriter, r *http.Request, p persistence.Principal) {
		after, limit, err := pagination(r)
		if err != nil {
			h.fail(w, r, err)
			return
		}
		items, err := h.config.Service.Store.ListAPIKeys(r.Context(), p, r.PathValue("project"), after, limit)
		h.result(w, r, items, err)
	})
	h.protected("POST /v1/projects/{project}/api-keys", func(w http.ResponseWriter, r *http.Request, p persistence.Principal) {
		var input struct {
			Name      string     `json:"name"`
			Scopes    []string   `json:"scopes"`
			ExpiresAt *time.Time `json:"expires_at,omitempty"`
		}
		raw, err := body(w, r)
		if err != nil || application.Decode(raw, &input) != nil || len(r.Header.Values("Idempotency-Key")) != 1 {
			h.fail(w, r, domain.ErrInvalid)
			return
		}
		item, err := h.config.Service.Store.CreateAPIKey(r.Context(), p, r.PathValue("project"), r.Header.Get("Idempotency-Key"), input.Name, input.Scopes, input.ExpiresAt)
		h.result(w, r, item, err)
	})
	h.protected("POST /v1/projects/{project}/api-keys/{id}/revoke", func(w http.ResponseWriter, r *http.Request, p persistence.Principal) {
		item, err := h.config.Service.Store.RevokeAPIKey(r.Context(), p, r.PathValue("project"), r.PathValue("id"), r.Header.Get("Idempotency-Key"))
		h.result(w, r, item, err)
	})

	// Rate Limits
	h.protected("GET /v1/projects/{project}/rate-limits", func(w http.ResponseWriter, r *http.Request, p persistence.Principal) {
		after, limit, err := pagination(r)
		if err != nil {
			h.fail(w, r, err)
			return
		}
		items, err := h.config.Service.Store.ListRateLimitPolicies(r.Context(), p, r.PathValue("project"), after, limit)
		h.result(w, r, items, err)
	})
	h.protected("POST /v1/projects/{project}/rate-limits", func(w http.ResponseWriter, r *http.Request, p persistence.Principal) {
		var input struct {
			PolicyID          string `json:"policy_id"`
			RequestsPerMinute int    `json:"requests_per_minute"`
			Burst             int    `json:"burst"`
			FailMode          string `json:"fail_mode"`
		}
		raw, err := body(w, r)
		if err != nil || application.Decode(raw, &input) != nil {
			h.fail(w, r, domain.ErrInvalid)
			return
		}
		item, err := h.config.Service.Store.UpsertRateLimitPolicy(r.Context(), p, r.PathValue("project"), r.Header.Get("Idempotency-Key"), input.PolicyID, input.RequestsPerMinute, input.Burst, input.FailMode)
		h.result(w, r, item, err)
	})

	// Edge Nodes & Usage Summary
	h.protected("GET /v1/projects/{project}/nodes", func(w http.ResponseWriter, r *http.Request, p persistence.Principal) {
		after, limit, err := pagination(r)
		if err != nil {
			h.fail(w, r, err)
			return
		}
		items, err := h.config.Service.Store.ListEdgeNodes(r.Context(), p, r.PathValue("project"), after, limit)
		h.result(w, r, items, err)
	})
	h.protected("GET /v1/projects/{project}/usage", func(w http.ResponseWriter, r *http.Request, p persistence.Principal) {
		var fromPtr, toPtr *time.Time
		if raw := r.URL.Query().Get("from"); raw != "" {
			parsed, err := time.Parse(time.RFC3339Nano, raw)
			if err != nil {
				h.fail(w, r, domain.ErrInvalid)
				return
			}
			fromPtr = &parsed
		}
		if raw := r.URL.Query().Get("to"); raw != "" {
			parsed, err := time.Parse(time.RFC3339Nano, raw)
			if err != nil {
				h.fail(w, r, domain.ErrInvalid)
				return
			}
			toPtr = &parsed
		}
		summary, err := h.config.Service.Store.ProjectUsageSummary(r.Context(), p, r.PathValue("project"), fromPtr, toPtr)
		h.result(w, r, summary, err)
	})

	// Authenticated internal service endpoints (constant-time bearer token, fail closed if unset).
	h.internal("POST /v1/internal/nodes/heartbeat", func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			NodeID            string    `json:"node_id"`
			DeploymentID      string    `json:"deployment_id"`
			TenantScope       []string  `json:"tenant_scope"`
			AppliedGeneration int64     `json:"applied_generation"`
			LKGActive         bool      `json:"lkg_active"`
			Status            string    `json:"status"`
			LastSeenAt        time.Time `json:"last_seen_at"`
		}
		raw, err := body(w, r)
		if err != nil || application.Decode(raw, &input) != nil {
			h.fail(w, r, domain.ErrInvalid)
			return
		}
		node, err := h.config.Service.Store.UpsertEdgeNodeHeartbeat(
			r.Context(),
			input.NodeID,
			input.DeploymentID,
			input.TenantScope,
			input.AppliedGeneration,
			input.LKGActive,
			input.Status,
			input.LastSeenAt,
		)
		if err != nil {
			h.fail(w, r, err)
			return
		}
		h.write(w, 200, node)
	})

	h.internal("POST /v1/internal/usage", func(w http.ResponseWriter, r *http.Request) {
		var input persistence.UsageIngestInput
		raw, err := body(w, r)
		if err != nil || application.Decode(raw, &input) != nil {
			h.fail(w, r, domain.ErrInvalid)
			return
		}
		result, err := h.config.Service.Store.IngestUsage(r.Context(), input)
		if err != nil {
			h.fail(w, r, err)
			return
		}
		if !result.Deduplicated {
			h.metrics.usageIngested.Add(1)
		}
		h.write(w, 200, result)
	})
}

func (h *adminHandler) internal(pattern string, next func(http.ResponseWriter, *http.Request)) {
	h.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		if !h.allow("internal", 600) {
			w.Header().Set("Retry-After", "60")
			h.error(w, "rate_limited", 429)
			return
		}
		expected := h.config.InternalToken
		// Fail closed when internal token is unset or weaker than 32 bytes.
		if len(expected) < 32 {
			h.error(w, "authentication_required", 401)
			return
		}
		authValues := r.Header.Values("Authorization")
		if len(authValues) != 1 {
			h.error(w, "authentication_required", 401)
			return
		}
		provided, ok := strings.CutPrefix(authValues[0], "Bearer ")
		if !ok || len(provided) < 32 {
			h.error(w, "authentication_required", 401)
			return
		}
		providedHash := sha256.Sum256([]byte(provided))
		expectedHash := sha256.Sum256([]byte(expected))
		if subtle.ConstantTimeCompare(providedHash[:], expectedHash[:]) != 1 {
			h.error(w, "authentication_required", 401)
			return
		}
		next(w, r)
	})
}
