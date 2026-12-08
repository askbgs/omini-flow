# Architecture

OminiFlow AI is a pnpm monorepo with two deployable services and a set of shared packages.

```
               ┌──────────────── Browser ────────────────┐
               │ Next.js UI · React Flow editor · SSE    │
               └───────────────┬─────────────────────────┘
                               │ HTTPS (cookie session, CSRF origin check)
┌──────────────────────────────▼──────────────────────────────┐
│ apps/web  (Railway "web")                                    │
│  • App Router pages            • /api/w/:ws/*  (tenant-scoped)│
│  • /api/webhooks/:path         • /api/forms/:path             │
│  • SSE: /executions/:id/stream (Redis pub/sub → browser)      │
│  Never executes workflows — it only creates executions.       │
└───────┬───────────────────────────────┬──────────────────────┘
        │ Prisma (pg pool)              │ BullMQ enqueue / pub-sub
┌───────▼────────┐              ┌───────▼────────┐
│  PostgreSQL    │◄────────────►│     Redis      │
└───────▲────────┘              └───────▲────────┘
        │                               │
┌───────┴───────────────────────────────┴──────────────────────┐
│ apps/worker (Railway "worker")                                │
│  • executions queue  → workflow-engine.runWorkflow()          │
│  • triggers queue    → cron schedules, DB polling             │
│  • maintenance queue → retention pruning, orphan recovery     │
│  • /health endpoint, graceful SIGTERM shutdown                │
└───────────────────────────────────────────────────────────────┘
```

## Packages

| Package | Responsibility |
|---|---|
| `packages/node-sdk` | Node contract (`WorkflowNodeDefinition`, `ExecutionContext`, items, credentials) |
| `packages/workflow-engine` | Definition schema, safe expression language, registry, validator, graph utils, execution engine. Pure — no DB/Redis. |
| `packages/nodes` | Built-in node library (50 nodes), credential types, DB drivers, `createRegistry()` |
| `packages/ai` | Provider abstraction (OpenAI / Anthropic / Gemini) and the workflow assistant |
| `packages/core` | Server services shared by web + worker: executions, quotas/billing, credential vault, trigger activation, audit |
| `packages/database` | Prisma client (engine-free: WASM query compiler + `pg` driver adapter) |
| `packages/queue` | BullMQ queues, job schedulers, Redis pub/sub channels, rate limiter, cancel flags |
| `packages/shared` | AES-256-GCM crypto, SSRF-safe HTTP client, redaction, JSON logger |

Packages export TypeScript source; Next.js transpiles them and the worker runs on `tsx`, so there is no separate build step for packages.

## Request → execution flow

1. A trigger arrives (Test button, webhook, form, schedule tick, poll result, retry).
2. `core.createExecution()` checks the monthly quota, writes a `QUEUED` row pinned to an **immutable** `WorkflowVersion` (or a draft snapshot for test runs), records usage and enqueues `run-<executionId>` (deterministic job id ⇒ no duplicates).
3. The worker loads the execution, runs the engine, persists every node (`ExecutionNode`), checkpoints engine state after each node, and publishes events (`omini:exec:<id>`, `omini:ws:<ws>`).
4. The browser follows along over SSE; the editor colours nodes live and then loads full input/output.
5. Waits persist `WAITING` + a delayed resume job; resumes continue from the checkpoint.

## Tenancy

Every tenant table carries `workspaceId`. Every API route is wrapped by `workspaceRoute()` which resolves the session, verifies membership **for the workspace in the URL**, enforces the minimum role, and only then runs. Queries always filter by that workspace id. Credentials are encrypted with AAD `workspaceId:credentialId`, so a ciphertext copied to another tenant cannot be decrypted.
