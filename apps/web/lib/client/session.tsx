"use client";
import { createContext, useContext } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

export interface Me {
  user: { id: string; email: string; name: string; emailVerifiedAt: string | null };
  workspaces: { id: string; name: string; slug: string; timezone: string; role: "OWNER" | "ADMIN" | "EDITOR" | "VIEWER" }[];
  currentWorkspace: Me["workspaces"][number] | null;
  plan: { id: string; name: string; status: string; periodEnd: string | null; features: string[] } | null;
}

const Ctx = createContext<Me | null>(null);

export function SessionProvider({ initial, children }: { initial: Me; children: React.ReactNode }) {
  const { data } = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/me"), initialData: initial, staleTime: 30_000 });
  return <Ctx.Provider value={data}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

/** Current workspace id + helper to build workspace-scoped API paths. */
export function useWorkspace() {
  const me = useSession();
  const ws = me.currentWorkspace!;
  const rank = { VIEWER: 0, EDITOR: 1, ADMIN: 2, OWNER: 3 } as const;
  return {
    ws,
    path: (p: string) => `/api/w/${ws.id}${p}`,
    can: (role: keyof typeof rank) => rank[ws.role] >= rank[role],
    plan: me.plan,
  };
}

export function useRefreshSession() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}
