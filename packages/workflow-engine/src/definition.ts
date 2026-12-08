import { z } from "zod";

export const nodeSettingsSchema = z
  .object({
    retryOnFail: z.boolean().default(false),
    maxTries: z.number().int().min(1).max(10).default(3),
    /** Base backoff in ms; doubles each attempt. */
    retryBackoffMs: z.number().int().min(0).max(300_000).default(1000),
    timeoutMs: z.number().int().min(100).max(3_600_000).optional(),
    continueOnFail: z.boolean().default(false),
    notes: z.string().max(5000).optional(),
  })
  .partial();

export const workflowNodeSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.string().min(1).max(100),
  typeVersion: z.number().int().min(1).default(1),
  name: z.string().min(1).max(120),
  position: z.object({ x: z.number(), y: z.number() }).default({ x: 0, y: 0 }),
  config: z.record(z.unknown()).default({}),
  /** slot → credential id. Never contains secret material. */
  credentials: z.record(z.string().uuid()).optional(),
  disabled: z.boolean().optional(),
  settings: nodeSettingsSchema.optional(),
  /** Visual group id (node grouping in the editor). */
  groupId: z.string().optional(),
});

export const workflowEdgeSchema = z.object({
  id: z.string().min(1).max(200).optional(),
  source: z.string().min(1),
  sourceHandle: z.string().optional(),
  target: z.string().min(1),
  targetHandle: z.string().optional(),
});

export const workflowSettingsSchema = z
  .object({
    timezone: z.string().optional(),
    executionTimeoutMs: z.number().int().min(1000).max(86_400_000).optional(),
    variables: z.record(z.string()).optional(),
    saveSuccessfulData: z.boolean().optional(),
    /** Allow independent branches to run concurrently. */
    parallelBranches: z.boolean().optional(),
  })
  .partial();

export const workflowCommentSchema = z.object({
  id: z.string(),
  text: z.string().max(5000),
  position: z.object({ x: z.number(), y: z.number() }),
  color: z.string().optional(),
});

export const workflowGroupSchema = z.object({
  id: z.string(),
  label: z.string().max(120),
  color: z.string().optional(),
});

export const workflowDefinitionSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  nodes: z.array(workflowNodeSchema).max(500),
  edges: z.array(workflowEdgeSchema).max(2000),
  settings: workflowSettingsSchema.optional(),
  comments: z.array(workflowCommentSchema).max(200).optional(),
  groups: z.array(workflowGroupSchema).max(100).optional(),
});

export type WorkflowNode = z.infer<typeof workflowNodeSchema>;
export type WorkflowEdge = z.infer<typeof workflowEdgeSchema>;
export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>;
export type NodeSettings = z.infer<typeof nodeSettingsSchema>;

/** Port handles are "out-0", "out-1", "in-0" … ; missing handle means port 0. */
export const portIndex = (handle: string | undefined | null): number => {
  if (!handle) return 0;
  const m = handle.match(/-(\d+)$/);
  return m ? Number(m[1]) : 0;
};

export const emptyDefinition = (): WorkflowDefinition => ({
  nodes: [],
  edges: [],
  settings: {},
  comments: [],
  groups: [],
});

/** Strip anything secret-looking from a definition before export. */
export function sanitizeForExport(def: WorkflowDefinition): WorkflowDefinition {
  return {
    ...def,
    nodes: def.nodes.map((n) => ({ ...n, credentials: n.credentials ? Object.fromEntries(Object.keys(n.credentials).map((k) => [k, "00000000-0000-0000-0000-000000000000"])) : undefined })),
  };
}
