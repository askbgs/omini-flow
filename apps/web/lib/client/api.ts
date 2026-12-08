"use client";

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public details?: any) {
    super(message);
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers: opts.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
    signal: opts.signal,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/auth")) window.location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
    throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status, data.code, data.details);
  }
  return data as T;
}

/** Collect human-readable messages from an ApiError's validation details. */
export function errorMessages(e: unknown): string[] {
  if (!(e instanceof ApiError)) return [(e as Error)?.message ?? "Something went wrong"];
  const d = e.details;
  if (Array.isArray(d)) return [e.message, ...d.filter((i: any) => i.severity !== "warning").map((i: any) => i.message)];
  if (d?.issues && Array.isArray(d.issues)) return [e.message, ...d.issues.map((i: any) => i.message)];
  if (d?.fieldErrors) return [e.message, ...Object.entries(d.fieldErrors).map(([k, v]) => `${k}: ${(v as string[]).join(", ")}`)];
  return [e.message];
}
