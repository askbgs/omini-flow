import { workflowDefinitionSchema, portIndex, type WorkflowDefinition } from "./definition";
import { checkTemplateSyntax, hasExpression } from "./expression";
import { findCycle } from "./graph";
import type { NodeRegistry } from "./registry";

export interface WorkflowIssue {
  severity: "error" | "warning";
  nodeId?: string;
  path?: string;
  code: string;
  message: string;
}

export interface WorkflowValidation {
  ok: boolean;
  definition?: WorkflowDefinition;
  issues: WorkflowIssue[];
  unknownNodeTypes: string[];
  missingCredentials: { nodeId: string; nodeName: string; slot: string; credentialTypes: string[] }[];
}

export interface ValidateOptions {
  /** Publishing is stricter: requires a trigger and all required credentials. */
  mode?: "draft" | "publish";
  /** Credential ids that exist in the workspace (others are reported missing). */
  knownCredentialIds?: Set<string>;
}

function getAt(obj: unknown, path: (string | number)[]): unknown {
  let cur = obj as any;
  for (const p of path) cur = cur?.[p];
  return cur;
}

export function validateWorkflow(input: unknown, registry: NodeRegistry, opts: ValidateOptions = {}): WorkflowValidation {
  const mode = opts.mode ?? "draft";
  const issues: WorkflowIssue[] = [];
  const unknownNodeTypes = new Set<string>();
  const missingCredentials: WorkflowValidation["missingCredentials"] = [];

  const parsed = workflowDefinitionSchema.safeParse(input);
  if (!parsed.success) {
    for (const i of parsed.error.issues) {
      issues.push({ severity: "error", code: "schema", path: i.path.join("."), message: i.message });
    }
    return { ok: false, issues, unknownNodeTypes: [], missingCredentials };
  }
  const def = parsed.data;
  const ids = new Set<string>();
  const names = new Set<string>();
  const byId = new Map(def.nodes.map((n) => [n.id, n]));

  for (const n of def.nodes) {
    if (ids.has(n.id)) issues.push({ severity: "error", nodeId: n.id, code: "duplicate_id", message: `Duplicate node id "${n.id}"` });
    ids.add(n.id);
    if (names.has(n.name)) issues.push({ severity: "error", nodeId: n.id, code: "duplicate_name", message: `Duplicate node name "${n.name}" — names must be unique for $node[...] references` });
    names.add(n.name);

    const nd = registry.get(n.type, n.typeVersion);
    if (!nd) {
      if (registry.has(n.type)) {
        issues.push({ severity: "error", nodeId: n.id, code: "incompatible_version", message: `Node "${n.name}" uses ${n.type} v${n.typeVersion}, which is not installed (latest v${registry.latestVersion(n.type)})` });
      } else {
        unknownNodeTypes.add(n.type);
        issues.push({ severity: "error", nodeId: n.id, code: "unknown_node", message: `Unknown node type "${n.type}" on "${n.name}"` });
      }
      continue;
    }

    // configuration schema — values that are expressions are resolved at runtime, so skip their type checks
    const res = nd.configSchema.safeParse(n.config);
    if (!res.success) {
      for (const i of res.error.issues) {
        const v = getAt(n.config, i.path);
        if (hasExpression(v)) continue;
        issues.push({ severity: "error", nodeId: n.id, path: i.path.join("."), code: "config", message: `${n.name}: ${i.path.join(".") || "config"} — ${i.message}` });
      }
    }
    if (nd.validate) {
      const r = nd.validate(n.config);
      for (const i of r.issues) issues.push({ severity: "error", nodeId: n.id, path: i.path, code: "config", message: `${n.name}: ${i.message}` });
    }

    // expression syntax
    const walk = (v: unknown, path: string) => {
      if (typeof v === "string" && hasExpression(v)) {
        const err = checkTemplateSyntax(v);
        if (err) issues.push({ severity: "error", nodeId: n.id, path, code: "expression", message: `${n.name}: invalid expression in ${path} — ${err}` });
      } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
      else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => walk(x, path ? `${path}.${k}` : k));
    };
    walk(n.config, "");

    // credentials
    for (const f of nd.fields.filter((f) => f.type === "credential")) {
      const credId = n.credentials?.[f.name];
      const missing = !credId || (opts.knownCredentialIds && !opts.knownCredentialIds.has(credId));
      if (missing && f.required) {
        missingCredentials.push({ nodeId: n.id, nodeName: n.name, slot: f.name, credentialTypes: f.credentialTypes ?? [] });
        issues.push({
          severity: mode === "publish" ? "error" : "warning",
          nodeId: n.id,
          code: "missing_credential",
          message: `${n.name}: credential "${f.label}" is not set`,
        });
      }
    }
  }

  // edges
  for (const e of def.edges) {
    const s = byId.get(e.source);
    const t = byId.get(e.target);
    if (!s || !t) {
      issues.push({ severity: "error", code: "dangling_edge", message: `Connection ${e.source} → ${e.target} references a missing node` });
      continue;
    }
    const sd = registry.get(s.type, s.typeVersion);
    const td = registry.get(t.type, t.typeVersion);
    if (sd) {
      const outs = registry.outputsFor(sd, s.config);
      if (portIndex(e.sourceHandle) >= outs.length) issues.push({ severity: "error", nodeId: s.id, code: "bad_port", message: `${s.name} has no output port ${portIndex(e.sourceHandle)}` });
    }
    if (td) {
      if (td.trigger) issues.push({ severity: "error", nodeId: t.id, code: "trigger_input", message: `Trigger "${t.name}" cannot have incoming connections` });
      else if (portIndex(e.targetHandle) >= td.inputs.length) issues.push({ severity: "error", nodeId: t.id, code: "bad_port", message: `${t.name} has no input port ${portIndex(e.targetHandle)}` });
    }
  }

  const cycle = findCycle(def);
  if (cycle) {
    issues.push({ severity: "error", code: "cycle", message: `Workflow contains a cycle: ${cycle.map((id) => byId.get(id)?.name ?? id).join(" → ")}. Use the Loop / Split in Batches nodes for iteration.` });
  }

  const triggers = def.nodes.filter((n) => registry.get(n.type, n.typeVersion)?.trigger && !n.disabled);
  if (triggers.length === 0) {
    issues.push({ severity: mode === "publish" ? "error" : "warning", code: "no_trigger", message: "Workflow has no trigger node" });
  }

  // nodes not connected to any trigger never run
  const connected = new Set<string>();
  for (const t of triggers) {
    const stack = [t.id];
    while (stack.length) {
      const id = stack.pop()!;
      if (connected.has(id)) continue;
      connected.add(id);
      def.edges.filter((e) => e.source === id).forEach((e) => stack.push(e.target));
    }
  }
  for (const n of def.nodes) {
    if (!connected.has(n.id) && triggers.length) {
      issues.push({ severity: "warning", nodeId: n.id, code: "unreachable", message: `"${n.name}" is not connected to a trigger and will never run` });
    }
  }

  return {
    ok: !issues.some((i) => i.severity === "error"),
    definition: def,
    issues,
    unknownNodeTypes: [...unknownNodeTypes],
    missingCredentials,
  };
}
