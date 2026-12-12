"use client";

export interface BffErrorShape {
  error?: {
    code?: string;
    message?: string;
  };
}

export function readCsrfToken(): string {
  if (typeof document === "undefined") {
    return "";
  }
  const cookies = document.cookie.split(";");
  for (const entry of cookies) {
    const eqIndex = entry.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = entry.slice(0, eqIndex).trim();
    const value = entry.slice(eqIndex + 1).trim();
    if (name === "__Host-aegis-csrf" || name === "aegis_csrf") {
      return value;
    }
  }
  return "";
}

export function generateIdempotencyKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `aegis-${crypto.randomUUID()}`;
  }
  return `aegis-${Date.now()}-${Math.random().toString(16).slice(2, 14)}`;
}

async function parseBffResponse<T>(response: Response): Promise<T> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const errShape = payload as BffErrorShape | null;
    const message =
      errShape?.error?.message ||
      `Request failed with status ${response.status}`;
    throw new Error(message);
  }
  return payload as T;
}

export async function bffGet<T>(path: string): Promise<T> {
  const response = await fetch(path, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  return parseBffResponse<T>(response);
}

export async function bffPost<T>(
  path: string,
  body: Record<string, unknown>,
): Promise<T> {
  const csrfToken = readCsrfToken();
  if (!csrfToken) {
    throw new Error(
      "Missing CSRF session cookie (__Host-aegis-csrf or aegis_csrf). Please re-authenticate.",
    );
  }
  const response = await fetch(path, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
      "Idempotency-Key": generateIdempotencyKey(),
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  return parseBffResponse<T>(response);
}

export function isExpiringSoon(expiresAtIso: string, days = 30): boolean {
  const expiryMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiryMs)) return false;
  return expiryMs - Date.now() <= days * 24 * 60 * 60 * 1000;
}

export function formatTimestamp(iso: string | undefined | null): string {
  if (!iso) return "—";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}
