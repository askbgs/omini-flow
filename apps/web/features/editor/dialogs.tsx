"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { History, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Switch, Textarea } from "@/components/ui/input";
import { api, errorMessages } from "@/lib/client/api";
import { timeAgo } from "@/lib/utils";
import { useEditor } from "./store";

export function VersionsDialog({ open, onOpenChange, path, workflowId, onRestored }: { open: boolean; onOpenChange: (o: boolean) => void; path: (p: string) => string; workflowId: string; onRestored: (draft: any) => void }) {
  const q = useQuery({ queryKey: ["versions", workflowId], queryFn: () => api(path(`/workflows/${workflowId}/versions`)), enabled: open });
  const [compare, setCompare] = useState<{ id: string; data: any } | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Version history" description="Each publish creates an immutable version. Executions always run a published version; drafts never affect production." wide>
        {!q.data?.versions.length ? <p className="text-sm text-muted-foreground">No published versions yet.</p> : (
          <div className="divide-y rounded-lg border">
            {q.data.versions.map((v: any) => (
              <div key={v.id} className="p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <History className="h-4 w-4 text-muted-foreground" /><span className="font-medium">Version {v.version}</span>
                  {v.id === q.data.activeVersionId && <Badge tone="success">Active</Badge>}
                  <span className="text-xs text-muted-foreground">{timeAgo(v.createdAt)} · {v._count.executions} executions</span>
                  {v.notes && <span className="text-xs italic text-muted-foreground">“{v.notes}”</span>}
                  <div className="ml-auto flex gap-1">
                    <Button size="sm" variant="ghost" onClick={async () => setCompare({ id: v.id, data: await api(path(`/workflows/${workflowId}/versions/${v.id}`)) })}>Compare with draft</Button>
                    <Button size="sm" variant="outline" onClick={async () => {
                      if (!confirm(`Replace the current draft with version ${v.version}? Unsaved changes will be lost.`)) return;
                      try { const r = await api(path(`/workflows/${workflowId}/versions/${v.id}/restore`), { method: "POST" }); onRestored(r.workflow.draft); toast.success(`Version ${v.version} restored to draft`); onOpenChange(false); }
                      catch (e) { toast.error(errorMessages(e).join(" ")); }
                    }}><RotateCcw /> Restore</Button>
                  </div>
                </div>
                {compare?.id === v.id && (
                  <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg bg-muted p-3 text-xs sm:grid-cols-4">
                    <div><div className="font-medium text-emerald-600">Added in draft</div>{compare!.data.comparison.added.join(", ") || "—"}</div>
                    <div><div className="font-medium text-red-600">Removed in draft</div>{compare!.data.comparison.removed.join(", ") || "—"}</div>
                    <div><div className="font-medium text-amber-600">Changed</div>{compare!.data.comparison.changed.join(", ") || "—"}</div>
                    <div><div className="font-medium">Connections</div>+{compare!.data.comparison.connectionsAdded} / −{compare!.data.comparison.connectionsRemoved}</div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function WorkflowSettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const settings = useEditor((s) => s.settings) as any;
  const setSettings = useEditor((s) => s.setSettings);
  const [vars, setVars] = useState(() => Object.entries(settings.variables ?? {}).map(([k, v]) => `${k}=${v}`).join("\n"));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Workflow settings">
        <div className="space-y-4">
          <Field label="Execution timeout (seconds)" hint="Whole run limit. Default 900 s.">
            <Input type="number" min={1} value={settings.executionTimeoutMs ? settings.executionTimeoutMs / 1000 : ""} onChange={(e) => setSettings({ ...settings, executionTimeoutMs: e.target.value ? Number(e.target.value) * 1000 : undefined })} />
          </Field>
          <div className="flex items-center justify-between"><span className="text-xs font-medium">Run independent branches in parallel</span><Switch checked={settings.parallelBranches !== false} onCheckedChange={(v) => setSettings({ ...settings, parallelBranches: v })} /></div>
          <Field label="Timezone override"><NativeSelect value={settings.timezone ?? ""} onChange={(e) => setSettings({ ...settings, timezone: e.target.value || undefined })}><option value="">Workspace default</option>{((Intl as any).supportedValuesOf?.("timeZone") ?? ["Asia/Colombo"]).map((t: string) => <option key={t}>{t}</option>)}</NativeSelect></Field>
          <Field label="Workflow variables ($vars)" hint="One KEY=value per line. Not encrypted — use credentials for secrets.">
            <Textarea className="font-mono text-xs" value={vars} onChange={(e) => setVars(e.target.value)} onBlur={() => setSettings({ ...settings, variables: Object.fromEntries(vars.split("\n").map((l) => l.trim()).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()])) })} />
          </Field>
          <div className="flex justify-end"><Button onClick={() => onOpenChange(false)}>Done</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ImportJsonDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const replace = useEditor((s) => s.replaceDefinition);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Import workflow JSON" description="Replaces the canvas with the pasted workflow. Undo with Ctrl+Z." wide>
        <Textarea className="h-64 font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} placeholder='{"nodes": [...], "edges": [...]}' />
        {err && <p className="mt-2 text-xs text-destructive">{err}</p>}
        <div className="mt-3 flex justify-end"><Button onClick={() => {
          try {
            const raw = JSON.parse(text);
            const def = raw.definition ?? raw;
            if (!Array.isArray(def.nodes) || !Array.isArray(def.edges)) throw new Error("Expected an object with nodes and edges arrays");
            replace(def); onOpenChange(false); toast.success("Imported — save to keep it");
          } catch (e) { setErr((e as Error).message); }
        }}>Import</Button></div>
      </DialogContent>
    </Dialog>
  );
}
