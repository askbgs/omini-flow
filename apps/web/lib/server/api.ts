import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodTypeAny, type z } from "zod";
import type { Workspace, WorkspaceMember, WorkspaceRole } from "@ominiflow/database";
import { AppError } from "@ominiflow/core";
import { rateLimit } from "@ominiflow/queue";
import { createLogger } from "@ominiflow/shared";
import { getSessionUser, membership, roleAtLeast, type SessionUser } from "./auth";

const log = createLogger("web.api");

export interface RouteContext<P> {
  req: NextRequest;
  params: P;
  ip: string;
  user: SessionUser;
  workspace: Workspace;
  member: WorkspaceMember;
  body<S extends ZodTypeAny>(schema: S): Promise<z.infer<S>>;
  query<S extends ZodTypeAny>(schema: S): z.infer<S>;
}

type PublicContext<P> = Omit<RouteContext<P>, "user" | "workspace" | "member"> & { user: SessionUser | null };

export function clientIp(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
}

/** CSRF defence for cookie-authenticated mutations: Origin (or Referer) must be our host. */
function sameOrigin(req: NextRequest): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return true;
  const origin = req.headers.get("origin") ?? req.headers.get("referer");
  if (!origin) return false;
  try {
    const o = new URL(origin);
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    const allowed = new Set([host, process.env.APP_URL ? new URL(process.env.APP_URL).host : null].filter(Boolean));
    return allowed.has(o.host);
  } catch {
    return false;
  }
}

function errorResponse(e: unknown) {
  if (e instanceof AppError) return NextResponse.json({ error: e.message, code: e.code, details: e.details }, { status: e.status });
  if (e instanceof ZodError) return NextResponse.json({ error: "Validation failed", code: "validation", details: e.flatten() }, { status: 400 });
  if (e instanceof SyntaxError) return NextResponse.json({ error: "Invalid JSON body", code: "bad_json" }, { status: 400 });
  log.error("unhandled", { error: (e as Error)?.message, stack: (e as Error)?.stack });
  return NextResponse.json({ error: "Internal server error", code: "internal" }, { status: 500 });
}

const toResponse = (r: unknown) => (r instanceof Response ? r : NextResponse.json(r ?? { ok: true }));

function helpers(req: NextRequest) {
  return {
    async body<S extends ZodTypeAny>(schema: S) {
      const text = await req.text();
      if (text.length > 2 * 1024 * 1024) throw new AppError("Request body too large", 413, "too_large");
      return schema.parse(text ? JSON.parse(text) : {});
    },
    query<S extends ZodTypeAny>(schema: S) {
      return schema.parse(Object.fromEntries(req.nextUrl.searchParams.entries()));
    },
  };
}

interface Limit {
  key: string;
  limit: number;
  windowSec: number;
}

async function applyLimit(l: Limit | undefined, id: string) {
  if (!l) return;
  const r = await rateLimit(`${l.key}:${id}`, l.limit, l.windowSec);
  if (!r.allowed) throw new AppError("Too many requests — please slow down", 429, "rate_limited");
}

/**
 * Workspace-scoped authenticated route. The workspace id always comes from the URL and
 * membership + role are verified on every request — the backend never trusts the UI.
 */
export function workspaceRoute<P extends { ws: string }>(
  opts: { role?: WorkspaceRole; limit?: Limit },
  handler: (ctx: RouteContext<P>) => Promise<unknown>,
) {
  return async (req: NextRequest, { params }: { params: Promise<P> }) => {
    try {
      if (!sameOrigin(req)) throw new AppError("Cross-site request blocked", 403, "csrf");
      const p = await params;
      const s = await getSessionUser();
      if (!s) throw new AppError("Not signed in", 401, "unauthenticated");
      if (!/^[0-9a-f-]{36}$/i.test(p.ws)) throw new AppError("Workspace not found", 404, "not_found");
      const m = await membership(s.user.id, p.ws);
      if (!m) throw new AppError("Workspace not found", 404, "not_found");
      if (opts.role && !roleAtLeast(m.role, opts.role)) throw new AppError(`Requires ${opts.role.toLowerCase()} role or higher`, 403, "forbidden");
      await applyLimit(opts.limit, `${s.user.id}`);
      const { workspace, ...member } = m;
      return toResponse(await handler({ req, params: p, ip: clientIp(req), user: s.user, workspace, member, ...helpers(req) }));
    } catch (e) {
      return errorResponse(e);
    }
  };
}

/** Authenticated route without workspace scope (profile, workspace list…). */
export function userRoute<P = Record<string, string>>(opts: { limit?: Limit }, handler: (ctx: Omit<RouteContext<P>, "workspace" | "member">) => Promise<unknown>) {
  return async (req: NextRequest, { params }: { params: Promise<P> }) => {
    try {
      if (!sameOrigin(req)) throw new AppError("Cross-site request blocked", 403, "csrf");
      const s = await getSessionUser();
      if (!s) throw new AppError("Not signed in", 401, "unauthenticated");
      await applyLimit(opts.limit, s.user.id);
      return toResponse(await handler({ req, params: await params, ip: clientIp(req), user: s.user, ...helpers(req) }));
    } catch (e) {
      return errorResponse(e);
    }
  };
}

/** Public route (auth pages, webhooks, forms). Rate limited by client IP. */
export function publicRoute<P = Record<string, string>>(opts: { limit?: Limit; csrf?: boolean }, handler: (ctx: PublicContext<P>) => Promise<unknown>) {
  return async (req: NextRequest, { params }: { params: Promise<P> }) => {
    try {
      if (opts.csrf !== false && !sameOrigin(req)) throw new AppError("Cross-site request blocked", 403, "csrf");
      const ip = clientIp(req);
      await applyLimit(opts.limit, ip);
      const s = await getSessionUser().catch(() => null);
      return toResponse(await handler({ req, params: await params, ip, user: s?.user ?? null, ...helpers(req) }));
    } catch (e) {
      return errorResponse(e);
    }
  };
}
