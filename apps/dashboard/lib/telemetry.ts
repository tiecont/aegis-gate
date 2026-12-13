import type {
  AuditEvent,
  UsageLedgerEntry,
  UsageSummary,
} from "./control-api.mjs";

export interface TrafficPoint {
  label: string;
  requests: number;
  errors: number;
  billedUnits: number;
  timestampMs: number | null;
}

export interface TrafficChartSeries {
  points: TrafficPoint[];
  maxRequests: number;
  maxErrors: number;
  totalRequests: number;
  totalErrors: number;
  hasData: boolean;
}

export interface TrafficSvgPoint extends TrafficPoint {
  x: number;
  y: number;
  errorHeight: number;
  errorY: number;
}

export interface TrafficSvgTick {
  value: number;
  label: string;
  y: number;
}

export interface TrafficSvgGeometry {
  linePath: string;
  areaPath: string;
  points: TrafficSvgPoint[];
  yTicks: TrafficSvgTick[];
  plotLeft: number;
  plotTop: number;
  plotWidth: number;
  plotHeight: number;
  baselineY: number;
}

export interface FleetSegment {
  key: "synced" | "drifted" | "lkg";
  label: string;
  count: number;
  ratio: number;
  dashArray: string;
  dashOffset: number;
  colorVar: string;
}

export interface FleetHealthMetrics {
  total: number;
  synced: number;
  drifted: number;
  lkg: number;
  healthyRatio: number;
  syncedRatio: number;
  driftedRatio: number;
  lkgRatio: number;
  statusLabel: "All Synced" | "Drift Detected" | "LKG Fallback" | "No Nodes";
  segments: FleetSegment[];
}

export interface StatusBreakdownMetrics {
  total: number;
  s2xx: number;
  s4xx: number;
  s5xx: number;
  pct2xx: number;
  pct4xx: number;
  pct5xx: number;
  hasBreakdown: boolean;
}

export interface ReleaseLineageNode {
  key: string;
  sequence: number;
  action: string;
  outcome: string;
  generation: number | null;
  digest: string | null;
  at: string;
  isRollback: boolean;
  isLatest: boolean;
}

function clampNonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function parseTimestampMs(raw: string | undefined | null): number | null {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return null;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatBucketLabel(
  entry: UsageLedgerEntry,
  timestampMs: number | null,
  index: number,
): string {
  if (typeof entry.period === "string" && entry.period.trim().length > 0) {
    return entry.period.trim().slice(0, 14);
  }
  if (timestampMs !== null) {
    return new Date(timestampMs).toISOString().slice(11, 16);
  }
  return `#${index + 1}`;
}

export function formatCompactNumber(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe);
  if (abs >= 1_000_000_000) {
    return `${(safe / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B`;
  }
  if (abs >= 1_000_000) {
    return `${(safe / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (abs >= 1_000) {
    return `${(safe / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  }
  return String(Math.round(safe));
}

export function buildTrafficSeries(
  usage: UsageSummary | null | undefined,
): TrafficChartSeries {
  const rawEntries = Array.isArray(usage?.entries) ? usage.entries : [];
  if (rawEntries.length === 0) {
    return {
      points: [],
      maxRequests: 0,
      maxErrors: 0,
      totalRequests: 0,
      totalErrors: 0,
      hasData: false,
    };
  }

  const normalized = rawEntries.map((entry, idx) => {
    const timestampMs =
      parseTimestampMs(entry.window_start) ??
      parseTimestampMs(entry.updated_at) ??
      null;
    const requests = clampNonNegativeInt(entry.request_count);
    const errors =
      typeof entry.error_count === "number"
        ? clampNonNegativeInt(entry.error_count)
        : clampNonNegativeInt(entry.status_4xx) +
          clampNonNegativeInt(entry.status_5xx);
    const billedUnits = clampNonNegativeInt(entry.billed_units);
    return {
      idx,
      label: formatBucketLabel(entry, timestampMs, idx),
      requests,
      errors: Math.min(requests > 0 ? requests : errors, errors),
      billedUnits,
      timestampMs,
    };
  });

  normalized.sort((a, b) => {
    if (a.timestampMs !== null && b.timestampMs !== null) {
      return a.timestampMs - b.timestampMs;
    }
    if (a.timestampMs !== null) return -1;
    if (b.timestampMs !== null) return 1;
    return a.idx - b.idx;
  });

  const points: TrafficPoint[] = normalized.map(
    ({ label, requests, errors, billedUnits, timestampMs }) => ({
      label,
      requests,
      errors,
      billedUnits,
      timestampMs,
    }),
  );

  let maxRequests = 0;
  let maxErrors = 0;
  let totalRequests = 0;
  let totalErrors = 0;
  for (const pt of points) {
    if (pt.requests > maxRequests) maxRequests = pt.requests;
    if (pt.errors > maxErrors) maxErrors = pt.errors;
    totalRequests += pt.requests;
    totalErrors += pt.errors;
  }

  return {
    points,
    maxRequests,
    maxErrors,
    totalRequests,
    totalErrors,
    hasData: points.length > 0,
  };
}

export function buildTrafficSvgGeometry(
  series: TrafficChartSeries,
  width = 640,
  height = 220,
): TrafficSvgGeometry {
  const plotLeft = 48;
  const plotTop = 18;
  const plotRight = 36;
  const plotBottom = 30;
  const plotWidth = Math.max(120, width - plotLeft - plotRight);
  const plotHeight = Math.max(80, height - plotTop - plotBottom);
  const baselineY = plotTop + plotHeight;

  const scaleMax = Math.max(1, series.maxRequests, series.maxErrors);
  const tickValues = [scaleMax, Math.round(scaleMax / 2), 0];
  const yTicks: TrafficSvgTick[] = tickValues.map((val) => ({
    value: val,
    label: formatCompactNumber(val),
    y: Number((baselineY - (val / scaleMax) * plotHeight).toFixed(2)),
  }));

  if (!series.hasData || series.points.length === 0) {
    return {
      linePath: "",
      areaPath: "",
      points: [],
      yTicks,
      plotLeft,
      plotTop,
      plotWidth,
      plotHeight,
      baselineY,
    };
  }

  const count = series.points.length;
  const points: TrafficSvgPoint[] = series.points.map((pt, index) => {
    const xRatio = count === 1 ? 0.5 : index / (count - 1);
    const x = Number((plotLeft + xRatio * plotWidth).toFixed(2));
    const yRatio = Math.min(1, Math.max(0, pt.requests / scaleMax));
    const y = Number((baselineY - yRatio * plotHeight).toFixed(2));
    const errRatio = Math.min(1, Math.max(0, pt.errors / scaleMax));
    const errorHeight =
      pt.errors > 0
        ? Math.max(2, Number((errRatio * plotHeight).toFixed(2)))
        : 0;
    const errorY = Number((baselineY - errorHeight).toFixed(2));
    return {
      ...pt,
      x,
      y,
      errorHeight,
      errorY,
    };
  });

  if (points.length === 1) {
    const sole = points[0];
    const halfSpan = Math.min(40, plotWidth / 4);
    const x0 = Number(Math.max(plotLeft, sole.x - halfSpan).toFixed(2));
    const x1 = Number(
      Math.min(plotLeft + plotWidth, sole.x + halfSpan).toFixed(2),
    );
    return {
      linePath: `M ${x0} ${sole.y} L ${x1} ${sole.y}`,
      areaPath: `M ${x0} ${baselineY} L ${x0} ${sole.y} L ${x1} ${sole.y} L ${x1} ${baselineY} Z`,
      points,
      yTicks,
      plotLeft,
      plotTop,
      plotWidth,
      plotHeight,
      baselineY,
    };
  }

  const lineCmds = points.map(
    (pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x} ${pt.y}`,
  );
  const linePath = lineCmds.join(" ");
  const first = points[0];
  const last = points[points.length - 1];
  const areaPath = `${linePath} L ${last.x} ${baselineY} L ${first.x} ${baselineY} Z`;

  return {
    linePath,
    areaPath,
    points,
    yTicks,
    plotLeft,
    plotTop,
    plotWidth,
    plotHeight,
    baselineY,
  };
}

export function buildFleetHealthMetrics(
  nodeTotalCount: number,
  nodeDriftedCount: number,
  nodeLkgCount: number,
  circumference = 2 * Math.PI * 42,
): FleetHealthMetrics {
  const total = clampNonNegativeInt(nodeTotalCount);
  const rawDrifted = clampNonNegativeInt(nodeDriftedCount);
  const rawLkg = clampNonNegativeInt(nodeLkgCount);

  if (total === 0) {
    return {
      total: 0,
      synced: 0,
      drifted: 0,
      lkg: 0,
      healthyRatio: 0,
      syncedRatio: 0,
      driftedRatio: 0,
      lkgRatio: 0,
      statusLabel: "No Nodes",
      segments: [],
    };
  }

  const lkg = Math.min(total, rawLkg);
  const drifted = Math.min(total, rawDrifted);
  const lkgSegCount = lkg;
  const driftedSegCount = Math.max(
    0,
    Math.min(total - lkgSegCount, drifted - lkgSegCount),
  );
  const syncedSegCount = Math.max(0, total - lkgSegCount - driftedSegCount);

  const synced = Math.max(0, total - Math.max(drifted, lkg));
  const healthyRatio = Number((synced / total).toFixed(4));
  const syncedRatio = Number((syncedSegCount / total).toFixed(4));
  const driftedRatio = Number((driftedSegCount / total).toFixed(4));
  const lkgRatio = Number((lkgSegCount / total).toFixed(4));

  const statusLabel =
    lkg > 0 ? "LKG Fallback" : drifted > 0 ? "Drift Detected" : "All Synced";

  const rawSlices: Array<{
    key: "synced" | "drifted" | "lkg";
    label: string;
    count: number;
    colorVar: string;
  }> = [
    {
      key: "synced",
      label: "In Sync",
      count: syncedSegCount,
      colorVar: "var(--status-ok)",
    },
    {
      key: "drifted",
      label: "Drifted",
      count: driftedSegCount,
      colorVar: "var(--status-warn)",
    },
    {
      key: "lkg",
      label: "LKG Active",
      count: lkgSegCount,
      colorVar: "var(--status-danger)",
    },
  ];

  const segments: FleetSegment[] = [];
  let accumulatedLength = 0;
  for (const slice of rawSlices) {
    if (slice.count <= 0) continue;
    const ratio = slice.count / total;
    const arcLength = ratio * circumference;
    const dashArray = `${arcLength.toFixed(2)} ${circumference.toFixed(2)}`;
    const dashOffset = Number((-accumulatedLength).toFixed(2));
    accumulatedLength += arcLength;
    segments.push({
      key: slice.key,
      label: slice.label,
      count: slice.count,
      ratio: Number(ratio.toFixed(4)),
      dashArray,
      dashOffset,
      colorVar: slice.colorVar,
    });
  }

  return {
    total,
    synced,
    drifted,
    lkg,
    healthyRatio,
    syncedRatio,
    driftedRatio,
    lkgRatio,
    statusLabel,
    segments,
  };
}

export function buildStatusBreakdown(
  usage: UsageSummary | null | undefined,
): StatusBreakdownMetrics {
  let s2xx = clampNonNegativeInt(usage?.status_2xx);
  let s4xx = clampNonNegativeInt(usage?.status_4xx);
  let s5xx = clampNonNegativeInt(usage?.status_5xx);

  if (s2xx === 0 && s4xx === 0 && s5xx === 0 && Array.isArray(usage?.entries)) {
    for (const entry of usage.entries) {
      s2xx += clampNonNegativeInt(entry.status_2xx);
      s4xx += clampNonNegativeInt(entry.status_4xx);
      s5xx += clampNonNegativeInt(entry.status_5xx);
    }
  }

  const classTotal = s2xx + s4xx + s5xx;
  if (classTotal === 0) {
    const reportedTotal = Math.max(
      clampNonNegativeInt(usage?.total_requests),
      clampNonNegativeInt(usage?.request_count),
    );
    return {
      total: reportedTotal,
      s2xx: 0,
      s4xx: 0,
      s5xx: 0,
      pct2xx: 0,
      pct4xx: 0,
      pct5xx: 0,
      hasBreakdown: false,
    };
  }

  const pct2xx = Number(((s2xx / classTotal) * 100).toFixed(1));
  const pct4xx = Number(((s4xx / classTotal) * 100).toFixed(1));
  const pct5xx = Number(Math.max(0, 100 - pct2xx - pct4xx).toFixed(1));

  return {
    total: classTotal,
    s2xx,
    s4xx,
    s5xx,
    pct2xx,
    pct4xx,
    pct5xx,
    hasBreakdown: true,
  };
}

function parseGenerationFromText(text: string | undefined): number | null {
  if (!text) return null;
  const match = /\bgen[-_\s]?(\d+)\b/i.exec(text);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function buildReleaseLineage(
  events: AuditEvent[],
  activeGeneration: number,
  activeDigest: string | null,
): ReleaseLineageNode[] {
  const safeEvents = Array.isArray(events) ? events : [];
  const releaseEvents = safeEvents.filter((event) => {
    const action = (event.action ?? "").toLowerCase();
    return (
      action.includes("publish") ||
      action.includes("publication") ||
      action.includes("rollback") ||
      action.includes("release") ||
      action.includes("config")
    );
  });

  const sorted = [...releaseEvents].sort((a, b) => b.sequence - a.sequence);
  const nodes: ReleaseLineageNode[] = sorted.map((event, idx) => {
    const gen =
      parseGenerationFromText(event.resource_id) ??
      parseGenerationFromText(event.action);
    const isRollback = (event.action ?? "").toLowerCase().includes("rollback");
    return {
      key: `audit-${event.sequence}`,
      sequence: event.sequence,
      action: event.action,
      outcome: event.outcome,
      generation: gen,
      digest:
        idx === 0 && activeDigest
          ? activeDigest
          : event.resource_id && event.resource_id.length >= 16
            ? event.resource_id
            : null,
      at: event.at,
      isRollback,
      isLatest: idx === 0,
    };
  });

  if (nodes.length === 0 && activeGeneration > 0) {
    nodes.push({
      key: `active-gen-${activeGeneration}`,
      sequence: activeGeneration,
      action: "publication.active",
      outcome: "allowed",
      generation: activeGeneration,
      digest: activeDigest,
      at: "",
      isRollback: false,
      isLatest: true,
    });
  }

  return nodes;
}
