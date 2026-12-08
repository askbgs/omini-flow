import { z } from "zod";
import { defineNode, NodeOperationError, type ExecutionContext, type Item } from "@ominiflow/node-sdk";
import { applyHttpAuth } from "./credentials";
import { cfg, credentialField, getPath, kvToObject } from "./util";

const main = [{ name: "main" }];
const kv = z.union([z.array(z.object({ key: z.string(), value: z.unknown() })), z.record(z.unknown())]).optional();
const HTTP_CRED_TYPES = ["apiKey", "bearerToken", "basicAuth", "oauth2", "customAuth"];

interface RequestSpec {
  method: string;
  url: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  bodyType?: "none" | "json" | "form" | "raw";
  body?: unknown;
  timeoutMs?: number;
  responseFormat?: "auto" | "json" | "text";
}

async function doRequest(ctx: ExecutionContext, spec: RequestSpec) {
  const url = new URL(spec.url);
  for (const [k, v] of Object.entries(spec.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { ...(spec.headers ?? {}) };
  if (ctx.hasCredential("credential")) {
    const cred = await ctx.getCredential<Record<string, any>>("credential");
    await applyHttpAuth(cred.__type, cred, headers, url);
  }
  let body: string | undefined;
  const method = spec.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && spec.bodyType && spec.bodyType !== "none") {
    if (spec.bodyType === "json") {
      body = typeof spec.body === "string" ? spec.body : JSON.stringify(spec.body ?? {});
      headers["content-type"] ??= "application/json";
    } else if (spec.bodyType === "form") {
      body = new URLSearchParams(kvToObject(spec.body)).toString();
      headers["content-type"] ??= "application/x-www-form-urlencoded";
    } else body = String(spec.body ?? "");
  }
  const res = await ctx.http(url.toString(), { method, headers, body, timeoutMs: spec.timeoutMs ?? 30_000 });
  const ct = res.headers["content-type"] ?? "";
  let data: unknown = res.bodyText;
  if (spec.responseFormat === "json" || (spec.responseFormat !== "text" && ct.includes("json"))) {
    try {
      data = res.bodyText ? JSON.parse(res.bodyText) : null;
    } catch {
      if (spec.responseFormat === "json") throw new NodeOperationError("Response is not valid JSON", { body: res.bodyText.slice(0, 500) });
    }
  }
  return { status: res.status, headers: res.headers, data, url: res.url };
}

export const httpRequest = defineNode({
  type: "http.request",
  version: 1,
  name: "HTTP Request",
  description: "Call any HTTP API (SSRF-protected)",
  category: "api",
  icon: "Globe",
  color: "#0ea5e9",
  inputs: main,
  outputs: main,
  credentialTypes: HTTP_CRED_TYPES,
  fields: [
    { name: "method", label: "Method", type: "select", default: "GET", options: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].map((m) => ({ label: m, value: m })) },
    { name: "url", label: "URL", type: "string", required: true, placeholder: "https://api.example.com/items" },
    credentialField(HTTP_CRED_TYPES, false, "Authentication"),
    { name: "query", label: "Query parameters", type: "keyValue" },
    { name: "headers", label: "Headers", type: "keyValue" },
    { name: "bodyType", label: "Body", type: "select", default: "none", options: ["none", "json", "form", "raw"].map((v) => ({ label: v, value: v })) },
    { name: "body", label: "Body content", type: "json", showIf: { bodyType: ["json", "form", "raw"] } },
    { name: "responseFormat", label: "Response format", type: "select", default: "auto", options: ["auto", "json", "text"].map((v) => ({ label: v, value: v })) },
    { name: "fullResponse", label: "Include status & headers", type: "boolean", default: false },
    { name: "failOnError", label: "Fail on HTTP 4xx/5xx", type: "boolean", default: true },
    { name: "splitArray", label: "Split array responses into items", type: "boolean", default: false },
    { name: "timeoutMs", label: "Timeout (ms)", type: "number", default: 30000 },
    { name: "pagination", label: "Pagination", type: "select", default: "none", options: [{ label: "None", value: "none" }, { label: "Page number parameter", value: "page" }, { label: "Next URL from response", value: "nextUrl" }] },
    { name: "pageParam", label: "Page parameter name", type: "string", default: "page", showIf: { pagination: ["page"] }, expressions: false },
    { name: "nextUrlPath", label: "Next URL path in response", type: "string", default: "next", showIf: { pagination: ["nextUrl"] }, expressions: false },
    { name: "dataPath", label: "Items path in response (e.g. data.items)", type: "string", showIf: { pagination: ["page", "nextUrl"] }, expressions: false },
    { name: "maxPages", label: "Max pages", type: "number", default: 10, showIf: { pagination: ["page", "nextUrl"] } },
  ],
  configSchema: cfg({
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]).default("GET"),
    url: z.string().min(1),
    query: kv,
    headers: kv,
    bodyType: z.enum(["none", "json", "form", "raw"]).default("none"),
    body: z.unknown().optional(),
    responseFormat: z.enum(["auto", "json", "text"]).default("auto"),
    fullResponse: z.boolean().default(false),
    failOnError: z.boolean().default(true),
    splitArray: z.boolean().default(false),
    timeoutMs: z.coerce.number().int().min(100).max(300_000).default(30_000),
    pagination: z.enum(["none", "page", "nextUrl"]).default("none"),
    pageParam: z.string().default("page"),
    nextUrlPath: z.string().default("next"),
    dataPath: z.string().optional(),
    maxPages: z.coerce.number().int().min(1).max(100).default(10),
  }),
  async execute(ctx) {
    const out: Item[] = [];
    for (let i = 0; i < ctx.items.length; i++) {
      const c = ctx.rawConfig as Record<string, any>;
      const spec: RequestSpec = {
        method: String(c.method ?? "GET"),
        url: String(ctx.param("url", i)),
        query: kvToObject(ctx.param("query", i)),
        headers: kvToObject(ctx.param("headers", i)),
        bodyType: c.bodyType,
        body: ctx.param("body", i),
        timeoutMs: Number(c.timeoutMs ?? 30_000),
        responseFormat: c.responseFormat,
      };
      const pages = c.pagination && c.pagination !== "none" ? Number(c.maxPages ?? 10) : 1;
      let nextUrl: string | undefined = spec.url;
      for (let p = 0; p < pages && nextUrl; p++) {
        const s = { ...spec, url: nextUrl, query: { ...spec.query } };
        if (c.pagination === "page") s.query![c.pageParam || "page"] = String(Number(spec.query?.[c.pageParam || "page"] ?? 1) + p);
        const r = await doRequest(ctx, s);
        if (c.failOnError !== false && r.status >= 400) {
          throw new NodeOperationError(`HTTP ${r.status} from ${new URL(r.url).host}`, { status: r.status, body: typeof r.data === "string" ? r.data.slice(0, 1000) : r.data }, r.status >= 500 || r.status === 429);
        }
        let data = r.data;
        if (c.pagination && c.pagination !== "none" && c.dataPath) data = getPath(r.data, c.dataPath);
        if ((c.splitArray || (c.pagination && c.pagination !== "none")) && Array.isArray(data)) {
          for (const el of data) out.push({ json: el && typeof el === "object" ? (el as Record<string, unknown>) : { value: el }, pairedItem: i });
          if (Array.isArray(data) && data.length === 0) break;
        } else if (c.fullResponse) out.push({ json: { status: r.status, headers: r.headers, body: data }, pairedItem: i });
        else out.push({ json: data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : { body: data, status: r.status }, pairedItem: i });

        if (c.pagination === "nextUrl") {
          const n = getPath(r.data, c.nextUrlPath || "next");
          nextUrl = typeof n === "string" && n ? new URL(n, r.url).toString() : undefined;
        }
      }
    }
    return { outputs: [out] };
  },
});

