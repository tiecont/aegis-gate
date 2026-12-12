package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPublisherHealthAndMetrics(t *testing.T) {
	m := &publisherMetrics{}
	h := newOperationalHandler(m)

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rr.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 while starting, got %d", rr.Code)
	}

	m.ready.Store(true)
	m.observeRun("success")
	m.observeRun("empty")
	m.observeRun("error")

	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rr.Code != http.StatusOK || !strings.Contains(rr.Body.String(), `"alive"`) {
		t.Fatalf("unexpected healthz response: %d %s", rr.Code, rr.Body.String())
	}

	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("metrics status=%d", rr.Code)
	}
	body := rr.Body.String()
	for _, want := range []string{
		`aegisgate_publisher_runs_total{outcome="success"} 1`,
		`aegisgate_publisher_runs_total{outcome="empty"} 1`,
		`aegisgate_publisher_runs_total{outcome="error"} 1`,
		`aegisgate_publisher_ready 1`,
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("metrics missing %q in:\n%s", want, body)
		}
	}
}

func TestNegativePublisherMetricsPublicBindRejected(t *testing.T) {
	for _, addr := range []string{"0.0.0.0:9090", ":9090", "localhost:9090", "192.0.2.1:9090"} {
		if _, err := newMetricsServer(addr, &publisherMetrics{}); err == nil {
			t.Fatalf("accepted non-loopback metrics listener %q", addr)
		}
	}
	if _, err := newMetricsServer("127.0.0.1:0", &publisherMetrics{}); err != nil {
		t.Fatalf("rejected loopback listener: %v", err)
	}
}
