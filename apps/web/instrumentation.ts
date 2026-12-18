/**
 * OpenTelemetry for the web service. On Vercel, spans from route handlers, the queue
 * consumer (including the document pipeline's custom spans and @vercel/queue's own
 * spans), and outgoing fetches appear in Vercel Tracing when a sampling rule is enabled.
 * The eve agent services export their own traces to Agent Runs.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { registerOTel } = await import("@vercel/otel");
  registerOTel({ serviceName: "it-support-agent-web" });
}
