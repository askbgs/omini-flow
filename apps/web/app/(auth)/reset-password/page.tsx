"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { toast } from "sonner";
import { AuthForm } from "@/features/auth/auth-form";

function Reset() {
  const token = useSearchParams().get("token") ?? "";
  const router = useRouter();
  if (!token) return <p className="text-sm">Missing reset token. <Link className="text-primary" href="/forgot-password">Request a new link</Link>.</p>;
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Choose a new password</h1>
      <AuthForm endpoint="/api/auth/reset-password" submitLabel="Update password" extra={{ token }}
        fields={[{ name: "password", label: "New password", type: "password", autoComplete: "new-password", hint: "At least 10 characters with letters and numbers" }]}
        onSuccess={() => { toast.success("Password updated — please sign in"); router.push("/login"); }} />
    </>
  );
}
export default function Page() { return <Suspense><Reset /></Suspense>; }