export const restApi = defineNode({
  type: "http.rest",
  version: 1,
  name: "REST API",
  description: "Call a REST resource relative to a base URL (CRUD-style)",
  category: "api",
  icon: "Server",
  color: "#0ea5e9",
  inputs: main,
  outputs: main,
  credentialTypes: HTTP_CRED_TYPES,
  fields: [
    { name: "baseUrl", label: "Base URL", type: "string", required: true, placeholder: "https://api.example.com/v1" },
    credentialField(HTTP_CRED_TYPES, false, "Authentication"),
    { name: "operation", label: "Operation", type: "select", default: "list", options: [{ label: "List (GET /resource)", value: "list" }, { label: "Get (GET /resource/:id)", value: "get" }, { label: "Create (POST /resource)", value: "create" }, { label: "Update (PATCH /resource/:id)", value: "update" }, { label: "Replace (PUT /resource/:id)", value: "replace" }, { label: "Delete (DELETE /resource/:id)", value: "delete" }] },
    { name: "resource", label: "Resource path", type: "string", required: true, placeholder: "customers" },
    { name: "id", label: "Record id", type: "string", showIf: { operation: ["get", "update", "replace", "delete"] } },
    { name: "body", label: "Body (JSON)", type: "json", showIf: { operation: ["create", "update", "replace"] } },
    { name: "query", label: "Query parameters", type: "keyValue" },
  ],
  configSchema: cfg({
    baseUrl: z.string().min(1),
    operation: z.enum(["list", "get", "create", "update", "replace", "delete"]).default("list"),
    resource: z.string().min(1),
    id: z.unknown().optional(),
    body: z.unknown().optional(),
    query: kv,
  }),
  async execute(ctx) {
    const methods = { list: "GET", get: "GET", create: "POST", update: "PATCH", replace: "PUT", delete: "DELETE" } as const;
    const out: Item[] = [];
    for (let i = 0; i < ctx.items.length; i++) {
      const op = String(ctx.rawConfig.operation ?? "list") as keyof typeof methods;
      const base = String(ctx.param("baseUrl", i)).replace(/\/+$/, "");
      const res = String(ctx.param("resource", i)).replace(/^\/+/, "");
      const id = ["get", "update", "replace", "delete"].includes(op) ? `/${encodeURIComponent(String(ctx.param("id", i) ?? ""))}` : "";
      const r = await doRequest(ctx, {
        method: methods[op],
        url: `${base}/${res}${id}`,
        query: kvToObject(ctx.param("query", i)),
        bodyType: ["create", "update", "replace"].includes(op) ? "json" : "none",
        body: ctx.param("body", i),
      });
      if (r.status >= 400) throw new NodeOperationError(`HTTP ${r.status}`, { body: r.data }, r.status >= 500);
      if (Array.isArray(r.data)) r.data.forEach((d) => out.push({ json: d as Record<string, unknown>, pairedItem: i }));
      else out.push({ json: r.data && typeof r.data === "object" ? (r.data as Record<string, unknown>) : { body: r.data, status: r.status }, pairedItem: i });
    }
    return { outputs: [out] };
  },
});

