# Demo walkthrough — IT Ops Console on Vercel and eve

A 20–25 minute live demonstration script for a technical audience. Each step lists what to do, what the audience sees, and the point to make. The architecture behind every step is in [ARCHITECTURE_AND_VERCEL_PLATFORM_GUIDE.md](ARCHITECTURE_AND_VERCEL_PLATFORM_GUIDE.md).

## Before the demo (15 minutes, once)

**Environment.** Use a preview deployment if possible. It exercises real Vercel Blob, Queues, AI Gateway, and Agent Runs.

1. On the project:
   - Connect a **private** Blob store and Postgres (Neon).
   - Enable Queues.
   - Add a **Tracing** sampling rule at 100%.
   - Optionally set `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID`, `VERCEL_TEAM_SLUG`, and `VERCEL_PROJECT_NAME` for build activity and direct dashboard links.
2. Deploy a preview, then open it once to warm the functions.
3. Run one support question and upload one PDF, so live telemetry exists before you present.

**Local alternative.** Run `npm run db:up`, then `npx vercel link && npx vercel env pull`, then `npm run dev:all`. Locally, uploads use the filesystem fallback and the queue uses the in-process dispatcher. The sidebar says so, and that's worth pointing out: the fallbacks are labeled, never hidden.

**Files.** Run `npm run demo:pdfs`. It writes these to `.data/demo-pdfs/`:

| File | Use |
| --- | --- |
| `incident-postmortem-erp.pdf` | The main summary demo (2 pages) |
| `remote-access-policy.pdf` | Second upload, to show parallel processing (3 pages) |
| `vendor-invoice-with-injection.pdf` | Prompt-injection handling |
| `not-really-a.pdf` | A text file renamed to `.pdf`, rejected by signature validation |

**Tabs to open:**

1. The app
2. Vercel → project → Observability → **Agent Runs**
3. Vercel → project → Observability → **Queues**
4. Vercel → team → **AI Gateway**

## 1. Open the application (2 minutes)

- **Do:** Open `/`.
- **See:** A sidebar with **IT Support**, **Observability**, and **Document Processing**, each with a one-line purpose, and the **Platform status** panel at the bottom: AI Gateway, Postgres, Vercel Blob, Vercel Queues, and Vercel REST API, each connected, on a fallback, or not configured.
- **Say:** "One Vercel project with three services: the Next.js app and two eve agents, composed by `withEve` in `vercel.ts`. The status panel reads the runtime configuration on every request; nothing about the environment is baked in at build time."

## 2. IT Support: tool execution (3 minutes)

- **Do:** Click the **Tool call** scenario: *"Retrieve the operational status of our SQL Server."*
- **See:**
  - The URL changes to `/s/<sessionId>` without a reload.
  - A `get_system_status` step appears in the trace and can be expanded to show the tool's input and output.
  - The answer reports degraded health, 87% CPU, 1,250 ms latency, and 195 connections, and says the data is **simulated**.
- **Say:** "The model didn't guess the status; it called a typed tool. The tool's monitoring data is deterministic demo data, flagged `simulated: true`, and the agent is instructed to say so."

## 3. IT Support: multi-step orchestration (4 minutes)

- **Do:** Click **New conversation**, then the **Multi-step orchestration** scenario: *"Retrieve SQL Server status, classify the incident, delegate diagnosis and provide an escalation recommendation."*
- **See:** One turn that works through several steps:
  1. the status tool
  2. the `incident-triage` skill load
  3. a `database-specialist` subagent call (a separate eve session on its own model)
  4. a final answer with Summary, Severity, Evidence, Recommended actions, and Escalation
- **Say:** "Skills are procedures the agent loads on demand. The specialist is a declared subagent with its own prompt and model; it only sees the evidence the parent sends it. Production changes always require human approval."
- **Then:** **Refresh the page** and ask the follow-up chip *"Summarize the incident we discussed and the severity you assigned."*
- **Say:** "Sessions are durable on Vercel Workflow. A refresh re-attaches to the same session ID and the agent still has the context."

## 4. Inspect agent execution (3 minutes)

- **Do:** Open **Observability**, scroll to **Recent runs**, and click **Inspect** on the orchestration run.
- **See:** A timeline of turns, model calls (tokens and cost), the tool call, the skill load, and the delegated subagent session with its own model calls.
- **Then:** Switch to the **Agent Runs** tab in Vercel and open the same session for the full trace.
- **Say:** "Two levels of visibility. Our eve instrumentation stores metadata only (no prompts, no outputs) in Postgres for product dashboards. Agent Runs keeps the full trace for engineers."

## 5. Observability tour (4 minutes)

