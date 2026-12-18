import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description: "Scenario 1 — basic reasoning: answers from its instructions, without tools.",
  tags: ["regression", "reasoning"],
  async test(t) {
    const turn = await t.send("What are the four incident severity levels?");
    t.succeeded();
    for (const level of ["P1", "P2", "P3", "P4"]) t.check(turn.reply, includes(level));
    // Answering from instructions needs no system status lookup.
    t.notCalledTool("get_system_status").soft();
    t.judge(
      "Lists exactly four levels (P1–P4) matching: critical outage or security incident, significant degradation, limited impact, routine request.",
      { on: turn.reply },
    ).atLeast(0.7);
  },
});
