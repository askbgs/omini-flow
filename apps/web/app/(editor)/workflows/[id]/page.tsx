"use client";
import { useParams } from "next/navigation";
import { WorkflowEditor } from "@/features/editor/editor";

export default function EditorPage() {
  const { id } = useParams<{ id: string }>();
  return <WorkflowEditor workflowId={id} />;
}
