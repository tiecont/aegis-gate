package transport

import (
	"context"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"aegisgate.dev/aegisgate/apps/control-api/internal/persistence"
)

type httpMetricKey struct {
	method string
	route  string
	status int
}

type controlMetrics struct {
	mu            sync.Mutex
	httpRequests  map[httpMetricKey]int64
	usageIngested atomic.Int64
}

func newControlMetrics() *controlMetrics {
	return &controlMetrics{
		httpRequests: make(map[httpMetricKey]int64),
	}
}

func (m *controlMetrics) observeHTTP(method, route string, status int) {
	if m == nil {
		return
	}
	if route == "" {
		route = "unmatched"
	}
	key := httpMetricKey{method: method, route: route, status: status}
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, exists := m.httpRequests[key]; !exists && len(m.httpRequests) >= 4096 {
		return
	}
	m.httpRequests[key]++
}

func routeLabel(r *http.Request) string {
	if r.Pattern == "" {
		return "unmatched"
	}
	if idx := strings.IndexByte(r.Pattern, ' '); idx >= 0 {
		return r.Pattern[idx+1:]
	}
	return r.Pattern
}

type statusRecorder struct {
	http.ResponseWriter
	status      int
	wroteHeader bool
}

func (s *statusRecorder) WriteHeader(code int) {
	if !s.wroteHeader {
		s.status = code
		s.wroteHeader = true
	}
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusRecorder) Write(p []byte) (int, error) {
	if !s.wroteHeader {
		s.status = http.StatusOK
		s.wroteHeader = true
	}
	return s.ResponseWriter.Write(p)
}

func escapePromLabel(v string) string {
	v = strings.ReplaceAll(v, `\`, `\\`)
	v = strings.ReplaceAll(v, `"`, `\"`)
	v = strings.ReplaceAll(v, "\n", `\n`)
	return v
}

func (m *controlMetrics) writePrometheus(w http.ResponseWriter, r *http.Request, store *persistence.Store) {
	m.mu.Lock()
	keys := make([]httpMetricKey, 0, len(m.httpRequests))
	snapshot := make(map[httpMetricKey]int64, len(m.httpRequests))
	for k, v := range m.httpRequests {
		keys = append(keys, k)
		snapshot[k] = v
	}
	m.mu.Unlock()

	sort.Slice(keys, func(i, j int) bool {
		if keys[i].route != keys[j].route {
			return keys[i].route < keys[j].route
		}
		if keys[i].method != keys[j].method {
			return keys[i].method < keys[j].method
		}
		return keys[i].status < keys[j].status
	})

	var dbOK int64
	var pm persistence.PlatformMetrics
	if store != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if read, err := store.ReadPlatformMetrics(ctx); err == nil {
			pm = read
			dbOK = 1
		}
	}

	var b strings.Builder
	b.WriteString("# HELP aegisgate_control_http_requests_total Total HTTP requests handled by control-api.\n")
	b.WriteString("# TYPE aegisgate_control_http_requests_total counter\n")
	for _, k := range keys {
		fmt.Fprintf(&b, "aegisgate_control_http_requests_total{method=%q,route=%q,status=%q} %d\n",
			escapePromLabel(k.method), escapePromLabel(k.route), strconv.Itoa(k.status), snapshot[k])
	}
	b.WriteString("# HELP aegisgate_control_expiring_certificates Active or pending TLS certificates expiring within 30 days.\n")
	b.WriteString("# TYPE aegisgate_control_expiring_certificates gauge\n")
	fmt.Fprintf(&b, "aegisgate_control_expiring_certificates %d\n", pm.ExpiringCertificates)

	b.WriteString("# HELP aegisgate_control_drifting_nodes Edge nodes whose applied generation differs from latest published generation.\n")
	b.WriteString("# TYPE aegisgate_control_drifting_nodes gauge\n")
	fmt.Fprintf(&b, "aegisgate_control_drifting_nodes %d\n", pm.DriftingNodes)

	b.WriteString("# HELP aegisgate_control_lkg_nodes Edge nodes currently operating on last-known-good configuration.\n")
	b.WriteString("# TYPE aegisgate_control_lkg_nodes gauge\n")
	fmt.Fprintf(&b, "aegisgate_control_lkg_nodes %d\n", pm.LKGNodes)

	b.WriteString("# HELP aegisgate_control_usage_ingested_total Total deduplicated usage ledger entries ingested in this process.\n")
	b.WriteString("# TYPE aegisgate_control_usage_ingested_total counter\n")
	fmt.Fprintf(&b, "aegisgate_control_usage_ingested_total %d\n", m.usageIngested.Load())

	b.WriteString("# HELP aegisgate_control_usage_ledger_entries Total usage ledger entries stored in PostgreSQL.\n")
	b.WriteString("# TYPE aegisgate_control_usage_ledger_entries gauge\n")
	fmt.Fprintf(&b, "aegisgate_control_usage_ledger_entries %d\n", pm.UsageLedgerEntries)

	b.WriteString("# HELP aegisgate_control_metrics_db_ok Whether PostgreSQL platform metrics query succeeded (1=ok, 0=unavailable).\n")
	b.WriteString("# TYPE aegisgate_control_metrics_db_ok gauge\n")
	fmt.Fprintf(&b, "aegisgate_control_metrics_db_ok %d\n", dbOK)

	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(b.String()))
}
