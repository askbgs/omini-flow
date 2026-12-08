import { CheckCircle2, CircleDashed, Clock, Loader2, PauseCircle, XCircle, Ban } from "lucide-react";
import { Badge } from "@/components/ui/card";

const MAP: Record<string, { tone: "success" | "danger" | "warning" | "info" | "muted" | "purple"; icon: React.ElementType; label: string }> = {
  SUCCESS: { tone: "success", icon: CheckCircle2, label: "Success" },
  FAILED: { tone: "danger", icon: XCircle, label: "Failed" },
  RUNNING: { tone: "info", icon: Loader2, label: "Running" },
  QUEUED: { tone: "muted", icon: Clock, label: "Queued" },
  WAITING: { tone: "warning", icon: PauseCircle, label: "Waiting" },
  CANCELLED: { tone: "muted", icon: Ban, label: "Cancelled" },
  SKIPPED: { tone: "muted", icon: CircleDashed, label: "Skipped" },
  PENDING: { tone: "muted", icon: Clock, label: "Pending" },
  ACTIVE: { tone: "success", icon: CheckCircle2, label: "Active" },
  INACTIVE: { tone: "muted", icon: PauseCircle, label: "Inactive" },
  DRAFT: { tone: "purple", icon: CircleDashed, label: "Draft" },
};

export function StatusBadge({ status }: { status: string }) {
  const m = MAP[status] ?? { tone: "muted" as const, icon: CircleDashed, label: status };
  const Icon = m.icon;
  return (
    <Badge tone={m.tone}>
      <Icon className={`h-3 w-3 ${status === "RUNNING" ? "animate-spin" : ""}`} />
      {m.label}
    </Badge>
  );
}
