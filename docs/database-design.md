# Database design

Schema: `prisma/schema.prisma` · Migrations: `prisma/migrations/` · UUID primary keys everywhere except append-only logs (BigInt).

| Area | Models | Notes |
|---|---|---|
| Identity | `User`, `Session`, `VerificationToken` | Session and one-time tokens stored as HMAC-SHA256 hashes; soft delete on `User` |
| Tenancy | `Workspace`, `WorkspaceMember`, `Invitation` | Roles `OWNER/ADMIN/EDITOR/VIEWER`; unique `(workspaceId,userId)` |
| Workflows | `Workflow`, `WorkflowVersion`, `WorkflowFolder`, `WorkflowNodeMetadata` | `Workflow.draft` is the editable JSON; `WorkflowVersion.definition` is immutable; `activeVersionId` points at what production runs. Node metadata is a denormalised index (node search, credential usage). |
| Credentials | `Credential`, `Integration` | `encryptedData` = base64(iv ‖ tag ‖ ciphertext); `maskedPreview` holds only non-secret hints; `keyVersion` reserved for master-key rotation |
| Execution | `Execution`, `ExecutionNode`, `ExecutionLog` | `state` = engine checkpoint; `waitUntil` indexed with status for wait recovery; node rows unique per `(executionId,nodeId)` |
| Triggers | `Webhook`, `Schedule` | Webhook paths are random 24-char tokens, unique per `(workflow,node,isTest)` |
| AI | `AIConversation`, `AIMessage` | Assistant proposals stored on the message (`proposal`) |
| Billing | `Plan`, `Subscription`, `UsageRecord` | Usage is append-only (`EXECUTION`, `AI_TOKENS`), summed per calendar month |
| Audit | `AuditLog` | Login, membership, credential, publish/activate, billing events |

Indexes cover every hot path: `(workspaceId, createdAt desc)` on executions, `(workflowId, createdAt desc)`, `(status, waitUntil)`, `(workspaceId, kind, createdAt)` on usage, etc. All foreign keys cascade from `Workspace`, so deleting a tenant removes its data.

Workflow definitions are JSON **validated with Zod on every write** (`workflowDefinitionSchema` + registry validation). Everything else is relational — no generic key/value table.

## Migrations

- Railway / CI: `pnpm db:deploy` (`prisma migrate deploy`).
- Locked-down environments without access to Prisma's binary CDN: `pnpm db:migrate:sql` applies the same SQL files and records them in `_prisma_migrations` with identical checksums, so the two are interchangeable.
- New migration: edit the schema, then `pnpm db:migrate --name <change>` (or `pnpm db:diff` to print SQL with the WASM schema engine).
