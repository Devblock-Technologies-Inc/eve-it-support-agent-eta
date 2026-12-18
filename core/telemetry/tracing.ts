import { SpanStatusCode, trace, type Attributes } from "@opentelemetry/api";

const tracer = trace.getTracer("it-support-agent.document-pipeline");

/**
 * Runs `work` inside an OpenTelemetry span. With `registerOTel` from `@vercel/otel`
 * (apps/web/instrumentation.ts) these appear as custom spans in Vercel Tracing; without a
 * registered provider the OpenTelemetry API is a no-op, so this costs nothing in tests.
 *
 * Attributes carry identifiers and sizes only, never document content.
 */
export async function withSpan<T>(name: string, attributes: Attributes, work: () => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      const result = await work();
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.name : "error",
      });
      if (error instanceof Error && "code" in error && typeof error.code === "string") {
        span.setAttribute("error.type", error.code);
      }
      throw error;
    } finally {
      span.end();
    }
  });
}
