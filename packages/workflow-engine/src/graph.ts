import type { WorkflowDefinition, WorkflowEdge } from "./definition";

export interface Graph {
  incoming: Map<string, WorkflowEdge[]>;
  outgoing: Map<string, WorkflowEdge[]>;
}

export function buildGraph(def: WorkflowDefinition): Graph {
  const incoming = new Map<string, WorkflowEdge[]>();
  const outgoing = new Map<string, WorkflowEdge[]>();
  for (const n of def.nodes) {
    incoming.set(n.id, []);
    outgoing.set(n.id, []);
  }
  for (const e of def.edges) {
    incoming.get(e.target)?.push(e);
    outgoing.get(e.source)?.push(e);
  }
  return { incoming, outgoing };
}

/** Node ids reachable downstream of `start` (inclusive). */
export function reachableFrom(graph: Graph, start: string): Set<string> {
  const seen = new Set<string>([start]);
  const stack = [start];
  while (stack.length) {
    const id = stack.pop()!;
    for (const e of graph.outgoing.get(id) ?? []) {
      if (!seen.has(e.target)) {
        seen.add(e.target);
        stack.push(e.target);
      }
    }
  }
  return seen;
}

/** Returns a cycle path if the graph contains one, else null. */
export function findCycle(def: WorkflowDefinition): string[] | null {
  const graph = buildGraph(def);
  const state = new Map<string, 0 | 1 | 2>();
  const path: string[] = [];
  const visit = (id: string): string[] | null => {
    state.set(id, 1);
    path.push(id);
    for (const e of graph.outgoing.get(id) ?? []) {
      const s = state.get(e.target) ?? 0;
      if (s === 1) return [...path.slice(path.indexOf(e.target)), e.target];
      if (s === 0) {
        const c = visit(e.target);
        if (c) return c;
      }
    }
    path.pop();
    state.set(id, 2);
    return null;
  };
  for (const n of def.nodes) {
    if ((state.get(n.id) ?? 0) === 0) {
      const c = visit(n.id);
      if (c) return c;
    }
  }
  return null;
}

/** Simple layered auto-layout (left → right) used by the editor and AI generator. */
export function autoLayout(def: WorkflowDefinition, dx = 280, dy = 140): WorkflowDefinition {
  const graph = buildGraph(def);
  const depth = new Map<string, number>();
  const roots = def.nodes.filter((n) => (graph.incoming.get(n.id) ?? []).length === 0);
  const queue = roots.map((r) => r.id);
  roots.forEach((r) => depth.set(r.id, 0));
  let guard = 0;
  while (queue.length && guard++ < 10_000) {
    const id = queue.shift()!;
    for (const e of graph.outgoing.get(id) ?? []) {
      const d = (depth.get(id) ?? 0) + 1;
      if ((depth.get(e.target) ?? -1) < d && d < def.nodes.length + 1) {
        depth.set(e.target, d);
        queue.push(e.target);
      }
    }
  }
  const rows = new Map<number, number>();
  return {
    ...def,
    nodes: def.nodes.map((n) => {
      const d = depth.get(n.id) ?? 0;
      const r = rows.get(d) ?? 0;
      rows.set(d, r + 1);
      return { ...n, position: { x: 80 + d * dx, y: 120 + r * dy } };
    }),
  };
}
