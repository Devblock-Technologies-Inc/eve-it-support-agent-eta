import { defineEval } from "eve/evals";

export default defineEval({
  description: "Scenario 4 — subagent delegation: hands SQL Server blocking and CPU analysis to the database specialist.",
  tags: ["regression", "subagents"],
  async test(t) {
    const turn = await t.send("Delegate analysis of SQL Server blocking and high CPU to the database specialist.");
    t.succeeded();
    t.calledAgent("database-specialist");
    t.judge(
      "Reports the database specialist's analysis of blocking and high CPU, including likely causes and read-only diagnostic steps.",
      { on: turn.reply },
    ).atLeast(0.6);
  },
});
