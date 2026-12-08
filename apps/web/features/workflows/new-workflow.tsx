"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";

export function NewWorkflowButton({ label = "New workflow", variant = "navy" as const, folderId }: { label?: string; variant?: "navy" | "outline" | "default"; folderId?: string | null }) {
  const { path, can } = useWorkspace();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  if (!can("EDITOR")) return null;
  return (
    <Button variant={variant} loading={loading} onClick={async () => {
      setLoading(true);
      try {
        const { workflow } = await api(path("/workflows"), { body: { name: "Untitled workflow", folderId: folderId ?? null } });
        router.push(`/workflows/${workflow.id}`);
      } catch (e: any) { toast.error(e.message); setLoading(false); }
    }}>
      <Plus /> {label}
    </Button>
  );
}
