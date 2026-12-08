import { promises as dns } from "node:dns";
import net from "node:net";
import { isPrivateIp } from "@ominiflow/shared";

export type Dialect = "postgres" | "mysql" | "oracle";

export interface DbConnectionConfig {
  dialect: Dialect;
  host: string;
  port?: number;
  database: string;
  user: string;
  password?: string;
  ssl?: "disable" | "require" | "verify-full";
}

export interface DbClient {
  query(sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[]; affected: number }>;
  close(): Promise<void>;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_$]*(\.[A-Za-z_][A-Za-z0-9_$]*)?$/;

export function quoteIdent(dialect: Dialect, name: string): string {
  if (!IDENT.test(name)) throw new Error(`Invalid identifier "${name}"`);
  const q = dialect === "mysql" ? "`" : '"';
  return name
    .split(".")
    .map((p) => (dialect === "oracle" ? p.toUpperCase() : p))
    .map((p) => `${q}${p}${q}`)
    .join(".");
}

export const placeholder = (dialect: Dialect, i: number) => (dialect === "postgres" ? `$${i + 1}` : dialect === "oracle" ? `:${i + 1}` : "?");

/** Resolve the host and refuse private/internal addresses unless explicitly allowed. Returns the IP to connect to. */
async function resolveSafeHost(host: string): Promise<string> {
  const allowPrivate = process.env.ALLOW_PRIVATE_NETWORK_REQUESTS === "true";
  const ip = net.isIP(host) ? host : (await dns.lookup(host)).address;
  if (!allowPrivate && isPrivateIp(ip)) {
    throw new Error(`Database host ${host} resolves to a private address (${ip}); connections to internal networks are blocked`);
  }
  return ip;
}

export async function connect(c: DbConnectionConfig): Promise<DbClient> {
  const ip = await resolveSafeHost(c.host);
  const sslMode = c.ssl ?? "require";
  if (c.dialect === "postgres") {
    const { default: pg } = await import("pg");
    const client = new pg.Client({
      host: ip,
      port: c.port ?? 5432,
      database: c.database,
      user: c.user,
      password: c.password,
      ssl: sslMode === "disable" ? false : { rejectUnauthorized: sslMode === "verify-full", servername: net.isIP(c.host) ? undefined : c.host },
      connectionTimeoutMillis: 10_000,
      statement_timeout: 60_000,
    });
    await client.connect();
    return {
      async query(sql, params) {
        const r = await client.query(sql, params as any[]);
        return { rows: r.rows, affected: r.rowCount ?? 0 };
      },
      close: () => client.end(),
    };
  }
  if (c.dialect === "mysql") {
    const mysql = await import("mysql2/promise");
    const conn = await mysql.createConnection({
      host: ip,
      port: c.port ?? 3306,
      database: c.database,
      user: c.user,
      password: c.password,
      ssl: sslMode === "disable" ? undefined : { rejectUnauthorized: sslMode === "verify-full" },
      connectTimeout: 10_000,
    });
    return {
      async query(sql, params) {
        const [res] = await conn.execute(sql, params as any[]);
        if (Array.isArray(res)) return { rows: res as Record<string, unknown>[], affected: res.length };
        return { rows: [], affected: (res as any).affectedRows ?? 0 };
      },
      close: () => conn.end(),
    };
  }
  // Oracle — node-oracledb thin mode (no Instant Client needed)
  const { default: oracledb } = await import("oracledb");
  const conn = await oracledb.getConnection({
    user: c.user,
    password: c.password,
    connectString: `${ip}:${c.port ?? 1521}/${c.database}`,
  });
  return {
    async query(sql, params) {
      const r = await conn.execute(sql, params as any[], { outFormat: oracledb.OUT_FORMAT_OBJECT, autoCommit: true });
      return { rows: (r.rows as Record<string, unknown>[]) ?? [], affected: r.rowsAffected ?? (r.rows?.length ?? 0) };
    },
    close: () => conn.close(),
  };
}

