package domain

import (
	"strings"
	"testing"
	"time"
)

func TestNegativeCertificatePEMRejection(t *testing.T) {
	now := time.Now().UTC()
	valid := func() CertificateInput {
		return CertificateInput{
			DomainID:          "11111111-1111-4111-8111-111111111111",
			FingerprintSHA256: strings.Repeat("a", 64),
			SubjectAltNames:   []string{"api.example.com", "*.edge.example.com"},
			Issuer:            "CN=Aegis Root CA",
			NotBefore:         now.Add(-time.Hour),
			NotAfter:          now.Add(24 * time.Hour),
			SecretRef:         "vault://kv/tls/cert-1",
			Status:            "active",
		}
	}
	c := valid()
	if err := c.Validate(false); err != nil {
		t.Fatalf("valid certificate rejected: %v", err)
	}

	pemPKCS8 := strings.Join([]string{"-----BEGIN", "PRIVATE", "KEY-----"}, " ") + "\nMIIE..."
	pemEC := strings.Join([]string{"-----BEGIN", "EC", "PRIVATE", "KEY-----"}, " ")

	cases := []func(*CertificateInput){
		func(in *CertificateInput) { in.SecretRef = "" },
		func(in *CertificateInput) { in.SecretRef = pemPKCS8 },
		func(in *CertificateInput) { in.SecretRef = "vault://secret/RSA PRIVATE KEY" },
		func(in *CertificateInput) { in.Issuer = pemEC },
		func(in *CertificateInput) { in.SubjectAltNames = []string{"PRIVATE KEY.example.com"} },
		func(in *CertificateInput) { in.NotAfter = in.NotBefore },
		func(in *CertificateInput) { in.FingerprintSHA256 = "not-sha256" },
		func(in *CertificateInput) { in.DomainID = "not-a-uuid" },
		func(in *CertificateInput) { in.Status = "revoked" },
	}
	for idx, mutate := range cases {
		bad := valid()
		mutate(&bad)
		if err := bad.Validate(false); err == nil {
			t.Fatalf("case %d: invalid certificate accepted", idx)
		}
	}
}

func TestNegativeRateLimitValidation(t *testing.T) {
	if err := ValidateRateLimitInput("default-policy", 1000, 100, "closed"); err != nil {
		t.Fatalf("valid rate limit rejected: %v", err)
	}
	if err := ValidateRateLimitInput("fallback", 1, 1, "local_fallback"); err != nil {
		t.Fatalf("valid fallback rate limit rejected: %v", err)
	}
	for _, tc := range []struct {
		id       string
		rpm      int
		burst    int
		failMode string
	}{
		{"", 100, 10, "closed"},
		{"bad id", 100, 10, "closed"},
		{"p1", 0, 10, "closed"},
		{"p1", 1000001, 10, "closed"},
		{"p1", 100, 0, "closed"},
		{"p1", 100, 10, "open"},
	} {
		if err := ValidateRateLimitInput(tc.id, tc.rpm, tc.burst, tc.failMode); err == nil {
			t.Fatalf("accepted invalid rate limit %+v", tc)
		}
	}
}

func TestAPIKeyAndUsageValidation(t *testing.T) {
	now := time.Now().UTC()
	exp := now.Add(time.Hour)
	scopes, err := ValidateAPIKeyInput("ci-deployer", []string{"read", "config:read"}, &exp, now)
	if err != nil || len(scopes) != 2 {
		t.Fatalf("valid api key rejected: %v", err)
	}
	past := now.Add(-time.Minute)
	if _, err := ValidateAPIKeyInput("ci-deployer", []string{"read"}, &past, now); err == nil {
		t.Fatal("accepted past expiry")
	}
	if _, err := ValidateAPIKeyInput("bad", []string{"read", "read"}, &exp, now); err == nil {
		t.Fatal("accepted duplicate scopes")
	}
	if _, _, err := ValidateUsageIngestInput("11111111-1111-4111-8111-111111111111", nil, "dedupe-1", -1, 0, 0, 0, 0, 0, now); err == nil {
		t.Fatal("accepted negative request count")
	}
}
