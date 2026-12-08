"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, Folder, FolderPlus, MoreHorizontal, Search, Trash2, Upload, Workflow } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, PageHeader, Skeleton } from "@/components/ui/card";
import { Input, NativeSelect, Switch } from "@/components/ui/input";
import { Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/status";
import { NewWorkflowButton } from "@/features/workflows/new-workflow";
import { api, errorMessages } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";
import { cn, timeAgo } from "@/lib/utils";

export default function WorkflowsPage() {
  const { path, ws, can } = useWorkspace();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("updated");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const params = new URLSearchParams({ sort, ...(q ? { q } : {}), ...(status ? { status } : {}), ...(folderId ? { folderId } : {}) });
  const list = useQuery({ queryKey: ["workflows", ws.id, params.toString()], queryFn: () => api(path(`/workflows?${params}`)) });
  const folders = useQuery({ queryKey: ["folders", ws.id], queryFn: () => api(path("/folders")) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["workflows", ws.id] }); qc.invalidateQueries({ queryKey: ["folders", ws.id] }); };

  const toggle = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => api(path(`/workflows/${id}/activate`), { body: { active } }),
    onSuccess: (_d, v) => { toast.success(v.active ? "Workflow activated" : "Workflow deactivated"); refresh(); },
    onError: (e) => toast.error(errorMessages(e).join("\n")),
  });
  const action = async (fn: () => Promise<unknown>, msg: string) => {
    try { await fn(); toast.success(msg); refresh(); } catch (e) { toast.error(errorMessages(e).join("\n")); }
  };
  const importFile = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      const r = await api(path("/workflows/import"), { body: { data } });
      const missing = r.report?.missingCredentials?.length;
      toast.success(`Imported "${r.workflow.name}"${missing ? ` — ${missing} credential(s) need to be connected` : ""}`);
      refresh();
    } catch (e) { toast.error(errorMessages(e).join("\n")); }
  };

  return (
    <>
      <PageHeader title="Workflows" description="Build, organize and run your automations."
        actions={<>
          {can("EDITOR") && <><input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
          <Button variant="outline" onClick={() => fileRef.current?.click()}><Upload /> Import</Button></>}
          <NewWorkflowButton folderId={folderId} />
        </>} />
      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        <div className="space-y-1">
          <button onClick={() => setFolderId(null)} className={cn("flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm", !folderId ? "bg-accent font-medium" : "hover:bg-accent/50")}><Workflow className="h-4 w-4" /> All workflows</button>
          {folders.data?.folders.map((f: any) => (
            <div key={f.id} className="group flex items-center">
              <button onClick={() => setFolderId(f.id)} className={cn("flex flex-1 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm", folderId === f.id ? "bg-accent font-medium" : "hover:bg-accent/50")}>
                <Folder className="h-4 w-4" /> <span className="flex-1 truncate">{f.name}</span><span className="text-xs text-muted-foreground">{f._count.workflows}</span>
              </button>
              {can("EDITOR") && <button className="hidden p-1 text-muted-foreground hover:text-destructive group-hover:block" title="Delete folder" onClick={() => action(() => api(path(`/folders/${f.id}`), { method: "DELETE" }), "Folder deleted")}><Trash2 className="h-3.5 w-3.5" /></button>}
            </div>
          ))}
          {can("EDITOR") && <button onClick={() => setNewFolder("")} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-accent/50"><FolderPlus className="h-4 w-4" /> New folder</button>}
        </div>
        <div>
          <div className="mb-4 flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input placeholder="Search workflows…" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <NativeSelect className="sm:w-40" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option><option value="DRAFT">Draft</option></NativeSelect>
            <NativeSelect className="sm:w-44" value={sort} onChange={(e) => setSort(e.target.value)}><option value="updated">Last updated</option><option value="name">Name</option><option value="created">Newest</option><option value="executions">Most executions</option></NativeSelect>
          </div>
          {list.isLoading ? <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
          : !list.data?.workflows.length ? <EmptyState icon={<Workflow className="h-5 w-5" />} title="No workflows here yet" description="Create one from scratch, import JSON or install a template." action={<NewWorkflowButton folderId={folderId} />} />
          : (
            <Card className="divide-y overflow-hidden">
              {list.data.workflows.map((w: any) => (
                <div key={w.id} className="flex items-center gap-4 px-4 py-3 hover:bg-accent/30">
                  <Link href={`/workflows/${w.id}`} className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><span className="truncate font-medium">{w.name}</span><StatusBadge status={w.status} />{w.publishedVersion && <span className="text-[11px] text-muted-foreground">v{w.publishedVersion}</span>}</div>
                    <div className="mt-0.5 flex gap-3 text-xs text-muted-foreground">
                      <span>Updated {timeAgo(w.updatedAt)}</span><span>{w.executionCount} executions</span>
                      {w.lastExecution && <span>Last run {timeAgo(w.lastExecution.createdAt)} · {w.lastExecution.status.toLowerCase()}</span>}
                    </div>
                  </Link>
                  {can("EDITOR") && <Switch checked={w.status === "ACTIVE"} disabled={toggle.isPending} onCheckedChange={(v) => toggle.mutate({ id: w.id, active: v })} />}
                  <Dropdown>
                    <DropdownTrigger className="rounded-md p-1.5 hover:bg-accent" aria-label="Workflow actions"><MoreHorizontal className="h-4 w-4" /></DropdownTrigger>
                    <DropdownContent>
                      <DropdownItem onSelect={() => (window.location.href = path(`/workflows/${w.id}/export`))}><Download /> Export JSON</DropdownItem>
                      {can("EDITOR") && <>
                        <DropdownItem onSelect={() => action(() => api(path(`/workflows/${w.id}/duplicate`), { body: {} }), "Workflow duplicated")}><Copy /> Duplicate</DropdownItem>
                        {folders.data?.folders.map((f: any) => <DropdownItem key={f.id} onSelect={() => action(() => api(path(`/workflows/${w.id}`), { method: "PATCH", body: { folderId: f.id } }), `Moved to ${f.name}`)}><Folder /> Move to {f.name}</DropdownItem>)}
                        {w.folderId && <DropdownItem onSelect={() => action(() => api(path(`/workflows/${w.id}`), { method: "PATCH", body: { folderId: null } }), "Removed from folder")}><Folder /> Remove from folder</DropdownItem>}
                        <DropdownSeparator />
                        <DropdownItem danger onSelect={() => confirm(`Delete "${w.name}"?`) && action(() => api(path(`/workflows/${w.id}`), { method: "DELETE" }), "Workflow deleted")}><Trash2 /> Delete</DropdownItem>
                      </>}
                    </DropdownContent>
                  </Dropdown>
                </div>
              ))}
            </Card>
          )}
        </div>
      </div>
      <Dialog open={newFolder !== null} onOpenChange={(o) => !o && setNewFolder(null)}>
        <DialogContent title="New folder">
          <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); await action(() => api(path("/folders"), { body: { name: newFolder } }), "Folder created"); setNewFolder(null); }}>
            <Input autoFocus required value={newFolder ?? ""} onChange={(e) => setNewFolder(e.target.value)} placeholder="Folder name" />
            <Button type="submit">Create</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