export async function testDbConnection(c: DbConnectionConfig): Promise<{ ok: boolean; message: string }> {
  let client: DbClient | undefined;
  try {
    client = await connect(c);
    await client.query(c.dialect === "oracle" ? "SELECT 1 AS ok FROM dual" : "SELECT 1 AS ok", []);
    return { ok: true, message: `Connected to ${c.dialect} at ${c.host}` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  } finally {
    await client?.close().catch(() => undefined);
  }
}

export interface CrudArgs {
  table: string;
  columns?: Record<string, unknown>;
  where?: { column: string; operator: string; value: unknown }[];
  limit?: number;
  orderBy?: string;
  returning?: boolean;
}

const WHERE_OPS = new Set(["=", "!=", "<>", "<", "<=", ">", ">=", "LIKE", "ILIKE", "IS NULL", "IS NOT NULL"]);

function whereClause(d: Dialect, where: CrudArgs["where"], params: unknown[]): string {
  if (!where?.length) return "";
  const parts = where.map((w) => {
    const op = String(w.operator || "=").toUpperCase();
    if (!WHERE_OPS.has(op)) throw new Error(`Unsupported operator ${op}`);
    if (op === "ILIKE" && d !== "postgres") throw new Error("ILIKE is only supported on PostgreSQL");
    if (op.startsWith("IS ")) return `${quoteIdent(d, w.column)} ${op}`;
    params.push(w.value);
    return `${quoteIdent(d, w.column)} ${op} ${placeholder(d, params.length - 1)}`;
  });
  return ` WHERE ${parts.join(" AND ")}`;
}

/** Build parameterized CRUD statements — identifiers are validated & quoted, values are bound. */
export function buildStatement(d: Dialect, op: "select" | "insert" | "update" | "delete", a: CrudArgs): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const t = quoteIdent(d, a.table);
  if (op === "select") {
    let sql = `SELECT * FROM ${t}${whereClause(d, a.where, params)}`;
    if (a.orderBy) {
      const [col, dir] = a.orderBy.trim().split(/\s+/);
      sql += ` ORDER BY ${quoteIdent(d, col)} ${dir?.toUpperCase() === "DESC" ? "DESC" : "ASC"}`;
    }
    const limit = Math.min(Math.max(1, a.limit ?? 100), 10_000);
    sql += d === "oracle" ? ` FETCH FIRST ${limit} ROWS ONLY` : ` LIMIT ${limit}`;
    return { sql, params };
  }
  if (op === "insert") {
    const cols = Object.keys(a.columns ?? {});
    if (!cols.length) throw new Error("Insert requires at least one column");
    const vals = cols.map((c) => {
      params.push(a.columns![c]);
      return placeholder(d, params.length - 1);
    });
    const ret = a.returning && d === "postgres" ? " RETURNING *" : "";
    return { sql: `INSERT INTO ${t} (${cols.map((c) => quoteIdent(d, c)).join(", ")}) VALUES (${vals.join(", ")})${ret}`, params };
  }
  if (op === "update") {
    const cols = Object.keys(a.columns ?? {});
    if (!cols.length) throw new Error("Update requires at least one column");
    if (!a.where?.length) throw new Error("Update requires at least one WHERE condition");
    const sets = cols.map((c) => {
      params.push(a.columns![c]);
      return `${quoteIdent(d, c)} = ${placeholder(d, params.length - 1)}`;
    });
    const ret = a.returning && d === "postgres" ? " RETURNING *" : "";
    return { sql: `UPDATE ${t} SET ${sets.join(", ")}${whereClause(d, a.where, params)}${ret}`, params };
  }
  if (!a.where?.length) throw new Error("Delete requires at least one WHERE condition");
  return { sql: `DELETE FROM ${t}${whereClause(d, a.where, params)}`, params };
}
