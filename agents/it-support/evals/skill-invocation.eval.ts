import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description: "Scenario 3 — skill invocation: loads incident-triage to classify an incident.",
  tags: ["regression", "skills"],
  async test(t) {
    const turn = await t.send("Classify an incident affecting 200 production users.");
    t.succeeded();
    t.calledSkill("incident-triage");
    t.check(turn.reply, includes(/\bP[1-4]\b/));
    t.judge(
      "Assigns a severity with a justification based on impact and urgency, and asks for or notes missing diagnostic information.",
      { on: turn.reply },
    ).atLeast(0.6);
  },
});
