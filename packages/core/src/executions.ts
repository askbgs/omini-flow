import { prisma, type TriggerType } from "@ominiflow/database";
import { enqueueExecution, channels, publish, redis, type Redis } from "@ominiflow/queue";
import type { Item } from "@ominiflow/node-sdk";
import type { WorkflowDefinition } from "@ominiflow/workflow-engine";
import { assertExecutionQuota, recordUsage } from "./billing";
import { AppError } from "./errors";

export interface CreateExecutionInput {
  workspaceId: string;
  workflowId: string;
  triggerType: TriggerType;
  /** Run a specific published version (production). */
  versionId?: string | null;
  /** Run an unpublished draft snapshot (test runs). */
  draftDefinition?: WorkflowDefinition;
  isTest?: boolean;
  startNodeId?: string;
  triggerItems?: Item[];
  triggerPayload?: Record<string, unknown> | null;
  retryOf?: string;
  attempt?: number;
}

/**
 * Create an execution record (QUEUED) and enqueue it. Counts against the monthly quota.
 * The web process never runs workflows itself — workers do.
 */
export async function createExecution(input: CreateExecutionInput) {
  if (!input.versionId && !input.draftDefinition) throw new AppError("Nothing to execute: no published version or draft provided");
  await assertExecutionQuota(input.workspaceId);
  const execution = await prisma.execution.create({
    data: {
      workspaceId: input.workspaceId,
      workflowId: input.workflowId,
      workflowVersionId: input.versionId ?? null,
      draftDefinition: (input.draftDefinition as object) ?? undefined,
      isTest: Boolean(input.isTest),
      triggerType: input.triggerType,
      triggerPayload: (input.triggerPayload as object) ?? undefined,
      retryOf: input.retryOf,
      attempt: input.attempt ?? 1,
      state: {
        v: 1,
        startNodeId: input.startNodeId ?? null,
        triggerItems: input.triggerItems ?? [{ json: input.triggerPayload ?? {} }],
        completed: {},
      } as object,
    },
  });
  await recordUsage(input.workspaceId, "EXECUTION", 1, execution.id);
  await enqueueExecution(execution.id);
  await publish(channels.workspace(input.workspaceId), { type: "execution.queued", executionId: execution.id, workflowId: input.workflowId });
  return execution;
}

/** Wait for the worker to publish a webhook response (sync webhook mode). */
export async function waitForWebhookResponse(executionId: string, timeoutMs: number, subscriber: Redis): Promise<{ status: number; headers?: Record<string, string>; body: unknown } | null> {
  const channel = channels.webhookResponse(executionId);
  return new Promise((resolve) => {
    const timer = setTimeout(() => done(null), timeoutMs);
    const onMessage = (ch: string, msg: string) => {
      if (ch === channel) done(JSON.parse(msg));
    };
    const done = (v: any) => {
      clearTimeout(timer);
      subscriber.off("message", onMessage);
      subscriber.unsubscribe(channel).catch(() => undefined);
      resolve(v);
    };
    subscriber.on("message", onMessage);
    subscriber
      .subscribe(channel)
      .then(async () => {
        // the worker may have finished before we subscribed
        const stored = await redis().get(`omini:whresp:${executionId}`);
        if (stored) done(JSON.parse(stored));
      })
      .catch(() => done(null));
  });
}
