"use client";

import { useMemo, useState } from "react";
import type { UsageSummary } from "../../lib/control-api.mjs";
import {
  buildFleetHealthMetrics,
  buildStatusBreakdown,
  buildTrafficSeries,
  buildTrafficSvgGeometry,
  formatCompactNumber,
} from "../../lib/telemetry";

export function TrafficTrendChart({
  usage,
  title = "Ingress Traffic & Error Trend",
}: {
  usage: UsageSummary | null | undefined;
  title?: string;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const series = useMemo(() => buildTrafficSeries(usage), [usage]);
  const geom = useMemo(
    () => buildTrafficSvgGeometry(series, 640, 210),
    [series],
  );
  const activePoint =
    hoveredIdx !== null && geom.points[hoveredIdx]
      ? geom.points[hoveredIdx]
      : null;

  return (
    <div className="telemetry-card">
      <div className="telemetry-card-header">
        <div>
          <span className="telemetry-kicker">{title}</span>
          <div className="telemetry-headline">
            {series.hasData ? (
              <>
                <strong className="mono">
                  {series.totalRequests.toLocaleString()} req
                </strong>
                <span className="telemetry-sub">
                  {series.totalErrors.toLocaleString()} 4xx/5xx ·{" "}
                  {series.points.length} window(s)
                </span>
              </>
            ) : (
              <strong className="telemetry-muted-strong">
                Awaiting bucketed telemetry
              </strong>
            )}
          </div>
        </div>
        <div className="telemetry-legend" aria-hidden="true">
          <span className="legend-item">
            <span className="legend-swatch swatch-accent" />
            Requests
          </span>
          <span className="legend-item">
            <span className="legend-swatch swatch-danger" />
            4xx/5xx Errors
          </span>
        </div>
      </div>

      {activePoint ? (
        <div className="chart-readout mono" role="status">
          <span>{activePoint.label}</span>
          <span>{activePoint.requests.toLocaleString()} req</span>
          <span>{activePoint.errors.toLocaleString()} err</span>
          <span>{activePoint.billedUnits.toLocaleString()} units</span>
        </div>
      ) : null}

      <div className="svg-frame">
        <svg
          viewBox="0 0 640 210"
          className="telemetry-svg"
          role="img"
          aria-label={title}
        >
          <defs>
            <linearGradient
              id="aegisTrafficAreaGrad"
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.34" />
              <stop
                offset="100%"
                stopColor="var(--accent)"
                stopOpacity="0.02"
              />
            </linearGradient>
          </defs>

          {geom.yTicks.map((tick) => (
            <g key={`${tick.value}-${tick.y}`}>
              <line
                x1={geom.plotLeft}
                y1={tick.y}
                x2={geom.plotLeft + geom.plotWidth}
                y2={tick.y}
                className="chart-grid-line"
              />
              <text
                x={geom.plotLeft - 8}
                y={tick.y + 4}
                textAnchor="end"
                className="chart-axis-text"
              >
                {tick.label}
              </text>
            </g>
          ))}

          <line
            x1={geom.plotLeft}
            y1={geom.baselineY}
            x2={geom.plotLeft + geom.plotWidth}
            y2={geom.baselineY}
            className="chart-baseline"
          />

          {series.hasData ? (
            <>
              <path
                d={geom.areaPath}
                fill="url(#aegisTrafficAreaGrad)"
                stroke="none"
              />
              <path
                d={geom.linePath}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {geom.points.map((pt, idx) => {
                const barW = Math.max(
                  4,
                  Math.min(
                    14,
                    geom.plotWidth / Math.max(4, geom.points.length * 2.5),
                  ),
                );
                const isHovered = hoveredIdx === idx;
                return (
                  <g key={`${pt.label}-${idx}`}>
                    {pt.errorHeight > 0 ? (
                      <rect
                        x={pt.x - barW / 2}
                        y={pt.errorY}
                        width={barW}
                        height={pt.errorHeight}
                        rx="1.5"
                        fill="var(--status-danger)"
                        opacity={isHovered ? 0.95 : 0.7}
                      />
                    ) : null}
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isHovered ? 5 : 3.2}
                      fill="var(--surface-card)"
                      stroke="var(--accent)"
                      strokeWidth="2"
                    />
                    {(geom.points.length <= 8 ||
                      idx === 0 ||
                      idx === geom.points.length - 1 ||
                      idx % Math.ceil(geom.points.length / 6) === 0) && (
                      <text
                        x={pt.x}
                        y={geom.baselineY + 18}
                        textAnchor="middle"
                        className="chart-axis-text"
                      >
                        {pt.label}
                      </text>
                    )}
                    <rect
                      x={pt.x - 16}
                      y={geom.plotTop}
                      width={32}
                      height={geom.plotHeight}
                      fill="transparent"
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onMouseLeave={() => setHoveredIdx(null)}
                    />
                  </g>
                );
              })}
            </>
          ) : (
            <g>
              {[0.25, 0.5, 0.75].map((ratio) => {
                const x = geom.plotLeft + geom.plotWidth * ratio;
                return (
                  <line
                    key={ratio}
                    x1={x}
                    y1={geom.plotTop}
                    x2={x}
                    y2={geom.baselineY}
                    className="chart-grid-line chart-grid-dashed"
                  />
                );
              })}
              <text
                x={geom.plotLeft + geom.plotWidth / 2}
                y={geom.plotTop + geom.plotHeight / 2 - 4}
                textAnchor="middle"
                className="chart-empty-title"
              >
                No bucketed usage entries ingested yet
              </text>
              <text
                x={geom.plotLeft + geom.plotWidth / 2}
                y={geom.plotTop + geom.plotHeight / 2 + 16}
                textAnchor="middle"
                className="chart-empty-sub"
              >
                Live request and 4xx/5xx bars appear once edge nodes flush usage
                windows
              </text>
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}

export function FleetHealthRing({
  nodeTotalCount,
  nodeDriftedCount,
  nodeLkgCount,
}: {
  nodeTotalCount: number;
  nodeDriftedCount: number;
  nodeLkgCount: number;
}) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const metrics = useMemo(
    () =>
      buildFleetHealthMetrics(
        nodeTotalCount,
        nodeDriftedCount,
        nodeLkgCount,
        circumference,
      ),
    [circumference, nodeDriftedCount, nodeLkgCount, nodeTotalCount],
  );
  const pct = metrics.total > 0 ? Math.round(metrics.healthyRatio * 100) : null;

  return (
    <div className="fleet-ring-card">
      <div className="fleet-ring-visual">
        <svg
          viewBox="0 0 112 112"
          width="112"
          height="112"
          role="img"
          aria-label={`Edge fleet health: ${metrics.statusLabel}`}
        >
          <circle
            cx="56"
            cy="56"
            r={radius}
            fill="none"
            stroke="var(--border-subtle)"
            strokeWidth="10"
          />
          {metrics.segments.map((seg) => (
            <circle
              key={seg.key}
              cx="56"
              cy="56"
              r={radius}
              fill="none"
              stroke={seg.colorVar}
              strokeWidth="10"
              strokeDasharray={seg.dashArray}
              strokeDashoffset={seg.dashOffset}
              strokeLinecap="butt"
              transform="rotate(-90 56 56)"
            />
          ))}
          <text x="56" y="54" textAnchor="middle" className="ring-center-value">
            {pct !== null ? `${pct}%` : "—"}
          </text>
          <text x="56" y="70" textAnchor="middle" className="ring-center-label">
            SYNCED
          </text>
        </svg>
      </div>

      <div className="fleet-ring-meta">
        <div className="fleet-ring-title-row">
          <span className="telemetry-kicker">Edge Fleet Sync</span>
          <span
            className={`status-badge ${
              metrics.lkg > 0
                ? "badge-danger"
                : metrics.drifted > 0
                  ? "badge-warn"
                  : metrics.total > 0
                    ? "badge-ok"
                    : "badge-neutral"
            }`}
          >
            {metrics.statusLabel}
          </span>
        </div>

        <dl className="fleet-legend-list">
          <div>
            <dt>
              <span className="legend-dot dot-ok" />
              In Sync
            </dt>
            <dd className="mono">{metrics.synced}</dd>
          </div>
          <div>
            <dt>
              <span className="legend-dot dot-warn" />
              Drifted
            </dt>
            <dd className="mono">{metrics.drifted}</dd>
          </div>
          <div>
            <dt>
              <span className="legend-dot dot-danger" />
              LKG Active
            </dt>
            <dd className="mono">{metrics.lkg}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

export function StatusBreakdownBar({
  usage,
}: {
  usage: UsageSummary | null | undefined;
}) {
  const breakdown = useMemo(() => buildStatusBreakdown(usage), [usage]);

  return (
    <div className="status-breakdown-card">
      <div className="telemetry-card-header">
        <div>
          <span className="telemetry-kicker">HTTP Status Distribution</span>
          <div className="telemetry-headline">
            <strong className="mono">
              {formatCompactNumber(breakdown.total)} requests
            </strong>
            <span className="telemetry-sub">
              {breakdown.hasBreakdown
                ? "2xx / 4xx / 5xx ledger mix"
                : "Class breakdown awaiting status counters"}
            </span>
          </div>
        </div>
      </div>

      <div
        className="status-bar-track"
        role="img"
        aria-label={
          breakdown.hasBreakdown
            ? `2xx ${breakdown.pct2xx}%, 4xx ${breakdown.pct4xx}%, 5xx ${breakdown.pct5xx}%`
            : "No status class breakdown available"
        }
      >
        {breakdown.hasBreakdown ? (
          <>
            {breakdown.pct2xx > 0 ? (
              <div
                className="status-bar-seg seg-2xx"
                style={{ width: `${breakdown.pct2xx}%` }}
                title={`2xx: ${breakdown.s2xx.toLocaleString()} (${breakdown.pct2xx}%)`}
              />
            ) : null}
            {breakdown.pct4xx > 0 ? (
              <div
                className="status-bar-seg seg-4xx"
                style={{ width: `${breakdown.pct4xx}%` }}
                title={`4xx: ${breakdown.s4xx.toLocaleString()} (${breakdown.pct4xx}%)`}
              />
            ) : null}
            {breakdown.pct5xx > 0 ? (
              <div
                className="status-bar-seg seg-5xx"
                style={{ width: `${breakdown.pct5xx}%` }}
                title={`5xx: ${breakdown.s5xx.toLocaleString()} (${breakdown.pct5xx}%)`}
              />
            ) : null}
          </>
        ) : (
          <div className="status-bar-empty" />
        )}
      </div>

      <div className="status-breakdown-legend">
        <span>
          <span className="legend-dot dot-ok" />
          2xx:{" "}
          <strong className="mono">
            {breakdown.hasBreakdown
              ? `${breakdown.s2xx.toLocaleString()} (${breakdown.pct2xx}%)`
              : "—"}
          </strong>
        </span>
        <span>
          <span className="legend-dot dot-warn" />
          4xx:{" "}
          <strong className="mono">
            {breakdown.hasBreakdown
              ? `${breakdown.s4xx.toLocaleString()} (${breakdown.pct4xx}%)`
              : "—"}
          </strong>
        </span>
        <span>
          <span className="legend-dot dot-danger" />
          5xx:{" "}
          <strong className="mono">
            {breakdown.hasBreakdown
              ? `${breakdown.s5xx.toLocaleString()} (${breakdown.pct5xx}%)`
              : "—"}
          </strong>
        </span>
      </div>
    </div>
  );
}

export function RouteActivityBadge({
  state,
}: {
  state: string | undefined | null;
}) {
  const normalized = (state ?? "draft").toLowerCase();
  const isActive = normalized === "approved" || normalized === "active";
  const isRetired = normalized === "retired";
  const strokeColor = isActive
    ? "var(--status-ok)"
    : isRetired
      ? "var(--status-danger)"
      : "var(--status-warn)";

  return (
    <span
      className="route-activity-badge"
      title={isActive ? "Active edge route" : `Route state: ${normalized}`}
      aria-hidden="true"
    >
      <svg width="26" height="14" viewBox="0 0 26 14" fill="none">
        {isActive ? (
          <>
            <path
              d="M1 9 H5 L8 3 L12 11 L16 5 L19 9 H25"
              stroke={strokeColor}
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="23" cy="9" r="2" fill={strokeColor} />
          </>
        ) : (
          <path
            d="M2 7 H24"
            stroke={strokeColor}
            strokeWidth="1.5"
            strokeDasharray="3 3"
            strokeLinecap="round"
          />
        )}
      </svg>
    </span>
  );
}
