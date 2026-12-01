export type LogLevel = "debug" | "info" | "warn" | "error";

const LEAST_SENSITIVE_LEVEL: LogLevel = "info";

function shouldEmit(level: LogLevel): boolean {
  const environment = process.env.environment?.trim().toLowerCase();

  if (environment === "dev") {
    // Con `environment=dev` se muestran absolutamente todos los logs.
    return true;
  }

  // Con cualquier otro valor (p. ej. `environment=prod`) solo se muestran
  // los logs menos sensibles.
  return level === LEAST_SENSITIVE_LEVEL;
}

function emit(level: LogLevel, args: unknown[]): void {
  if (!shouldEmit(level)) {
    return;
  }

  if (level === "error") {
    console.error(...args);
    return;
  }

  console.log(...args);
}

export const logger = {
  debug: (...args: unknown[]) => emit("debug", args),
  info: (...args: unknown[]) => emit("info", args),
  warn: (...args: unknown[]) => emit("warn", args),
  error: (...args: unknown[]) => emit("error", args),
  log: (...args: unknown[]) => emit("info", args),
};

export function isLogsEnabled(): boolean {
  const environment = process.env.environment?.trim().toLowerCase();
  return environment === "dev";
}
