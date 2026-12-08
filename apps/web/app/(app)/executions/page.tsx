"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, PageHeader, Skeleton } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/input";
import { StatusBadge } from "@/components/status";
import { api } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";
import { formatDuration, timeAgo } from "@/lib/utils";

export default function Executions() {
  const { path, ws } = useWorkspace();
  const qc = useQueryClient();
  const [status, setStatus] = useState("");
  const [workflowId, setWorkflowId] = useState("");
  const [trigger, setTrigger] = useState("");
  const workflows = useQuery({ queryKey: ["workflows", ws.id, "all"], queryFn: () => api(path("/workflows?sort=name")) });
  const key = ["executions", ws.id, status, workflowId, trigger];
  const q = useInfiniteQuery({
    queryKey: key,
    initialPageParam: "",
    queryFn: ({ pageParam }) => api(path(`/executions?${new URLSearchParams({ ...(status && { status }), ...(workflowId && { workflowId }), ...(trigger && { trigger }), ...(pageParam && { cursor: pageParam }) })}`)),
    getNextPageParam: (last: any) => last.nextCursor ?? undefined,
  });
  useEffect(() => {
    const es = new EventSource(path("/stream"));
    es.onmessage = (m) => { const e = JSON.parse(m.data); if (e.type?.startsWith("execution.")) qc.invalidateQueries({ queryKey: ["executions", ws.id] }); };
    return () => es.close();
  }, [path, qc, ws.id]);
  const rows = q.data?.pages.flatMap((p: any) => p.executions) ?? [];
  return (
    <>
      <PageHeader title="Execution history" description="Every run, its trigger, duration and outcome. Live-updating." />
      <div className="mb-4 grid gap-2 sm:grid-cols-3">
        <NativeSelect value={workflowId} onChange={(e) => setWorkflowId(e.target.value)}><option value="">All workflows</option>{workflows.data?.workflows.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}</NativeSelect>
        <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{["SUCCESS", "FAILED", "RUNNING", "WAITING", "QUEUED", "CANCELLED"].map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}</NativeSelect>
        <NativeSelect value={trigger} onChange={(e) => setTrigger(e.target.value)}><option value="">All triggers</option>{["MANUAL", "WEBHOOK", "SCHEDULE", "FORM", "RETRY"].map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}</NativeSelect>
      </div>
      {q.isLoading ? <Skeleton className="h-64" /> : !rows.length ? <EmptyState icon={<Activity className="h-5 w-5" />} title="No executions match" /> : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr><th className="px-4 py-2.5 font-medium">Execution</th><th className="px-4 py-2.5 font-medium">Workflow</th><th className="px-4 py-2.5 font-medium">Trigger</th><th className="px-4 py-2.5 font-medium">Started</th><th className="px-4 py-2.5 font-medium">Duration</th><th className="px-4 py-2.5 font-medium">Nodes</th><th className="px-4 py-2.5 font-medium">Status</th></tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((e: any) => (
                <tr key={e.id} className="hover:bg-accent/30">
                  <td className="px-4 py-2.5"><Link href={`/executions/${e.id}`} className="font-mono text-xs text-primary">{e.id.slice(0, 8)}</Link></td>
                  <td className="max-w-[240px] px-4 py-2.5"><div className="truncate font-medium">{e.workflow.name}</div>{e.error && <div className="truncate text-xs text-destructive">{e.errorNode ? `${e.errorNode}: ` : ""}{e.error}</div>}</td>
                  <td className="px-4 py-2.5 text-xs capitalize text-muted-foreground">{e.triggerType.toLowerCase()}{e.isTest ? " · test" : ""}{e.version ? ` · v${e.version.version}` : ""}</td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground" title={e.startedAt ?? e.createdAt}>{timeAgo(e.startedAt ?? e.createdAt)}</td>
                  <td className="px-4 py-2.5 text-xs">{formatDuration(e.durationMs)}</td>
                  <td className="px-4 py-2.5 text-xs">{e.nodesExecuted}</td>
                  <td className="px-4 py-2.5"><StatusBadge status={e.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {q.hasNextPage && <div className="border-t p-3 text-center"><Button variant="ghost" size="sm" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more</Button></div>}
        </Card>
      )}
    </>
  );
}
