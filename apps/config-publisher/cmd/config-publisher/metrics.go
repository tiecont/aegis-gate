package main

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"sync/atomic"
	"time"
)

type publisherMetrics struct {
	runsSuccess atomic.Int64
	runsEmpty   atomic.Int64
	runsError   atomic.Int64
	ready       atomic.Bool
}

func (m *publisherMetrics) observeRun(outcome string) {
	switch outcome {
	case "success":
		m.runsSuccess.Add(1)
	case "empty":
		m.runsEmpty.Add(1)
	case "error":
		m.runsError.Add(1)
	}
}

func newOperationalHandler(m *publisherMetrics) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		status := http.StatusOK
		state := "alive"
		if m != nil && !m.ready.Load() {
			status = http.StatusServiceUnavailable
			state = "starting"
		}
		w.WriteHeader(status)
		_, _ = fmt.Fprintf(w, "{\"service\":\"config-publisher\",\"status\":%q}\n", state)
	})
	mux.HandleFunc("GET /metrics", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		var s, e, f int64
		var ready int64
		if m != nil {
			s = m.runsSuccess.Load()
			e = m.runsEmpty.Load()
			f = m.runsError.Load()
			if m.ready.Load() {
				ready = 1
			}
		}
		w.WriteHeader(http.StatusOK)
		_, _ = fmt.Fprintf(w,
			"# HELP aegisgate_publisher_runs_total Total publication poll iterations by outcome.\n"+
				"# TYPE aegisgate_publisher_runs_total counter\n"+
				"aegisgate_publisher_runs_total{outcome=\"success\"} %d\n"+
				"aegisgate_publisher_runs_total{outcome=\"empty\"} %d\n"+
				"aegisgate_publisher_runs_total{outcome=\"error\"} %d\n"+
				"# HELP aegisgate_publisher_ready Whether the config-publisher worker loop is ready (1=ready, 0=starting).\n"+
				"# TYPE aegisgate_publisher_ready gauge\n"+
				"aegisgate_publisher_ready %d\n",
			s, e, f, ready,
		)
	})
	return mux
}

func validateLoopbackAddr(addr string) error {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return err
	}
	ip := net.ParseIP(host)
	if ip == nil || !ip.IsLoopback() || port == "" {
		return errors.New("metrics listener requires a literal loopback address and port")
	}
	return nil
}

func newMetricsServer(addr string, m *publisherMetrics) (*http.Server, error) {
	if err := validateLoopbackAddr(addr); err != nil {
		return nil, err
	}
	return &http.Server{
		Addr:              addr,
		Handler:           newOperationalHandler(m),
		ReadHeaderTimeout: 3 * time.Second,
		ReadTimeout:       5 * time.Second,
		WriteTimeout:      5 * time.Second,
		IdleTimeout:       15 * time.Second,
		MaxHeaderBytes:    8192,
	}, nil
}
