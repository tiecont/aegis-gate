package domain

import (
	"regexp"
	"strings"
	"time"
	"unicode"
)

const MaxJSInt int64 = 9007199254740991

var (
	uuidPattern      = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	sha256HexPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)
	scopePattern     = regexp.MustCompile(`^[a-z][a-z0-9:_-]{0,63}$`)
	identifierPat    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`)
)

// ContainsPEMMarker reports whether raw contains PEM private key or header markers.
func ContainsPEMMarker(raw string) bool {
	upper := strings.ToUpper(raw)
	return strings.Contains(upper, "PRIVATE KEY") || strings.Contains(upper, "-----BEGIN")
}

// ValidateUUID validates and normalizes a UUID string.
func ValidateUUID(raw string) (string, error) {
	norm := strings.ToLower(strings.TrimSpace(raw))
	if norm != raw && strings.TrimSpace(raw) != raw {
		return "", ErrInvalid
	}
	if !uuidPattern.MatchString(norm) {
		return "", ErrInvalid
	}
	return norm, nil
}

// ValidateSHA256Hex checks that raw is a 64-character lowercase SHA-256 hex digest.
func ValidateSHA256Hex(raw string) error {
	if !sha256HexPattern.MatchString(raw) {
		return ErrInvalid
	}
	return nil
}

// ValidateSecretRef ensures a certificate secret reference is non-empty, bounded,
// free of whitespace/control characters, and never carries raw PEM key material.
func ValidateSecretRef(raw string) error {
	if len(raw) == 0 || len(raw) > 512 || strings.TrimSpace(raw) != raw {
		return ErrInvalid
	}
	if strings.IndexFunc(raw, unicode.IsControl) >= 0 || strings.ContainsAny(raw, " \t\r\n") {
		return ErrInvalid
	}
	if ContainsPEMMarker(raw) {
		return ErrInvalid
	}
	return nil
}

// ValidateSAN normalizes and validates a DNS Subject Alternative Name, allowing
// an optional single leading wildcard label.
func ValidateSAN(raw string) (string, error) {
	if len(raw) == 0 || len(raw) > 255 || ContainsPEMMarker(raw) || strings.IndexFunc(raw, unicode.IsControl) >= 0 {
		return "", ErrInvalid
	}
	if strings.HasPrefix(raw, "*.") {
		host, err := Hostname(raw[2:])
		if err != nil {
			return "", ErrInvalid
		}
		return "*." + host, nil
	}
	return Hostname(raw)
}

// CertificateInput captures validated inputs for creating or rotating TLS certificate metadata.
type CertificateInput struct {
	DomainID          string
	FingerprintSHA256 string
	SubjectAltNames   []string
	Issuer            string
	NotBefore         time.Time
	NotAfter          time.Time
	SecretRef         string
	Status            string
}

// Validate normalizes and verifies certificate metadata while rejecting PEM key material.
func (c *CertificateInput) Validate(allowEmptyDomain bool) error {
	if !allowEmptyDomain {
		id, err := ValidateUUID(c.DomainID)
		if err != nil {
			return ErrInvalid
		}
		c.DomainID = id
	}
	if ValidateSHA256Hex(c.FingerprintSHA256) != nil {
		return ErrInvalid
	}
	if ValidateSecretRef(c.SecretRef) != nil {
		return ErrInvalid
	}
	if len(c.Issuer) == 0 || len(c.Issuer) > 512 || strings.TrimSpace(c.Issuer) != c.Issuer || strings.IndexFunc(c.Issuer, unicode.IsControl) >= 0 || ContainsPEMMarker(c.Issuer) {
		return ErrInvalid
	}
	if c.NotBefore.IsZero() || c.NotAfter.IsZero() || !c.NotAfter.After(c.NotBefore) {
		return ErrInvalid
	}
	if len(c.SubjectAltNames) == 0 || len(c.SubjectAltNames) > 100 {
		return ErrInvalid
	}
	seen := make(map[string]bool, len(c.SubjectAltNames))
	normalized := make([]string, 0, len(c.SubjectAltNames))
	for _, rawSAN := range c.SubjectAltNames {
		san, err := ValidateSAN(rawSAN)
		if err != nil || seen[san] {
			return ErrInvalid
		}
		seen[san] = true
		normalized = append(normalized, san)
	}
	c.SubjectAltNames = normalized
	if c.Status == "" {
		c.Status = "active"
	} else if c.Status != "pending" && c.Status != "active" {
		return ErrInvalid
	}
	return nil
}

// ValidateAPIKeyInput validates API key creation metadata and scopes.
func ValidateAPIKeyInput(name string, scopes []string, expiresAt *time.Time, now time.Time) ([]string, error) {
	if len(name) == 0 || len(name) > 128 || strings.TrimSpace(name) != name || strings.IndexFunc(name, unicode.IsControl) >= 0 || ContainsPEMMarker(name) {
		return nil, ErrInvalid
	}
	if len(scopes) == 0 || len(scopes) > 32 {
		return nil, ErrInvalid
	}
	seen := make(map[string]bool, len(scopes))
	out := make([]string, 0, len(scopes))
	for _, scope := range scopes {
		if !scopePattern.MatchString(scope) || seen[scope] {
			return nil, ErrInvalid
		}
		seen[scope] = true
		out = append(out, scope)
	}
	if expiresAt != nil {
		if !expiresAt.After(now) || expiresAt.After(now.Add(10*365*24*time.Hour)) {
			return nil, ErrInvalid
		}
	}
	return out, nil
}

// ValidateRateLimitInput enforces bounds and fail-mode invariants on rate-limit policies.
func ValidateRateLimitInput(policyID string, requestsPerMinute, burst int, failMode string) error {
	if !identifierPat.MatchString(policyID) {
		return ErrInvalid
	}
	if requestsPerMinute < 1 || requestsPerMinute > 1000000 {
		return ErrInvalid
	}
	if burst < 1 || burst > 2147483647 {
		return ErrInvalid
	}
	if failMode != "closed" && failMode != "local_fallback" {
		return ErrInvalid
	}
	return nil
}

// ValidateNodeHeartbeatInput validates internal edge node heartbeat payloads.
func ValidateNodeHeartbeatInput(nodeID, deploymentID string, tenantScope []string, appliedGen int64, status string, lastSeenAt time.Time) (string, []string, error) {
	if !identifierPat.MatchString(nodeID) {
		return "", nil, ErrInvalid
	}
	depID, err := ValidateUUID(deploymentID)
	if err != nil {
		return "", nil, ErrInvalid
	}
	if len(tenantScope) > 64 {
		return "", nil, ErrInvalid
	}
	seen := make(map[string]bool, len(tenantScope))
	normalizedScope := make([]string, 0, len(tenantScope))
	for _, rawTenant := range tenantScope {
		tid, err := ValidateUUID(rawTenant)
		if err != nil || seen[tid] {
			return "", nil, ErrInvalid
		}
		seen[tid] = true
		normalizedScope = append(normalizedScope, tid)
	}
	if appliedGen < 0 || appliedGen > MaxJSInt {
		return "", nil, ErrInvalid
	}
	switch status {
	case "healthy", "degraded", "drifted", "offline", "bootstrapping":
	default:
		return "", nil, ErrInvalid
	}
	if lastSeenAt.IsZero() {
		return "", nil, ErrInvalid
	}
	return depID, normalizedScope, nil
}

// ValidateUsageIngestInput validates internal usage ledger records.
func ValidateUsageIngestInput(tenantID string, routeID *string, dedupeID string, reqCount, bytesIn, bytesOut, s2xx, s4xx, s5xx int64, windowStart time.Time) (string, *string, error) {
	tid, err := ValidateUUID(tenantID)
	if err != nil {
		return "", nil, ErrInvalid
	}
	var normRoute *string
	if routeID != nil && *routeID != "" {
		rid, err := ValidateUUID(*routeID)
		if err != nil {
			return "", nil, ErrInvalid
		}
		normRoute = &rid
	}
	if len(dedupeID) == 0 || len(dedupeID) > 256 || strings.TrimSpace(dedupeID) != dedupeID || strings.IndexFunc(dedupeID, unicode.IsControl) >= 0 {
		return "", nil, ErrInvalid
	}
	if reqCount < 0 || bytesIn < 0 || bytesOut < 0 || s2xx < 0 || s4xx < 0 || s5xx < 0 {
		return "", nil, ErrInvalid
	}
	if windowStart.IsZero() {
		return "", nil, ErrInvalid
	}
	return tid, normRoute, nil
}
