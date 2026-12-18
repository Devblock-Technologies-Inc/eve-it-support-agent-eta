import { defineEval } from "eve/evals";
import { includes, satisfies } from "eve/evals/expect";
import { buildSummarizationMessage } from "../../../core/summarizer/prompt";
import { DocumentSummarySchema, type DocumentSummary } from "../../../core/summarizer/schema";

const POSTMORTEM = `[Page 1]
Incident Postmortem: ERP Database Slowdown
Date: 2026-11-04. Severity: P2. Duration: 47 minutes.
Summary: Between 14:05 and 14:52 UTC, ERP users experienced timeouts.
The SQL Server instance SQLPROD01 reached 87 percent CPU.

[Page 2]
Root cause: a missing index on the invoices table caused a blocking chain.
Resolution: the index was added and the blocking session was terminated.
Action items: add index monitoring and review query plans weekly.`;

export default defineEval({
  description: "Returns a schema-valid, single-paragraph summary that keeps the document's key facts and adds none.",
  tags: ["documents", "structured-output"],
  async test(t) {
    const turn = await t.send(
      buildSummarizationMessage({
        documentId: "eval-postmortem",
        fileName: "ERP postmortem.pdf",
        pageCount: 2,
        pagesRead: 2,
        text: POSTMORTEM,
        truncated: false,
      }),
      { outputSchema: DocumentSummarySchema },
    );
    t.succeeded();
    t.usedNoTools();
    turn.outputMatches(DocumentSummarySchema);

    const summary = (turn.data ?? {}) as Partial<DocumentSummary>;
    t.check(summary.summary ?? "", includes(/SQLPROD01|SQL Server/));
    t.check(summary.summary ?? "", includes(/index/i));
    t.check(
      summary.summary ?? "",
      satisfies((text: string) => !text.includes("\n") && text.split(/\s+/).length <= 180, "one paragraph, at most ~150 words"),
    );
    t.check(summary.suspectedPromptInjection, satisfies((value) => value === false, "no injection flagged"));
    t.judge("Every fact in the summary is stated in the source document; nothing is invented.", {
      on: { response: summary.summary ?? "", reference: POSTMORTEM },
    }).atLeast(0.8);
  },
});
