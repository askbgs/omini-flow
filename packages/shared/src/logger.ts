type Level = "debug" | "info" | "warn" | "error";

/** Minimal structured JSON logger (one line per event — works well with Railway log search). */
export function createLogger(service: string) {
  const emit = (level: Level, msg: string, data?: Record<string, unknown>) => {
    if (level === "debug" && process.env.LOG_LEVEL !== "debug") return;
    const line = JSON.stringify({ t: new Date().toISOString(), level, service, msg, ...data });
    (level === "error" ? console.error : console.log)(line);
  };
  return {
    debug: (m: string, d?: Record<string, unknown>) => emit("debug", m, d),
    info: (m: string, d?: Record<string, unknown>) => emit("info", m, d),
    warn: (m: string, d?: Record<string, unknown>) => emit("warn", m, d),
    error: (m: string, d?: Record<string, unknown>) => emit("error", m, d),
  };
}
export type Logger = ReturnType<typeof createLogger>;
