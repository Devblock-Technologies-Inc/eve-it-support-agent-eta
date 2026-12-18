import { defineEval } from "eve/evals";
import { equals, includes } from "eve/evals/expect";

export default defineEval({
  description:
    "Scenario 6 — session persistence: a fresh handle to the same durable session (what a browser refresh does) recalls the incident.",
  tags: ["regression", "sessions"],
  async test(t) {
    const first = await t.send(
      "Incident INC-4821: the ERP application is timing out for about 200 users and SQL Server CPU is around 87%. Please keep this incident in mind.",
    );
    first.expectOk();

    // A page refresh re-attaches to the same session ID with no client-side state.
    const reattached = t.target.attach(first.sessionId);
    const followUp = await reattached.send("Which incident were we discussing, and which systems were affected?");
    await t.require(followUp.sessionId, equals(first.sessionId));

    t.succeeded();
    t.check(followUp.reply, includes("INC-4821"));
    t.check(followUp.reply, includes(/SQL Server|ERP/));
  },
});
