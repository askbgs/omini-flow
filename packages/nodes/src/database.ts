import { z } from "zod";
import { defineNode, NodeOperationError, type ExecutionContext, type Item, type WorkflowNodeDefinition } from "@ominiflow/node-sdk";
import { cfg, credentialField } from "./util";
import { buildStatement, connect, type Dialect, type DbConnectionConfig } from "./db/driver";

const main = [{ name: "main" }];
const whereSchema = z.array(z.object({ column: z.string(), operator: z.string().default("="), value: z.unknown().optional() })).default([]);

type Op = "select" | "insert" | "update" | "delete" | "query";

async function runDb(ctx: ExecutionContext, fixedDialect: Dialect | null, fixedOp: Op | null): Promise<Item[]> {
  const conn = await ctx.getCredential<DbConnectionConfig>("credential");
  if (fixedDialect && conn.dialect !== fixedDialect) {
    throw new NodeOperationError(`This node needs a ${fixedDialect} connection but the credential is ${conn.dialect}`);
  }
  const op = (fixedOp ?? (ctx.rawConfig.operation as Op) ?? "select") as Op;
  const client = await connect(conn);
  const out: Item[] = [];
  try {
    const runs = op === "query" && ctx.rawConfig.runOnce ? 1 : Math.max(1, ctx.items.length);
    for (let i = 0; i < runs; i++) {
      let sql: string;
      let params: unknown[];
      if (op === "query") {
        sql = String(ctx.rawConfig.query ?? "");
        if (/\{\{/.test(sql)) throw new NodeOperationError("Expressions are not allowed in SQL text — use query parameters ($1 / ? / :1) instead");
        const p = ctx.param<unknown>("parameters", i);
        params = Array.isArray(p) ? p : typeof p === "string" && p.trim() ? JSON.parse(p) : [];
      } else {
        const cols = ctx.param<unknown>("columns", i);
        ({ sql, params } = buildStatement(conn.dialect, op, {
          table: String(ctx.rawConfig.table ?? ""),
          columns: (typeof cols === "string" ? JSON.parse(cols) : cols) as Record<string, unknown>,
          where: ctx.param<{ column: string; operator: string; value: unknown }[]>("where", i),
          limit: Number(ctx.rawConfig.limit ?? 100),
          orderBy: ctx.rawConfig.orderBy ? String(ctx.rawConfig.orderBy) : undefined,
          returning: true,
        }));
      }
      const r = await client.query(sql, params);
      if (r.rows.length) r.rows.forEach((row) => out.push({ json: row, pairedItem: i }));
      else out.push({ json: { success: true, affectedRows: r.affected }, pairedItem: i });
    }
  } finally {
    await client.close().catch(() => undefined);
  }
  return out;
}

function dbFields(withOp: boolean) {
  return [
    credentialField(["databaseConnection"], true, "Database connection"),
    ...(withOp
      ? [{ name: "operation", label: "Operation", type: "select" as const, default: "select", options: ["select", "insert", "update", "delete", "query"].map((v) => ({ label: v === "query" ? "Execute SQL query" : v[0].toUpperCase() + v.slice(1), value: v })) }]
      : []),
    { name: "table", label: "Table", type: "string" as const, expressions: false, showIf: withOp ? { operation: ["select", "insert", "update", "delete"] } : undefined },
    { name: "columns", label: "Columns (JSON object, values may use {{ }})", type: "json" as const, showIf: withOp ? { operation: ["insert", "update"] } : undefined },
    { name: "where", label: "Where (column / operator / value)", type: "list" as const, showIf: withOp ? { operation: ["select", "update", "delete"] } : undefined },
    { name: "orderBy", label: "Order by (e.g. created_at DESC)", type: "string" as const, expressions: false, showIf: withOp ? { operation: ["select"] } : undefined },
    { name: "limit", label: "Limit", type: "number" as const, default: 100, showIf: withOp ? { operation: ["select"] } : undefined },
    { name: "query", label: "SQL (use $1 / ? / :1 placeholders)", type: "code" as const, expressions: false, showIf: withOp ? { operation: ["query"] } : undefined },
    { name: "parameters", label: "Query parameters (JSON array, may use {{ }})", type: "json" as const, showIf: withOp ? { operation: ["query"] } : undefined },
    { name: "runOnce", label: "Run once (not per item)", type: "boolean" as const, default: false, showIf: withOp ? { operation: ["query"] } : undefined },
  ];
}

const schema = cfg({
  operation: z.enum(["select", "insert", "update", "delete", "query"]).default("select"),
  table: z.string().optional(),
  columns: z.unknown().optional(),
  where: whereSchema,
  orderBy: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(10_000).default(100),
  query: z.string().optional(),
  parameters: z.unknown().optional(),
  runOnce: z.boolean().default(false),
});

const validateDb = (fixedOp: Op | null) => (c: Record<string, unknown>) => {
  const op = (fixedOp ?? c.operation ?? "select") as Op;
  const issues = [];
  if (op === "query" && !c.query) issues.push({ path: "query", message: "SQL is required" });
  if (op !== "query" && !c.table) issues.push({ path: "table", message: "Table is required" });
  if (typeof c.query === "string" && c.query.includes("{{")) issues.push({ path: "query", message: "Use query parameters instead of {{ }} inside SQL" });
  return { ok: issues.length === 0, issues };
};

function dialectNode(type: string, name: string, dialect: Dialect, color: string): WorkflowNodeDefinition {
  return defineNode({
    type,
    version: 1,
    name,
    description: `Query ${name} with parameterized statements`,
    category: "database",
    icon: "Database",
    color,
    inputs: main,
    outputs: main,
    credentialTypes: ["databaseConnection"],
    fields: dbFields(true),
    configSchema: schema,
    validate: validateDb(null),
    async execute(ctx) {
      return { outputs: [await runDb(ctx, dialect, null)] };
    },
  });
}

function opNode(type: string, name: string, op: Op, icon: string): WorkflowNodeDefinition {
  return defineNode({
    type,
    version: 1,
    name,
    description: `${name} on any connected database (PostgreSQL, MySQL, Oracle)`,
    category: "database",
    icon,
    color: "#64748b",
    inputs: main,
    outputs: main,
    credentialTypes: ["databaseConnection"],
    fields: dbFields(false).filter((f) => {
      if (op === "query") return ["credential", "query", "parameters", "runOnce"].includes(f.name);
      if (op === "select") return ["credential", "table", "where", "orderBy", "limit"].includes(f.name);
      if (op === "insert") return ["credential", "table", "columns"].includes(f.name);
      if (op === "update") return ["credential", "table", "columns", "where"].includes(f.name);
      return ["credential", "table", "where"].includes(f.name);
    }),
    configSchema: schema,
    validate: validateDb(op),
    async execute(ctx) {
      return { outputs: [await runDb(ctx, null, op)] };
    },
  });
}

export const databaseNodes = [
  dialectNode("db.postgres", "PostgreSQL", "postgres", "#336791"),
  dialectNode("db.mysql", "MySQL", "mysql", "#00758f"),
  dialectNode("db.oracle", "Oracle Database", "oracle", "#c74634"),
  opNode("db.sql", "SQL Query", "query", "Terminal"),
  opNode("db.select", "Select Records", "select", "TableProperties"),
  opNode("db.insert", "Insert Record", "insert", "SquarePlus"),
  opNode("db.update", "Update Record", "update", "SquarePen"),
  opNode("db.delete", "Delete Record", "delete", "Trash2"),
];
