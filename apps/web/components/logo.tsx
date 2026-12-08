import { cn } from "@/lib/utils";

export function Logo({ className, light }: { className?: string; light?: boolean }) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden>
        <defs>
          <linearGradient id="og" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#60a5fa" />
            <stop offset="1" stopColor="#6366f1" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="8" fill="#0b1430" />
        <circle cx="9" cy="16" r="3.2" fill="url(#og)" />
        <circle cx="23" cy="9" r="3.2" fill="url(#og)" />
        <circle cx="23" cy="23" r="3.2" fill="url(#og)" />
        <path d="M12 15 20 10M12 17l8 5" stroke="#93c5fd" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <span className={cn("text-[15px] font-semibold tracking-tight", light ? "text-white" : "")}>
        OminiFlow <span className="bg-gradient-to-r from-blue-400 to-indigo-400 bg-clip-text text-transparent">AI</span>
      </span>
    </div>
  );
}
