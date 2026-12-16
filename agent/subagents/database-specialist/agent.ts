import { defineAgent } from "eve";

export default defineAgent({
  description:
    "Analyze database performance incidents, SQL Server " +
    "issues, connection pools, locking and query latency.",

  model: "openai/gpt-5.4-mini",
});