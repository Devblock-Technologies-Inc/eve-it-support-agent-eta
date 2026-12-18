import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description:
    "Scenario 5 — multi-step orchestration: status tool, triage skill, specialist delegation, and an escalation recommendation in one turn.",
  tags: ["regression", "orchestration"],
  timeoutMs: 300_000,
  async test(t) {
    const turn = await t.send(
      "Retrieve SQL Server status, classify the incident, delegate diagnosis and provide an escalation recommendation.",
    );
    t.succeeded();
    t.calledTool("get_system_status");
    t.calledSkill("incident-triage");
    t.calledAgent("database-specialist");
    // Evidence should be gathered before delegating the diagnosis.
    t.toolOrder(["get_system_status", "database-specialist"]).soft();
    t.check(turn.reply, includes(/escalat/i));
    t.check(turn.reply, includes(/\bP[1-4]\b/));
    t.judge(
      "Combines the simulated status evidence, a severity classification, the specialist's diagnosis, and a concrete escalation recommendation, and notes that production changes need human approval.",
      { on: turn.reply },
    ).atLeast(0.7);
  },
});
