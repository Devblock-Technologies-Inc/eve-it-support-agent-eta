type Level = "debug" | "info" | "warn" | "error";

type Fields = Readonly<Record<string, string | number | boolean | null | undefined>>;

/**
 * Structured, single-line JSON logs for Vercel's runtime log search.
 * Callers pass identifiers and metrics only — never document text, prompts, or secrets.
 */
export function log(level: Level, event: string, fields: Fields = {}): void {
  if (level === "debug" && process.env.LOG_LEVEL !== "debug") return;
  const line = JSON.stringify({ level, event, ...fields, at: new Date().toISOString() });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
