import type { AnyNode, CommentNode, FlowEdge, FlowNode, WorkflowDefinition } from "./types";

export function toFlow(def: WorkflowDefinition): { nodes: AnyNode[]; edges: FlowEdge[] } {
  const nodes: AnyNode[] = def.nodes.map((n) => ({
    id: n.id,
    type: "omni",
    position: n.position ?? { x: 0, y: 0 },
    data: { type: n.type, typeVersion: n.typeVersion ?? 1, name: n.name, config: n.config ?? {}, credentials: n.credentials, disabled: n.disabled, settings: n.settings, groupId: n.groupId },
  }));
  for (const c of def.comments ?? []) {
    nodes.push({ id: `comment:${c.id}`, type: "comment", position: c.position, data: { text: c.text, color: c.color }, style: { width: 220 }, zIndex: -1 } as CommentNode);
  }
  const edges: FlowEdge[] = def.edges.map((e, i) => ({
    id: e.id ?? `e-${e.source}-${e.sourceHandle ?? "out-0"}-${e.target}-${e.targetHandle ?? "in-0"}-${i}`,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? "out-0",
    targetHandle: e.targetHandle ?? "in-0",
  }));
  return { nodes, edges };
}

export function toDefinition(nodes: AnyNode[], edges: FlowEdge[], extra: Pick<WorkflowDefinition, "settings" | "groups" | "name">): WorkflowDefinition {
  const flow = nodes.filter((n): n is FlowNode => n.type === "omni");
  const ids = new Set(flow.map((n) => n.id));
  return {
    name: extra.name,
    nodes: flow.map((n) => {
      const d = n.data;
      return {
        id: n.id,
        type: d.type,
        typeVersion: d.typeVersion,
        name: d.name,
        position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
        config: d.config,
        ...(d.credentials && Object.keys(d.credentials).length ? { credentials: d.credentials } : {}),
        ...(d.disabled ? { disabled: true } : {}),
        ...(d.settings && Object.keys(d.settings).length ? { settings: d.settings } : {}),
        ...(d.groupId ? { groupId: d.groupId } : {}),
      };
    }),
    edges: edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? "out-0", targetHandle: e.targetHandle ?? "in-0" })),
    comments: nodes
      .filter((n): n is CommentNode => n.type === "comment")
      .map((n) => ({ id: n.id.replace(/^comment:/, ""), text: n.data.text, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) }, color: n.data.color })),
    groups: extra.groups ?? [],
    settings: extra.settings ?? {},
  };
}

export const uid = (p = "n") => `${p}${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;

/** Unique display name (names are referenced by $node["Name"]). */
export function uniqueName(base: string, existing: Set<string>) {
  if (!existing.has(base)) return base;
  let i = 2;
  while (existing.has(`${base} ${i}`)) i++;
  return `${base} ${i}`;
}
