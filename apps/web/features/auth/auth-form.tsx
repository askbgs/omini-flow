"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { api, errorMessages } from "@/lib/client/api";

export interface AuthField {
  name: string;
  label: string;
  type?: string;
  autoComplete?: string;
  hint?: string;
}

/** Small form helper for auth pages: posts JSON and shows API errors. */
export function AuthForm({ fields, endpoint, submitLabel, extra, onSuccess, defaults }: {
  fields: AuthField[];
  endpoint: string;
  submitLabel: string;
  extra?: Record<string, unknown>;
  defaults?: Record<string, string>;
  onSuccess: (data: any) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(defaults ?? {});
  const [error, setError] = useState<string[] | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setLoading(true);
        setError(null);
        setFieldErrors({});
        try {
          onSuccess(await api(endpoint, { body: { ...values, ...extra } }));
        } catch (err: any) {
          const fe = err?.details?.fieldErrors;
          if (fe) setFieldErrors(Object.fromEntries(Object.entries(fe).map(([k, v]) => [k, (v as string[])[0]])));
          setError(fe ? [err.message] : errorMessages(err));
        } finally {
          setLoading(false);
        }
      }}
    >
      {fields.map((f) => (
        <Field key={f.name} label={f.label} htmlFor={f.name} error={fieldErrors[f.name]} hint={f.hint}>
          <Input id={f.name} name={f.name} type={f.type ?? "text"} autoComplete={f.autoComplete} required value={values[f.name] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} />
        </Field>
      ))}
      {error && <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error.map((m) => <div key={m}>{m}</div>)}</div>}
      <Button type="submit" variant="navy" className="w-full" loading={loading}>{submitLabel}</Button>
    </form>
  );
}
