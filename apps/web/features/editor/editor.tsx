"use client";
import "@xyflow/react/dist/style.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Background, BackgroundVariant, Controls, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import {
  AlertTriangle, ArrowLeft, Download, FileJson, Group, History, LayoutGrid, Loader2, MoreHorizontal, PanelLeft, Play, Redo2, Rocket, Save, Search, Settings2, Sparkles, StickyNote, Square, Undo2, Ungroup,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { Input, Switch } from "@/components/ui/input";
import { Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import { StatusBadge } from "@/components/status";
import { api, errorMessages } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";
import { cn } from "@/lib/utils";
import { AiPanel } from "./ai-panel";
import { CanvasNode, CommentCard } from "./canvas-node";
import { ConfigPanel, type WebhookInfo } from "./config-panel";
import { ImportJsonDialog, VersionsDialog, WorkflowSettingsDialog } from "./dialogs";
import { NodeLibrary } from "./node-library";
import { useEditor } from "./store";
import { useRun } from "./use-run";
import type { CatalogNode, FlowNode, Issue, WorkflowDefinition } from "./types";

const nodeTypes = { omni: CanvasNode, comment: CommentCard };

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  return t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

function EditorInner({ workflowId }: { workflowId: string }) {
  const { path, ws, can } = useWorkspace();
  const qc = useQueryClient();
  const rf = useReactFlow();
  const st = useEditor();
  const { nodes, edges, onNodesChange, onEdgesChange, onConnect, readOnly } = st;
  const [panel, setPanel] = useState<"config" | "ai" | null>(null);
  const [showLibrary, setShowLibrary] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [listening, setListening] = useState(false);
  const [dialog, setDialog] = useState<"versions" | "settings" | "import" | null>(null);
  const [search, setSearch] = useState("");
  const [meta, setMeta] = useState<{ status: string; activeVersion: { version: number } | null; webhooks: WebhookInfo[] } | null>(null);
  const loaded = useRef(false);
  const { track } = useRun(path);

  const catalogQ = useQuery({ queryKey: ["nodes", ws.id], queryFn: () => api(path("/nodes")), staleTime: Infinity });
  const wfQ = useQuery({ queryKey: ["workflow", workflowId], queryFn: () => api(path(`/workflows/${workflowId}`)), refetchOnMount: "always" });

  useEffect(() => {
    if (!wfQ.data || !catalogQ.data || loaded.current) return;
    loaded.current = true;
    const w = wfQ.data.workflow;
    useEditor.getState().load(w.id, w.name, w.draft as WorkflowDefinition, catalogQ.data.nodes as CatalogNode[], !can("EDITOR"));
    useEditor.getState().setIssues(wfQ.data.issues);
    setMeta({ status: w.status, activeVersion: w.activeVersion, webhooks: wfQ.data.webhooks });
    setTimeout(() => rf.fitView({ padding: 0.3, maxZoom: 1.1 }), 50);
  }, [wfQ.data, catalogQ.data, can, rf]);

  const refreshMeta = useCallback(async () => {
    const r = await api(path(`/workflows/${workflowId}`));
    setMeta({ status: r.workflow.status, activeVersion: r.workflow.activeVersion, webhooks: r.webhooks });
    return r;
  }, [path, workflowId]);

  // Warn before leaving with unsaved changes
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (useEditor.getState().dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  const save = useCallback(async (silent = false) => {
    const s = useEditor.getState();
    if (s.readOnly) return true;
    setSaving(true);
    try {
      const r = await api(path(`/workflows/${workflowId}`), { method: "PATCH", body: { name: s.name, definition: s.definition() } });
      s.setIssues(r.issues as Issue[]);
      s.markSaved();
      qc.invalidateQueries({ queryKey: ["workflows", ws.id] });
      if (!silent) toast.success("Saved");
      return true;
    } catch (e) {
      toast.error(errorMessages(e).join("\n"));
      return false;
    } finally {
      setSaving(false);
    }
  }, [path, workflowId, qc, ws.id]);

  const runTest = useCallback(async (untilNodeId?: string) => {
    if (!(await save(true))) return;
    setTesting(true);
    try {
      const r = await api(path(`/workflows/${workflowId}/test`), { body: { untilNodeId } });
      track(r.executionId);
    } catch (e) {
      toast.error(errorMessages(e).join("\n"));
    } finally {
      setTesting(false);
    }
  }, [save, path, workflowId, track]);

  const listen = useCallback(async () => {
    if (!(await save(true))) return;
    try {
      const r = await api(path(`/workflows/${workflowId}/test-webhook`), { method: "POST" });
      setListening(true);
      await refreshMeta();
      toast.info(`Listening for 2 minutes — send a request to ${r.webhooks[0]?.url ?? "the test URL"}`);
      const deadline = Date.now() + 120_000;
      while (Date.now() < deadline) {
        const p = await api(path(`/workflows/${workflowId}/test-webhook`));
        if (p.executionId) { track(p.executionId); toast.success("Test event received"); break; }
        if (!p.listening) break;
      }
    } catch (e) {
      toast.error(errorMessages(e).join("\n"));
    } finally {
      setListening(false);
    }
  }, [save, path, workflowId, refreshMeta, track]);

  const publish = async () => {
    if (!(await save(true))) return;
    try {
      const r = await api(path(`/workflows/${workflowId}/publish`), { body: {} });
      toast.success(`Published version ${r.version.version}${meta?.status === "ACTIVE" ? " — now live" : ""}`);
      await refreshMeta();
    } catch (e) {
      toast.error(errorMessages(e).join("\n"), { duration: 8000 });
    }
  };

  const toggleActive = async (active: boolean) => {
    try {
      if (active && (!meta?.activeVersion || useEditor.getState().dirty)) await publish();
      await api(path(`/workflows/${workflowId}/activate`), { body: { active } });
      toast.success(active ? "Workflow is active" : "Workflow deactivated");
      await refreshMeta();
    } catch (e) {
      toast.error(errorMessages(e).join("\n"));
    }
  };

  const addAtCenter = useCallback((type: string) => {
    const s = useEditor.getState();
    const sel = s.selectedId && s.nodes.find((n) => n.id === s.selectedId && n.type === "omni") ? s.selectedId : null;
    const pos = sel ? undefined : rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2.5 });
    const id = s.addNode(type, pos, sel);
    if (id) {
      setPanel("config");
      const n = useEditor.getState().nodes.find((x) => x.id === id);
      if (n) setTimeout(() => rf.setCenter(n.position.x + 115, n.position.y + 40, { zoom: Math.max(0.6, Math.min(1, rf.getZoom())), duration: 250 }), 30);
    }
  }, [rf]);

  // Keyboard shortcuts
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const s = useEditor.getState();
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); save(); return; }
      if (isTyping(e)) return;
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); s.undo(); }
      else if (mod && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) { e.preventDefault(); s.redo(); }
      else if (mod && e.key.toLowerCase() === "c") s.copySelected();
      else if (mod && e.key.toLowerCase() === "v") s.paste();
      else if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); s.duplicateSelected(); }
      else if (mod && e.key.toLowerCase() === "a") { e.preventDefault(); s.selectAll(); }
      else if (mod && e.key === "Enter") { e.preventDefault(); runTest(); }
      else if (e.key === "Delete" || e.key === "Backspace") { s.deleteSelected(); setPanel((p) => (p === "config" ? null : p)); }
      else if (e.key === "Escape") { s.select(null); setPanel((p) => (p === "config" ? null : p)); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [save, runTest]);

  const doSearch = () => {
    const q = search.toLowerCase();
    const hits = nodes.filter((n) => n.type === "omni" && `${(n as FlowNode).data.name} ${(n as FlowNode).data.type}`.toLowerCase().includes(q));
    if (!hits.length) return toast.info("No matching nodes");
    useEditor.setState((s) => ({ nodes: s.nodes.map((n) => ({ ...n, selected: hits.some((h) => h.id === n.id) })) }));
    rf.fitView({ nodes: hits.map((h) => ({ id: h.id })), padding: 0.5, maxZoom: 1.2, duration: 300 });
  };

  const errors = st.issues.filter((i) => i.severity === "error");
  const warnings = st.issues.filter((i) => i.severity === "warning");
  const minimapColor = useMemo(() => (n: any) => (n.type === "comment" ? "#fde68a" : st.catalog.get(n.data?.type)?.color ?? "#94a3b8"), [st.catalog]);

  if (wfQ.error) return <div className="p-10 text-sm text-destructive">{(wfQ.error as Error).message}</div>;
  if (!loaded.current && (!wfQ.data || !catalogQ.data)) return <div className="flex h-screen items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;

  return (
    <div className="flex h-screen flex-col">
      {/* Toolbar */}
      <header className="flex flex-wrap items-center gap-2 border-b bg-card px-3 py-2">
        <Link href="/workflows" className="rounded-md p-1.5 hover:bg-accent" aria-label="Back"><ArrowLeft className="h-4 w-4" /></Link>
        <button className="hidden rounded-md p-1.5 hover:bg-accent lg:block" onClick={() => setShowLibrary((v) => !v)} aria-label="Toggle node library"><PanelLeft className="h-4 w-4" /></button>
        <Input className="h-8 w-56 border-transparent font-semibold shadow-none hover:border-input" value={st.name} disabled={readOnly} onChange={(e) => st.setName(e.target.value)} />
        {meta && <StatusBadge status={meta.status} />}
        {meta?.activeVersion && <span className="text-[11px] text-muted-foreground">v{meta.activeVersion.version} live</span>}
        <span className="text-[11px] text-muted-foreground">{saving ? "Saving…" : st.dirty ? "Unsaved changes" : "Saved"}</span>
        <div className="mx-1 h-5 w-px bg-border" />
        <Button size="icon-sm" variant="ghost" disabled={!st.past.length || readOnly} onClick={st.undo} title="Undo (Ctrl+Z)"><Undo2 /></Button>
        <Button size="icon-sm" variant="ghost" disabled={!st.future.length || readOnly} onClick={st.redo} title="Redo (Ctrl+Shift+Z)"><Redo2 /></Button>
        <div className="relative hidden md:block">
          <Search className="absolute left-2 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <Input className="h-8 w-40 pl-7 text-xs" placeholder="Find node…" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && doSearch()} />
        </div>
        {(errors.length > 0 || warnings.length > 0) && (
          <Dropdown>
            <DropdownTrigger className={cn("flex items-center gap-1 rounded-md px-2 py-1 text-xs", errors.length ? "bg-destructive/10 text-destructive" : "bg-amber-500/10 text-amber-700")}>
              <AlertTriangle className="h-3.5 w-3.5" /> {errors.length} error{errors.length === 1 ? "" : "s"} · {warnings.length} warning{warnings.length === 1 ? "" : "s"}
            </DropdownTrigger>
            <DropdownContent align="start" className="max-h-80 w-96 overflow-y-auto">
              {st.issues.map((i, k) => <DropdownItem key={k} onSelect={() => { if (i.nodeId) { st.select(i.nodeId); setPanel("config"); rf.fitView({ nodes: [{ id: i.nodeId }], maxZoom: 1.2, duration: 300 }); } }}><span className={i.severity === "error" ? "text-destructive" : "text-amber-700"}>{i.message}</span></DropdownItem>)}
            </DropdownContent>
          </Dropdown>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {st.run.status && (
            <Link href={st.run.executionId ? `/executions/${st.run.executionId}` : "#"} className="flex items-center gap-1.5"><StatusBadge status={st.run.status} /></Link>
          )}
          <Button size="sm" variant={panel === "ai" ? "secondary" : "outline"} onClick={() => setPanel((p) => (p === "ai" ? null : "ai"))}><Sparkles className="text-violet-500" /> AI</Button>
          {!readOnly && <Button size="sm" variant="outline" loading={saving} onClick={() => save()}><Save /> Save</Button>}
          {!readOnly && <Button size="sm" variant="success" loading={testing || st.run.status === "RUNNING" || st.run.status === "QUEUED"} onClick={() => runTest()}><Play /> Test workflow</Button>}
          {!readOnly && <Button size="sm" variant="navy" onClick={publish}><Rocket /> Publish</Button>}
          {!readOnly && meta && <div className="flex items-center gap-1.5 rounded-lg border px-2 py-1"><span className="text-xs">Active</span><Switch checked={meta.status === "ACTIVE"} onCheckedChange={toggleActive} /></div>}
          <Dropdown>
            <DropdownTrigger className="rounded-md p-1.5 hover:bg-accent" aria-label="More"><MoreHorizontal className="h-4 w-4" /></DropdownTrigger>
            <DropdownContent>
              <DropdownItem onSelect={() => setDialog("settings")}><Settings2 /> Workflow settings</DropdownItem>
              <DropdownItem onSelect={() => setDialog("versions")}><History /> Version history</DropdownItem>
              <DropdownSeparator />
              {!readOnly && <DropdownItem onSelect={st.layout}><LayoutGrid /> Auto-layout</DropdownItem>}
              {!readOnly && <DropdownItem onSelect={() => st.addComment(rf.screenToFlowPosition({ x: window.innerWidth / 2, y: 160 }))}><StickyNote /> Add comment</DropdownItem>}
              {!readOnly && <DropdownItem onSelect={() => { const l = prompt("Group label"); if (l) st.groupSelected(l); }}><Group /> Group selected nodes</DropdownItem>}
              {!readOnly && <DropdownItem onSelect={st.ungroupSelected}><Ungroup /> Ungroup selected</DropdownItem>}
              <DropdownSeparator />
              <DropdownItem onSelect={() => (window.location.href = path(`/workflows/${workflowId}/export`))}><Download /> Export JSON</DropdownItem>
              {!readOnly && <DropdownItem onSelect={() => setDialog("import")}><FileJson /> Import JSON into canvas</DropdownItem>}
              {st.run.status === "RUNNING" && st.run.executionId && <DropdownItem danger onSelect={() => api(path(`/executions/${st.run.executionId}/cancel`), { method: "POST" }).then(() => toast.success("Cancelling…"))}><Square /> Stop execution</DropdownItem>}
            </DropdownContent>
          </Dropdown>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {showLibrary && !readOnly && <aside className="hidden w-72 shrink-0 border-r bg-card lg:block"><NodeLibrary onAdd={addAtCenter} /></aside>}
        <div className="relative min-w-0 flex-1" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }}
          onDrop={(e) => {
            const type = e.dataTransfer.getData("application/ominiflow-node");
            if (!type) return;
            e.preventDefault();
            const id = useEditor.getState().addNode(type, rf.screenToFlowPosition({ x: e.clientX - 115, y: e.clientY - 30 }), null);
            if (id) setPanel("config");
          }}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, n) => { if (n.type === "omni") { st.select(n.id); setPanel("config"); } }}
            onPaneClick={() => { st.select(null); setPanel((p) => (p === "config" ? null : p)); }}
            deleteKeyCode={null}
            selectionKeyCode="Shift"
            multiSelectionKeyCode={["Meta", "Control", "Shift"]}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            defaultEdgeOptions={{ type: "smoothstep", animated: false, style: { stroke: "#94a3b8" } }}
            connectionLineStyle={{ stroke: "#2563eb", strokeWidth: 2 }}
            proOptions={{ hideAttribution: true }}
            snapToGrid
            snapGrid={[10, 10]}
            minZoom={0.15}
            maxZoom={2}
            className="canvas-bg"
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="hsl(var(--border))" />
            <Controls showInteractive={false} position="bottom-left" />
            <MiniMap pannable zoomable nodeColor={minimapColor} position="bottom-right" className="!bg-card" />
          </ReactFlow>
          {nodes.length === 0 && !readOnly && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="pointer-events-auto max-w-sm rounded-2xl border bg-card/95 p-6 text-center shadow-soft">
                <h3 className="font-semibold">Start building</h3>
                <p className="mt-1 text-sm text-muted-foreground">Drag a trigger from the library, or describe your automation to the AI assistant.</p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => addAtCenter("trigger.manual")}>Add manual trigger</Button>
                  <Button size="sm" onClick={() => setPanel("ai")}><Sparkles /> Ask AI</Button>
                </div>
              </div>
            </div>
          )}
          {st.run.status && (
            <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full border bg-card px-4 py-1.5 text-xs shadow-soft">
              <StatusBadge status={st.run.status} />
              <span className="text-muted-foreground">{Object.values(st.run.nodes).filter((n) => n.status === "success").length} nodes succeeded</span>
              {st.run.error && <span className="max-w-xs truncate text-destructive">{st.run.error}</span>}
              {st.run.executionId && <Link className="text-primary" href={`/executions/${st.run.executionId}`}>Details →</Link>}
            </div>
          )}
        </div>
        {panel && (
          <aside className="w-full max-w-[420px] shrink-0 border-l bg-card max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:shadow-2xl">
            {panel === "ai" ? <AiPanel onClose={() => setPanel(null)} /> : (
              <ConfigPanel webhooks={meta?.webhooks ?? []} listening={listening} onListen={listen} onTestStep={(id) => runTest(id)} onClose={() => { setPanel(null); st.select(null); }} />
            )}
          </aside>
        )}
      </div>
      <VersionsDialog open={dialog === "versions"} onOpenChange={(o) => !o && setDialog(null)} path={path} workflowId={workflowId} onRestored={(draft) => { st.replaceDefinition(draft); st.markSaved(); refreshMeta(); }} />
      {dialog === "settings" && <WorkflowSettingsDialog open onOpenChange={(o) => !o && setDialog(null)} />}
      <ImportJsonDialog open={dialog === "import"} onOpenChange={(o) => !o && setDialog(null)} />
      {readOnly && <div className="absolute left-1/2 top-14 -translate-x-1/2"><Badge tone="warning">View only — you have viewer access</Badge></div>}
    </div>
  );
}

export function WorkflowEditor({ workflowId }: { workflowId: string }) {
  return (
    <ReactFlowProvider>
      <EditorInner workflowId={workflowId} />
    </ReactFlowProvider>
  );
}
