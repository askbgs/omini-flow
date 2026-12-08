import { z } from "zod";
import type { ExecutionContext, Item, ParamField } from "@ominiflow/node-sdk";

/** Permissive config object: known fields typed, unknown fields tolerated. */
export const cfg = <T extends z.ZodRawShape>(shape: T) => z.object(shape).passthrough();

export const credentialField = (credentialTypes: string[], required = true, label = "Credential", name = "credential"): ParamField => ({
  name,
  label,
  type: "credential",
  credentialTypes,
  required,
});

export function getPath(obj: unknown, path: string): unknown {
  if (!path) return obj;
  let cur: any = obj;
  for (const part of path.replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean)) {
    if (part === "__proto__" || part === "constructor" || part === "prototype") return undefined;
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}

export function setPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean);
  if (parts.some((p) => p === "__proto__" || p === "constructor" || p === "prototype")) throw new Error(`Invalid field path ${path}`);
  let cur: any = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur[parts[i]] == null || typeof cur[parts[i]] !== "object") cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

export function deletePath(obj: Record<string, unknown>, path: string): void {
  const parts = path.split(".").filter(Boolean);
  let cur: any = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    cur = cur?.[parts[i]];
    if (cur == null) return;
  }
  if (cur) delete cur[parts[parts.length - 1]];
}

export const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export const passthrough = (ctx: ExecutionContext) => ({ outputs: [ctx.items] });

export const kvToObject = (kv: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (Array.isArray(kv)) {
    for (const e of kv as { key?: string; name?: string; value?: unknown }[]) {
      const k = e?.key ?? e?.name;
      if (k) out[String(k)] = e.value === undefined || e.value === null ? "" : typeof e.value === "object" ? JSON.stringify(e.value) : String(e.value);
    }
  } else if (kv && typeof kv === "object") {
    for (const [k, v] of Object.entries(kv)) out[k] = typeof v === "object" ? JSON.stringify(v) : String(v ?? "");
  }
  return out;
};

export function coerce(value: unknown, type: string | undefined): unknown {
  switch (type) {
    case "number": {
      const n = Number(value);
      return Number.isNaN(n) ? value : n;
    }
    case "boolean":
      return value === true || value === "true" || value === 1 || value === "1";
    case "json":
      if (typeof value === "string") {
        try {
          return JSON.parse(value);
        } catch {
          return value;
        }
      }
      return value;
    case "string":
      return value === undefined || value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    default:
      return value;
  }
}

export const eachItem = async (ctx: ExecutionContext, fn: (item: Item, i: number) => Promise<Item | Item[] | null> | Item | Item[] | null): Promise<Item[]> => {
  const out: Item[] = [];
  for (let i = 0; i < ctx.items.length; i++) {
    const r = await fn(ctx.items[i], i);
    if (r === null) continue;
    if (Array.isArray(r)) out.push(...r);
    else out.push(r);
  }
  return out;
};

// ------------------------------------------------------------------ conditions

export const OPERATORS = [
  { value: "equals", label: "is equal to" },
  { value: "notEquals", label: "is not equal to" },
  { value: "contains", label: "contains" },
  { value: "notContains", label: "does not contain" },
  { value: "startsWith", label: "starts with" },
  { value: "endsWith", label: "ends with" },
  { value: "gt", label: "is greater than" },
  { value: "gte", label: "is greater or equal" },
  { value: "lt", label: "is less than" },
  { value: "lte", label: "is less or equal" },
  { value: "isEmpty", label: "is empty" },
  { value: "isNotEmpty", label: "is not empty" },
  { value: "isTrue", label: "is true" },
  { value: "isFalse", label: "is false" },
  { value: "regex", label: "matches regex" },
];

export const conditionSchema = z.object({
  left: z.unknown(),
  operator: z.enum(OPERATORS.map((o) => o.value) as [string, ...string[]]),
  right: z.unknown().optional(),
});
export const conditionsSchema = z.object({
  combinator: z.enum(["and", "or"]).default("and"),
  conditions: z.array(conditionSchema).default([]),
});
export type Condition = z.infer<typeof conditionSchema>;

const isEmpty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0) || (typeof v === "object" && v !== null && Object.keys(v).length === 0);

export function evalCondition(c: Condition): boolean {
  const l = c.left as any;
  const r = c.right as any;
  const ln = Number(l);
  const rn = Number(r);
  const bothNum = l !== "" && r !== "" && !Number.isNaN(ln) && !Number.isNaN(rn) && l !== null && r !== null;
  switch (c.operator) {
    case "equals":
      return bothNum ? ln === rn : String(l ?? "") === String(r ?? "");
    case "notEquals":
      return bothNum ? ln !== rn : String(l ?? "") !== String(r ?? "");
    case "contains":
      return Array.isArray(l) ? l.map(String).includes(String(r)) : String(l ?? "").includes(String(r ?? ""));
    case "notContains":
      return Array.isArray(l) ? !l.map(String).includes(String(r)) : !String(l ?? "").includes(String(r ?? ""));
    case "startsWith":
      return String(l ?? "").startsWith(String(r ?? ""));
    case "endsWith":
      return String(l ?? "").endsWith(String(r ?? ""));
    case "gt":
      return bothNum ? ln > rn : String(l) > String(r);
    case "gte":
      return bothNum ? ln >= rn : String(l) >= String(r);
    case "lt":
      return bothNum ? ln < rn : String(l) < String(r);
    case "lte":
      return bothNum ? ln <= rn : String(l) <= String(r);
    case "isEmpty":
      return isEmpty(l);
    case "isNotEmpty":
      return !isEmpty(l);
    case "isTrue":
      return l === true || l === "true" || l === 1;
    case "isFalse":
      return l === false || l === "false" || l === 0 || l === null || l === undefined || l === "";
    case "regex": {
      const src = String(r ?? "");
      if (src.length > 500) throw new Error("Regex too long");
      return new RegExp(src).test(String(l ?? ""));
    }
  }
  return false;
}

export function evalConditions(cs: { combinator?: string; conditions?: Condition[] } | undefined): boolean {
  const list = cs?.conditions ?? [];
  if (list.length === 0) return true;
  return cs?.combinator === "or" ? list.some(evalCondition) : list.every(evalCondition);
}