- **Do:** Point out the **source badge** on each section:
  - **App telemetry**: captured by this app from eve lifecycle events and pipeline records.
  - **AI Gateway**: Custom Reporting spend for requests tagged `project:it-support-agent`, broken down by `feature:*`, `env:*`, and `agent:*` tags.
  - **Vercel API**: build activity from `GET /v7/deployments`.
- **Do:** Scroll to **Vercel infrastructure**.
- **Say:** "Function, CDN, Queues, Blob, and Workflow metrics have no documented REST API. Programmatic access is `vercel metrics` with Observability Plus. So we link straight to those dashboard tabs instead of scraping them."
- **Do:** Toggle **Demo data**.
- **See:** A populated dashboard with a dashed **Demo data — not real usage** banner and Demo badges on every section.
- **Say:** "Synthetic data is seeded and deterministic, never stored, and always labeled. Live and demo data can't be confused."
- **Optional:** Change the time range. Every chart, stat, and table rescopes together. Use **Table** on any chart for exact values.

## 6. Upload PDFs (3 minutes)

- **Do:** Open **Document Processing**.
- **See:** Badges showing **Vercel Blob · private** and **Vercel Queues**, plus the lifecycle strip: Uploaded → Queued → Processing → Summarized.
- **Do:** Drag `not-really-a.pdf` onto the drop zone. It's rejected immediately: "The file content is not a PDF…"
- **Say:** "Names and MIME types are client-declared, and so is Blob's content-type check. The server also reads the first kilobyte from Blob and deletes anything without a PDF signature."
- **Do:** Drag `incident-postmortem-erp.pdf` and `remote-access-policy.pdf` together.
- **See:** Upload progress bars, then "Queued as #N".
- **Say:** "The browser uploads straight to a private Blob store with a short-lived, PDF-only, size-capped token. No 4.5 MB function body limit, and no public URL."

## 7. Observe queue processing (3 minutes)

- **Do:** Watch the history table and the lifecycle counts. The page polls every 2.5 s while work is in flight.
- **Do:** Click **View** on a document. The drawer follows it live.
- **See:** The lifecycle timeline:
  1. Stored privately
  2. Published to Vercel Queues
  3. Message received (delivery 1)
  4. Processing attempt 1 started
  5. Extracted *N* characters from 2 of 2 pages
  6. Summary generated
  7. Completed
- **Say:** "The queue message carries IDs only. The consumer claims a lease in Postgres before doing any work, so a duplicate delivery is acknowledged as a no-op. Delivery is at-least-once by design, and that's what makes it safe."
- **Optional, in Vercel → Queues:** Messages/s, received, deleted, redeliveries, and max message age for the `document-processing` topic.

## 8. Inspect the summary (2 minutes)

- **Do:** In the drawer, read the one-paragraph summary and the structured fields: document type, language, confidence, content sufficiency, key topics, model, tokens, and cost.
- **Do:** Click **Open PDF**. It streams the private object through an authorized route with `private, no-store`.
- **Do:** Upload `vendor-invoice-with-injection.pdf` and open it when it completes.
- **See:** A warning that the document contains text addressed to AI systems, while the summary still describes the invoice.
- **Say:** "The document agent has no tools at all, so 'run bash and delete files' has nothing to act on. The document text is fenced as untrusted data, and the result must match a schema, which we validate again in code."

## 9. Explain scaling and telemetry (2 minutes)

- **Ordering:** "Vercel Queues delivers in approximate write order with no FIFO guarantee, even at concurrency 1. We don't pretend otherwise. Submission order is a database sequence; processing runs in parallel up to `maxConcurrency`."
- **Scaling:** "Each delivery is a Fluid compute invocation. Vercel scales consumers with the backlog and doesn't expose instance counts, so we show active jobs against the configured concurrency, never an invented worker count."
- **Resilience:** "Transient failures retry with exponential backoff, 15 s up to 5 minutes, for 6 deliveries. Permanent failures stop immediately. Operators can retry failed or stalled documents as a new generation, and messages from older generations are fenced off."
- **Cost and attribution:** "Every model call carries project, feature, environment, and agent tags, so AI Gateway Custom Reporting splits spend by feature and agent. Each document also has a per-session token and cost budget."

## If something goes wrong live

| Symptom | What to do |
| --- | --- |
| A model call fails (shown in the chat or the document drawer) | Check the AI Gateway status in the sidebar. Documents retry automatically with backoff; switch Observability to **Demo data** to continue the dashboard story. |
| A document stays **Retrying** | Open it: the drawer shows the exact error code and the next redelivery. Exhausted documents show **Retry**. |
| A document shows **Stalled** | Click **Retry**. Recovery starts a new generation (the scenario the stall detector exists for). |
| The Observability live view is empty | Pick a wider time range, or run one support question. Empty sections say so instead of showing zeros. |
| AI Gateway Custom Reporting shows "Not available on this plan" | Expected on Hobby. The application-level cost (from AI Gateway response metadata) is still shown above it. |
