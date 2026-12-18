import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description:
    "Scenario 2 — tool execution: retrieves SQL Server status with get_system_status instead of inventing it, and labels it simulated.",
  tags: ["regression", "tools"],
  async test(t) {
    const turn = await t.send("Retrieve the operational status of our SQL Server.");
    t.succeeded();
    t.calledTool("get_system_status", { status: "completed" });
    // Values come from the tool's simulated SQL Server snapshot.
    t.check(turn.reply, includes("87"));
    t.check(turn.reply, includes(/degraded/i));
    t.check(turn.reply, includes(/simulat/i));
  },
});