export const graphql = defineNode({
  type: "http.graphql",
  version: 1,
  name: "GraphQL Request",
  description: "Send a GraphQL query or mutation",
  category: "api",
  icon: "Share2",
  color: "#e535ab",
  inputs: main,
  outputs: main,
  credentialTypes: HTTP_CRED_TYPES,
  fields: [
    { name: "endpoint", label: "Endpoint", type: "string", required: true },
    credentialField(HTTP_CRED_TYPES, false, "Authentication"),
    { name: "query", label: "Query", type: "code", required: true },
    { name: "variables", label: "Variables (JSON)", type: "json" },
    { name: "headers", label: "Headers", type: "keyValue" },
  ],
  configSchema: cfg({ endpoint: z.string().min(1), query: z.string().min(1), variables: z.unknown().optional(), headers: kv }),
  async execute(ctx) {
    const out: Item[] = [];
    for (let i = 0; i < ctx.items.length; i++) {
      let variables = ctx.param("variables", i);
      if (typeof variables === "string" && variables.trim()) variables = JSON.parse(variables);
      const r = await doRequest(ctx, {
        method: "POST",
        url: String(ctx.param("endpoint", i)),
        headers: kvToObject(ctx.param("headers", i)),
        bodyType: "json",
        body: { query: ctx.param("query", i), variables: variables ?? {} },
        responseFormat: "json",
      });
      const d = r.data as { data?: Record<string, unknown>; errors?: unknown[] };
      if (r.status >= 400 || (d?.errors?.length && !d.data)) throw new NodeOperationError("GraphQL error", d?.errors ?? d);
      out.push({ json: { ...(d?.data ?? {}), ...(d?.errors ? { errors: d.errors } : {}) }, pairedItem: i });
    }
    return { outputs: [out] };
  },
});

export const webhookResponse = defineNode({
  type: "http.webhookResponse",
  version: 1,
  name: "Webhook Response",
  description: "Return a custom HTTP response to the webhook caller",
  category: "api",
  icon: "Reply",
  color: "#0ea5e9",
  inputs: main,
  outputs: main,
  fields: [
    { name: "status", label: "Status code", type: "number", default: 200 },
    { name: "body", label: "Response body (JSON)", type: "json", default: "{{ $json }}" },
    { name: "headers", label: "Headers", type: "keyValue" },
  ],
  configSchema: cfg({ status: z.coerce.number().int().min(100).max(599).default(200), body: z.unknown().optional(), headers: kv }),
  docs: "Requires the Webhook trigger's Respond option set to 'Using a Webhook Response node'.",
  async execute(ctx) {
    const body = ctx.param("body", 0);
    return {
      outputs: [ctx.items],
      webhookResponse: { status: Number(ctx.param("status", 0) ?? 200), headers: kvToObject(ctx.param("headers", 0)), body },
    };
  },
});

export const apiNodes = [httpRequest, restApi, graphql, webhookResponse];
