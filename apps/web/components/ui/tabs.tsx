"use client";
import * as T from "@radix-ui/react-tabs";
import { cn } from "@/lib/utils";

export const Tabs = T.Root;
export const TabsContent = T.Content;
export function TabsList({ className, children }: { className?: string; children: React.ReactNode }) {
  return <T.List className={cn("inline-flex items-center gap-1 rounded-lg bg-muted p-1", className)}>{children}</T.List>;
}
export function TabsTrigger({ value, children, className }: { value: string; children: React.ReactNode; className?: string }) {
  return (
    <T.Trigger value={value} className={cn("rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm", className)}>
      {children}
    </T.Trigger>
  );
}
