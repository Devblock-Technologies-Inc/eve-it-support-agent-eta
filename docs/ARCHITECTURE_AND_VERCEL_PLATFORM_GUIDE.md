# IT Ops Console — Architecture and Vercel Platform Guide

**Audience:** Andrew Jones and Vercel technical stakeholders
**Project:** `Devblock-Technologies-Inc/eve-it-support-agent-eta` (Vercel project `it-support-agent`)
**Stack:** eve 1.16 · Next.js 16.5 · React 19.3 · TypeScript 6.0 · AI SDK 7 · Vercel Services, Blob, Queues, AI Gateway, Functions (Fluid compute), Workflow, Agent Runs, OpenTelemetry
**Date:** December 17, 2026

---

## 1. Executive summary

The project started as a working eve IT support agent with a chat UI. It is now an enterprise IT operations application with three experiences that share one design system and one Vercel project:

| Experience | What it shows |
| --- | --- |
| **IT Support** | The original eve agent, kept intact: reasoning, the `get_system_status` tool, the `incident-triage` skill, delegation to a `database-specialist` subagent, multi-step orchestration, and durable sessions. It has a redesigned chat with scenario prompts, visible tool and subagent activity, and session-aware navigation. |
| **Document Processing** | PDFs are uploaded straight from the browser to a **private Vercel Blob** store. The server verifies them, records them in Postgres, and publishes them to **Vercel Queues**. A queue consumer on Fluid compute extracts the text, and a dedicated **eve document-summarizer agent** returns a schema-validated, one-paragraph summary. The pipeline is idempotent under at-least-once delivery, retries with backoff, and supports operator recovery. |
| **Observability** | Agent runs, model usage and cost, tool execution, the queue pipeline, and Vercel infrastructure. Every metric names its source (application telemetry, AI Gateway, the Vercel REST API, or synthetic demo data), and the Vercel dashboard is linked where no documented API exists. |

What was delivered:

- **eve agent workspace.** The original agent moved, unchanged in behavior, to `agents/it-support`. A second root agent, `agents/document-summarizer`, can only be called server to server.
- **Shared core.** `core/` is a framework-free layer covering:
  - domain model and Postgres repository
  - PDF validation and extraction
  - Blob and Queues adapters
  - eve summarizer client
  - telemetry
  - observability services
- **Telemetry.** eve lifecycle instrumentation records sessions, turns, model calls (with AI Gateway cost), and tool, skill, and subagent calls in Postgres. Prompts and outputs are never recorded.
- **AI Gateway tagging.** Calls are tagged `project:it-support-agent`, `feature:*`, `env:*`, and `agent:*` for Custom Reporting.
- **Tests.** 80 unit tests and 19 Postgres integration tests, all passing. 8 eve evals cover the six support scenarios and the document agent's contract; they run only with AI Gateway credentials (section 13).
- **Local development fallbacks** for storage and queue delivery. Each is clearly labeled and never selected on Vercel.

## 2. Existing architecture

The initial repository was the eve Web Chat template:

- `agent/`: a single root agent.
  - `agent.ts` used `openai/gpt-6-luna-fast` with high reasoning.
  - Triage instructions.
  - A `get_system_status` tool returning one fixed simulated payload.
  - An `incident-triage` skill.
  - A `database-specialist` subagent on `openai/gpt-5.4-mini`, whose `instructions.md` was empty.
  - An eve channel allowing `vercelOidc()`, `localDev()`, and `none()` (a public demo).
- `apps/web/`: a Next.js 16 app with AI Elements and shadcn/ui components. It had a single chat page (`/`, `/s`, `/s/[sessionId]`) that used `useEveAgent` against `/eve/v1`.
- `vercel.ts`: `withEve` composing a `web` service (Next.js) with the agent service.
- No database, storage, queues, tests, lint configuration, or observability beyond eve's defaults.

How it was extended, and why:

| Change | Rationale |
| --- | --- |
| `agent/` → `agents/it-support/agent/` (git rename, content preserved) | eve's documented pattern for **separately addressable agents** is an agent workspace. The queue consumer must call the document agent directly over its own HTTP API, which a declared subagent doesn't have. The chat now selects `agent: "it-support"` and is served at `/eve/it-support/v1`. |
| New `agents/document-summarizer/` | A focused, zero-tool agent for a single production workload, reachable only with Vercel OIDC. |
| `database-specialist` instructions written | Delegation previously relied on the description alone; the specialist now has a diagnostic method, safety rules, and an output format. |
| `get_system_status` moved to a typed (Zod) schema and an inventory of simulated systems | The SQL Server values are unchanged (degraded, 87% CPU, 72% memory, 1,250 ms, 195 connections), so the regression scenario behaves the same. Blocking and wait-type details were added for the specialist. Unknown systems return a "not monitored" result instead of invented data. |
| Root instructions extended | A short section on simulated data and a consistent response format were added. The original text is unchanged. |

## 3. Final system architecture

### 3.1 Frontend architecture

```mermaid
flowchart LR
  user([Browser])
  subgraph vercel["Vercel project · Services (vercel.ts + withEve)"]
    router{{Routing}}
    subgraph web["web service · Next.js 16 App Router (Fluid compute)"]
      shell["(platform) layout\nper-request access check + platform status"]
      support["/ , /s , /s/[sessionId]\nAgentChat (client) · useEveAgent"]
      obs["/observability\nServer Component first paint → client polling"]
      docs["/documents\nServer Component first paint → client polling"]
      api["Route handlers\n/api/documents/* · /api/observability/* · /api/access"]
      consumer["/api/queues/document-processing\nVercel Queues push consumer"]
    end
    it["eve-it-support service\n/eve/it-support/v1/*"]
    ds["eve-document-summarizer service\n/eve/document-summarizer/v1/*"]
  end
  core[["core/ (framework-free)\ndomain · repository · storage · queue · summarizer · observability"]]
  user --> router
  router -- "/eve/it-support/*" --> it
  router -- "/eve/document-summarizer/*" --> ds
  router -- "everything else" --> web
  support -. "session stream (NDJSON)" .-> it
  api --> core
  consumer --> core
  obs --> core
  docs --> core
```

- **Server Components by default.** Pages render their first paint on the server from `core/` services. Client Components handle only interactive parts: chat, filters, polling, upload, and drawers.
- **Per-request rendering.** The `(platform)` layout calls `connection()`. Access control and the platform-status panel read runtime configuration, which must never be baked into prerendered HTML at build time.
- **Thin route handlers.** Each one authorizes the caller, validates input with Zod, calls one `core/` service, and maps typed errors to HTTP responses.

### 3.2 eve agent architecture

```mermaid
flowchart TB
  subgraph it["agents/it-support (root agent)"]
    itcfg["agent.ts · openai/gpt-6-luna-fast · reasoning high\nAI Gateway tags + agent tag"]
    itinst["instructions.md"]
    tool["tools/get_system_status (Zod, simulated inventory)"]
    skill["skills/incident-triage.md"]
    sub["subagents/database-specialist\nopenai/gpt-5.4-mini · own instructions"]
    itch["channels/eve.ts\nvercelOidc · localDev · public demo or APP_ACCESS_KEY"]
    itinstr["instrumentation/telemetry.ts"]
  end
  subgraph ds["agents/document-summarizer (root agent)"]
    dscfg["agent.ts · openai/gpt-5.4-mini · reasoning low\ndefaultTools: false · tool: false · per-session usage limit"]
    dsinst["instructions.md (untrusted-content rules)"]
    dsch["channels/eve.ts · vercelOidc · localDev only"]
    dsinstr["instrumentation/telemetry.ts"]
  end
  gw[(Vercel AI Gateway)]
  wf[(Vercel Workflow · durable sessions)]
  pg[(Postgres · telemetry tables)]
  runs[[Vercel Agent Runs]]
  it --> gw
  ds --> gw
  it --> wf
  ds --> wf
  itinstr --> pg
  dsinstr --> pg
  it -. OTel traces .-> runs
  ds -. OTel traces .-> runs
```

### 3.3 Document submission pipeline

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant U as /api/documents/upload
  participant BL as Vercel Blob (private)
  participant R as /api/documents
  participant DB as Postgres
  participant Q as Vercel Queues
  participant C as Consumer (Fluid compute)
  participant A as eve document-summarizer
  participant G as AI Gateway
  B->>B: Check type, size, and %PDF- signature (fast feedback)
  B->>U: Request an upload token (pathname, file name)
  U->>U: Authorize · validate pathname · PDF only · size cap
  U-->>B: Client token or presigned URL
  B->>BL: Upload the file directly (bypasses the 4.5 MB function body limit)
  B->>R: Register { pathname, fileName }
  R->>BL: head() size · get() first 1 KB → verify %PDF- signature
  R->>DB: insert document (sequence, generation 1) · event document.uploaded
  R->>Q: send(topic, { documentId, pathname, sequence, … }, idempotencyKey)
  R->>DB: status queued · event queue.published
  Q->>C: Push delivery (at-least-once)
  C->>DB: claim lease (status + generation + lease) · event delivery.received
  C->>BL: get() private object (size-bounded)
  C->>C: Validate PDF · extract text (unpdf) · normalize · bound
  C->>A: POST /eve/document-summarizer/v1/session (OIDC) + outputSchema
  A->>G: Model call (tagged)
  A-->>C: Schema-valid DocumentSummary + session usage
  C->>DB: complete (guarded by lease owner) · events summary/processing.completed
  B->>R: Poll overview / detail (adaptive interval)
```

### 3.4 Queue producer and consumer flow

```mermaid
flowchart TD
  pub["Producer: registerUploadedDocument\nsend(document-processing, message, idempotencyKey)"] --> q[(Vercel Queues\ntopic document-processing)]
  q -->|push delivery, deliveryCount n| h["handleCallback → processDocumentDelivery"]
  h --> v{Valid message?}
  v -- no --> ackInvalid["skip (ack)"]
  v -- yes --> claim{"claim(documentId, generation, lease)"}
  claim -- already completed / failed / stale generation --> dup["event delivery.duplicate_skipped (ack)"]
  claim -- live lease held elsewhere --> held["retry after the lease's remaining time"]
  claim -- claimed --> work["read Blob → validate → extract → summarize"]
  work -- success --> done["complete (lease-guarded) → ack"]
  work -- permanent error --> fail["failed (terminal) → ack"]
  work -- transient error, deliveries left --> retry["status retrying → throw → retry { afterSeconds: 15·2^(n-1), ≤ 300 }"]
  work -- transient error, budget spent --> exhausted["failed, retryable → ack\n(operator Retry → generation + 1)"]
  held --> q
  retry --> q
```

### 3.5 Blob storage

```mermaid
flowchart LR
  subgraph upload["Write path (browser → Blob)"]
    tok["handleUpload (BLOB_READ_WRITE_TOKEN)\nor handleUploadPresigned + issueSignedToken (OIDC)"]
    rules["Token rules: workspace pathname pattern · application/pdf · size cap · 10 min · no overwrite"]
  end
  subgraph read["Read paths (server only)"]
    reg["Registration: head() + first 1 KB"]
    cons["Consumer: get() streamed with a byte limit"]
    view["/api/documents/[id]/file → authorized stream\nCache-Control: private, no-store"]
  end
  store[(Private Blob store\ndocuments/<workspace>/<uuid>/<name>.pdf)]
  tok --> store
  rules -.-> tok
  store --> reg
  store --> cons
  store --> view
```

### 3.6 Observability and telemetry

```mermaid
flowchart LR
  subgraph sources["Sources"]
    ev["eve lifecycle events\n(both agents, metadata only)"]
    pipe["Pipeline records\n(documents, document_events)"]
    gwr["AI Gateway Custom Reporting API\nGET /v1/report (cached 10 min)"]
    rest["Vercel REST API\nGET /v7/deployments (cached 5 min)"]
    demo["Seeded demo generator\n(never stored)"]
  end
  pg[(Postgres)]
  svc["core/observability/service\nper-section status + source + provenance"]
  ui["/observability\nsource badges · demo banner · table views"]
  dash[["Vercel dashboard: Functions · Queues · CDN · External APIs ·\nWorkflows · Agent Runs · AI Gateway · Blob (linked)"]]
  otel["@vercel/otel spans (web)\n+ eve OTel traces (agents)"] --> trace[[Vercel Tracing / Agent Runs]]
  ev --> pg
  pipe --> pg
  pg --> svc
  gwr --> svc
  rest --> svc
  demo --> svc
  svc --> ui
  ui -. deep links .-> dash
```

### 3.7 Document lifecycle

```mermaid
stateDiagram-v2
  [*] --> uploaded: registered (generation 1)
  uploaded --> queued: published
  uploaded --> uploaded: publish failed (recoverable)
  queued --> processing: delivery claims the lease
  processing --> completed: summary persisted
  processing --> retrying: transient error, deliveries left
  retrying --> processing: redelivery claims the lease
  processing --> failed: permanent error, or delivery budget spent
  failed --> uploaded: operator Retry (generation + 1)
  completed --> [*]
```

A non-terminal document that hasn't been updated for 15 minutes and has no live lease is reported as **stalled** and can also be recovered. That covers an expired message or a crashed consumer.

## 4. Technology stack

| Technology | Version | Where | Why |
| --- | --- | --- | --- |
| eve | 1.16.0 | `agents/*` | Filesystem-first durable agents: tools, skills, subagents, sessions, evals, instrumentation, Vercel Services integration |
| Next.js (App Router, Turbopack) | 16.5.1 | `apps/web` | Server Components, Route Handlers, per-request rendering, Fluid compute functions |
| React | 19.3 | `apps/web` | UI; `useEveAgent` for durable chat streams |
| TypeScript | 6.0.3 (strict) | everywhere | Typed contracts across UI, API, queue messages, and agents |
| Zod | 4.6 | `core`, routes, tools | Input validation, queue message schema, structured agent output |
| AI SDK | 7.1 | through eve | Model calls through AI Gateway (`@ai-sdk/gateway` 4) |
| `@vercel/queue` | 0.12.1 | `core/queue`, consumer route | Official Queues SDK: `send`, `handleCallback`, retry directives |
| `@vercel/blob` | 2.9.0 | `core/storage`, upload route, browser | Private store, client and presigned uploads, `get` and `head` |
| `@vercel/functions` | 4.0.3 | `core/db` | `attachDatabasePool` for Fluid compute connection hygiene |
| `@vercel/oidc` | 4.0.9 (eve's pin) | summarizer client, reporting | Server-to-server OIDC credentials |
| `@vercel/otel` + `@opentelemetry/api` | 2.3 / 1.9 | `apps/web/instrumentation.ts`, `core/telemetry/tracing.ts` | Custom spans in Vercel Tracing |
| `pg` | 8.23 | `core/db` | Postgres client (works with Neon and any Postgres) |
| unpdf (serverless PDF.js) | 3.1.0 | `core/documents/pdf.ts` | Server-compatible PDF text extraction without native dependencies |
| Tailwind CSS · Radix UI · shadcn/ui · AI Elements · lucide | 4.3 · 1.8 | `apps/web` | The template's existing UI stack, extended into a design system |
| Vitest | 5.1 | `tests/` | Unit and integration tests |
| ESLint + `eslint-config-next` | 9.39 / 16.5 | repo | Core Web Vitals, React hooks, and TypeScript rules |

Charts are small, purpose-built SVG components (`apps/web/components/charts`) rather than a charting library. They follow a validated data-visualization spec:

- a fixed-order categorical palette, checked with a colorblind-safety validator for both light and dark surfaces
- 2 px lines, bars capped at 24 px with 4 px rounded ends
- hairline grids and a crosshair tooltip you can drive with the keyboard
- a table view for every chart

## 5. Vercel services utilized

### Implemented

| Service | What it does here | Where | How | Value |
| --- | --- | --- | --- | --- |
| **Vercel Deployments / Services** | One project with three services: `web`, `eve-it-support`, `eve-document-summarizer` | `vercel.ts` | `withEve({ services: { web } })` discovers both workspace members and routes `/eve/<name>/v1/*` to them | Independent builds and scaling per service; one deployment |
| **Vercel Functions on Fluid compute** | Route handlers, the queue consumer, and the agent runtimes | `apps/web/app/api/**`, eve services | Consumer `maxDuration` 300 s; `attachDatabasePool(pool)` keeps a small shared `pg` pool safe across concurrent invocations and suspension | Long I/O-bound work (model calls) without paying for idle time; connection reuse |
| **Vercel Blob (private)** | Stores PDFs; never publicly accessible | `core/storage/vercel-blob.ts`, `/api/documents/upload`, `/api/documents/[id]/file` | Browser client upload (`upload`/`uploadPresigned`) authorized by `handleUpload`/`handleUploadPresigned`; reads with `get(…, { access: "private" })` | Large files skip function body limits; documents stay private behind an authorized route |
| **Vercel Queues (beta)** | Asynchronous document processing | `core/queue/*`, `/api/queues/document-processing`, `vercel.ts` | `send()` with an idempotency key; a `queue/v2beta` trigger with `retryAfterSeconds: 30`, `maxDeliveries: 6`, `maxConcurrency: 4`; a `handleCallback` consumer with `retry` directives | Durable, auto-scaled background work with redelivery |
| **AI Gateway** | All model calls from both agents | `agent.ts` files, `core/telemetry/gateway-tags.ts`, `core/observability/ai-gateway.ts` | Gateway model IDs; `providerOptions.gateway.tags` and `gatewayAgentTag`; cost read from `providerMetadata.gateway.cost`; Custom Reporting via `GET /v1/report` | One credential (OIDC), provider routing, and per-feature, per-agent spend attribution |
| **AI SDK** | Model execution inside eve | through eve | eve's harness calls the AI SDK; the eve client requests a JSON-Schema `outputSchema` | Structured, validated results |
| **Vercel Workflow** | Durable eve sessions | eve runtime (default world on Vercel) | No authored code; eve persists and resumes every session | Sessions survive refreshes, redeploys, and crashes |
| **Vercel Agent Runs** | Traces of every eve session | eve default export (`agent-runs`) | Unchanged default; linked from the dashboard | Turn, tool, and token-level inspection |
| **OpenTelemetry** | Custom spans for the pipeline | `apps/web/instrumentation.ts`, `core/telemetry/tracing.ts` | `registerOTel({ serviceName: "it-support-agent-web" })`; spans for publish, read, extract, and summarize; `@vercel/queue` adds its own spans | Per-step latency in Vercel Tracing |
| **Vercel Observability** | Platform metrics | `/observability` Infrastructure section | Deep links with the documented URL scheme (`/{team}/{project}/observability/{tab}`); `GET /v7/deployments` for build activity | Accurate attribution without scraping |

### Evaluated, not implemented

| Service | Decision |
| --- | --- |
| `POST /v2/observability/query` | Listed in the REST reference without a documented request shape. The app doesn't depend on it; `vercel metrics` (Observability Plus) is the documented programmatic path. |
| Drains (logs, traces, AI Gateway) | The recommended export path to external tools. Outside the scope of a self-contained demo. |
| Vercel Workflow for the document pipeline | Queues match the "producer → consumer" brief and the requested scaling semantics; eve already uses Workflow for sessions. |
| `Queue` client (`routing: "follow"`) | The default deployment-pinned `send` keeps producer and consumer code on the same deployment, so payload compatibility is trivially guaranteed. |
| Sign in with Vercel | Best for team-only demos. A shared access key keeps the demo portable; both plug into the same `resolvePrincipal` boundary. |

## 6. eve framework implementation

- **Root agent (`it-support`).** Its instructions, model, skill, and subagent are as before. Tools still run in the application runtime, with typed input validated before `execute`. The channel authenticates browsers either as a public demo, which is the original behavior, or with the same `APP_ACCESS_KEY` the web app enforces.
- **Specialized document agent (`document-summarizer`).**
  - It has `defaultTools: false` and `tool: false`, and no tools, skills, connections, or subagents. Instructions hidden in a document therefore have nothing to call.
  - It runs `openai/gpt-5.4-mini` with low reasoning: a focused summarization workload.
  - `limits.sessionUsage` caps one document at 120k new input tokens, 8k output tokens, or USD 0.50. A tripped budget is a non-retryable failure in the pipeline.
  - Its channel accepts only `vercelOidc()` and `localDev()`, so browsers can't call it.
- **Instructions.**
  - The support instructions add rules for handling simulated data and a response format.
  - The specialist has a full diagnostic method and safety rules.
  - The summarizer's instructions define the one-paragraph contract and treat everything between `<document_content>` tags as untrusted data.
- **Tools.** `get_system_status` takes a Zod schema and returns a deterministic simulated inventory: `simulated: true` plus a `dataSource` disclosure. An unknown system is answered with the list of monitored systems, never with invented status.
- **Skills.** `incident-triage` is unchanged.
- **Sessions.** The chat keeps the template's durable-session model. `/s/[sessionId]` resumes from the session stream (`resume: true`), and the URL changes with `history.replaceState` so the stream isn't detached. The pipeline uses one session per document and ends it once the summary is persisted. Under eve's default trace policy, private and unknown-audience sessions outside development request run-data deletion when they end, so ending the session removes the document text from workflow storage.
- **Execution lifecycle.** A turn goes through `delivery.consumed`, `turn.started`, `model.call.*` / `call.*`, and finally `turn.settled`. Each event is persisted by `agent/instrumentation/telemetry.ts`, which is created by `core/telemetry/eve-instrumentation.ts`:
  - Its trace policy is metadata-only.
  - Writes are serialized per idempotency key and drained in `flush()` before a session goes idle.
  - It fails open: telemetry never affects the agent.
- **Durable execution.** On Vercel, eve runs every session on Vercel Workflow; completed steps never re-run after a crash. The document pipeline adds its own durability: queue redelivery plus database leases.
- **Integration with Vercel.** `withEve` deploys both agents as services. AI Gateway authenticates with the project's OIDC token. The consumer calls the document agent through the same deployment origin with `Client` from `eve/client`, authenticating with `vercelOidc`.

## 7. Document processing pipeline

1. **Private Blob upload.** The browser checks the file's extension and type, its size, and the `%PDF-` signature in the first kilobyte, then uploads directly to Blob.
   - The upload route issues a token only for an authorized caller and only for the pattern `documents/<workspace>/<uuid>/<safe-name>.pdf`.
   - The token is restricted to `application/pdf`, the size cap, a 10-minute validity, and no overwrite.
   - Both token flows are supported:
     - `handleUpload`, when `BLOB_READ_WRITE_TOKEN` exists
     - `handleUploadPresigned` with `issueSignedToken`, which works with the OIDC-only store connections that are now the default
   - Blob's content-type check reads the declared type, not the file's bytes. The server therefore re-verifies.
2. **Registration and validation.** `POST /api/documents` reads the stored object's real size (`head`) and its first kilobyte (`get`) and checks the PDF signature. A file that isn't a PDF or is oversized is **deleted** and rejected (415 or 413).
   - Registration is idempotent on the Blob pathname, so the browser and Blob's `onUploadCompleted` webhook can both register an upload safely. The webhook is a backstop for closed tabs.
3. **Record.** Postgres assigns a monotonically increasing **submission sequence**, `generation = 1`, and the idempotency key `document:<id>:generation:<n>`. Every step appends to `document_events`.
4. **Queue publish.** The message holds identifiers and metadata only (schema version 1, `.strict()`):
   - `documentId`, `workspaceId`, `blobPathname`, `sequence`, `generation`
   - `uploadedAt`, `publishedAt`, `idempotencyKey`

   A publish failure leaves the document `uploaded` with `QUEUE_PUBLISH_FAILED`, which can be recovered from the UI.
5. **Consumer execution.** `handleCallback` hands each delivery to `processDocumentDelivery`, which returns an outcome instead of throwing. The route translates the outcome: completed, skipped, or failed are acknowledged; `retry` throws, and the `retry` callback supplies the delay.
6. **PDF extraction.** This is application code, using unpdf (a serverless PDF.js build):
   - the full byte validation (signature, EOF marker, size)
   - encryption detection (`PDF_ENCRYPTED`)
   - an unparseable file gives `PDF_UNREADABLE`
   - extraction of at most 150 pages
   - normalization: control characters and whitespace
   - `NO_EXTRACTABLE_TEXT` for scanned documents
   - a head-and-tail bound of 60,000 characters, with an explicit omission marker
7. **AI summarization.** The consumer creates one eve session on `/eve/document-summarizer` and sends a message built by `core/summarizer/prompt.ts`:
   - The metadata is trusted; the text is fenced, and fence-breaking sequences are neutralized.
   - The message requests `outputSchema: DocumentSummarySchema`, with summary, document type, key topics, language, confidence, content sufficiency, and `suspectedPromptInjection`.
   - eve keeps the model working until the output validates.
   - The consumer validates the result again, normalizes it to one paragraph of at most 1,200 characters, and reads token usage and cost from the session view (`usage(view)`).
8. **Persistence.** `complete()` writes the summary, details, model, tokens, cost, and agent session ID, but only if this delivery still owns the lease.
9. **Retries.** A transient error (storage, agent, model, timeout, or an unexpected bug) moves the document to `retrying`. The handler asks for a redelivery after 15 s × 2^(n−1), capped at 5 minutes, until the 6-delivery budget is spent; then the document is marked `failed` (retryable). A permanent error (not a PDF, encrypted, no text, or over budget) fails immediately without retries.
10. **Idempotency.**
    - **Publish:** the queue's idempotency key deduplicates republishing a message.
    - **Delivery:** a conditional `UPDATE … WHERE status IN (…) AND generation = $g` claims a time-limited lease, so exactly one delivery processes a document. The integration test verifies 8 concurrent deliveries yield 1 claim.
    - **Mid-flight:** a heartbeat renews the lease every 30 s; completion and failure are guarded by the lease owner.
    - **Late duplicates:** they become `delivery.duplicate_skipped` and are acknowledged.
11. **Failure recovery.**
    - Operators can retry a `failed` document, an unpublished one, or a **stalled** one (non-terminal, no live lease, no update for 15 minutes).
    - A retry increments the generation and issues a new idempotency key. Messages from older generations are fenced off (`stale_generation`).
    - Per-generation delivery counts and timings restart; lifetime attempts and the event history are kept.

## 8. Queue architecture and scaling

- **Producer.** `VercelQueuePublisher.publish` calls `send("document-processing", message, { idempotencyKey, retentionSeconds: 86400 })` from `@vercel/queue`. Messages are pinned to the deployment that sent them (the SDK default).
- **Consumer.** `app/api/queues/document-processing/route.ts` is wired by a trigger that `vercel.ts` adds to the web service's own `functions` block: with Services, function settings live in the service.

  ```ts
  { type: "queue/v2beta", topic: "document-processing", retryAfterSeconds: 30,
    initialDelaySeconds: 0, maxDeliveries: 6, maxConcurrency: 4 }
  ```

  The values come from `core/queue/config.ts`, so the dashboard shows exactly what is deployed. `DOCUMENT_QUEUE_MAX_CONCURRENCY` overrides concurrency at build time; Vercel's published limits list a maximum concurrency of 1 per consumer group on Hobby.
- **Delivery semantics.** Vercel Queues delivers **at least once** and in **approximate write order**. The documentation states: "No FIFO guarantee. Even with a single consumer and max concurrency set to 1, message order is not strictly first-in-first-out." Retried messages also have lower priority than new ones.
- **Ordering strategy.**
  - The application **does not claim FIFO processing.** Submission order is a database `sequence`, and the history table and every message carry it.
  - Documents are independent, so they are processed in parallel (up to `maxConcurrency`), and completion order can differ. The UI says so.
  - If strict ordering were ever required, the place to add it is a per-partition gate in the claim step: process sequence N only after N−1 completes, otherwise redeliver. Queue settings alone can't provide it.
- **Automatic scaling.** Each push delivery is a Fluid compute invocation. Vercel manages partitioning and scales consumer instances with the backlog, within `maxConcurrency`. No manually managed worker pool is involved.
- **Worker visibility.** Vercel doesn't expose consumer instance counts. The dashboard therefore reports **active jobs**, meaning documents in `processing` with a live lease, next to the **configured consumer concurrency**. It never shows an invented worker count.
- **Queue observability.** The **application-level** metrics come from processing records:
  - backlog (uploaded + queued + retrying)
  - active jobs, throughput per 5 minutes, average and p95 processing time, average queue wait
  - redeliveries, scheduled retries, skipped duplicates
  - storage used

  **Platform-level** metrics live on Project → Observability → **Queues**: messages per second, queued, received, deleted, redeliveries, max message age, and retry depth. There is no backlog-count API. Programmatic access is `vercel metrics` with Observability Plus.
- **Local development.** Vercel CLI 69.4 rejects queue triggers on service-hosted functions in `vercel dev` (`DEV_QUEUE_FUNCTION_UNSUPPORTED`, "not supported locally yet"). `vercel.ts` therefore omits the trigger when `__VERCEL_DEV_RUNNING=1`. Locally, a clearly labeled **in-process dispatcher** delivers messages to the same `processDocumentDelivery` function, with the same backoff. It is never selected on Vercel.

## 9. Observability

| Area | Metrics | Source |
| --- | --- | --- |
| Agent operations | runs, sessions, active sessions, completed and failed runs, duration (avg and p95), tokens, tool invocations, skill loads, subagent delegations, runs over time, turns by agent, recent runs with a per-run execution timeline | **Application**: eve lifecycle instrumentation → Postgres |
| Model usage and cost | requests, failures, input, output, and cached tokens, reported cost, average latency, by model, by provider, by feature, tokens over time | **Application**: `model.call.settled` usage; cost from `providerMetadata.gateway.cost`, otherwise the provider's `costUsd` |
| Authoritative spend | total and market cost, requests, by model, by tag (`feature:*`, `env:*`, `agent:*`) | **AI Gateway** Custom Reporting `GET /v1/report`, filtered by `project:it-support-agent`. Pro and Enterprise only; USD 5 per 1,000 queries, so it is cached for 10 minutes; daily (UTC) granularity |
| Tool execution | invocations, success and failure, average and p95 duration, by capability and kind, recent activity | **Application**: `call.requested` / `call.settled` |
| Documents and queues | see section 8 | **Application**: processing records |
| Infrastructure | build activity (deployments, failures, average build time) | **Vercel REST API** `GET /v7/deployments` with a server-side, project-scoped token, cached 5 minutes |
| Functions, CDN, external APIs, queues, workflows, Agent Runs, AI Gateway, Blob | invocations, duration, error rate, TTFB, CPU, memory, data transfer, cache, queue activity, and more | **Vercel dashboard only.** Linked, never scraped |
| Everything above, in demo mode | the same shapes | **Synthetic**: seeded and deterministic, never stored |

Failure accounting follows eve's real behavior, which local testing surfaced. A failing model call ends the session as `failed` while reporting the open turn as `cancelled`, and some sessions fail before their first turn. The dashboard counts both as failed runs instead of hiding them.

**Honesty rules in the UI:**

- Every section carries a source badge with its provenance.
- Demo mode shows a banner keyed to the data actually displayed, not to the toggle.
- Sections that aren't configured, aren't available on the plan, or have failed say so explicitly.
- No metric is filled in with invented values.

**Refresh:**

- The dashboard polls every 30 s and pauses while the tab is hidden.
- Refetches keep the previous render at reduced opacity, with no skeleton flash.
- The documents page polls every 2.5 s while work is in flight and every 15 s when idle.

## 10. Security and reliability

- **Authentication and authorization.** `core/auth/principal.ts` resolves a `Principal`, and every document query is scoped to `principal.workspaceId`.
  - Without `APP_ACCESS_KEY` the app is a public demo, matching the original agent's `none()` channel.
  - With the key, the pages, APIs, and the IT support agent's browser channel all require it. The key is entered once at `/access`, stored in an httpOnly `SameSite=Lax` cookie, and compared in constant time.
  - The document agent accepts only server credentials (Vercel OIDC).
  - For real users, replace `resolvePrincipal` with an identity provider.
- **Least privilege.**
  - Blob tokens are scoped to one pathname pattern, PDF only, size-capped, short-lived, with no overwrite.
  - The Vercel API token is optional and project-scoped.
  - The document agent has no tools.
- **Private storage.** The store is private; the only read path for browsers is an authorized route with `private, no-store` caching and `nosniff`.
- **Secrets.** `core/config/env.ts` reads them on the server only. The web app's server helpers import `server-only`, and Client Components import only types and pure helpers from `core/`. The platform-status panel shows the connection state of each integration, never values. `.env*` files are ignored, and `.env.example` documents every variable.
- **Input validation.** Request bodies, the queue message (strict, versioned), agent output, and environment variables are validated with Zod. Pathnames are validated against a strict pattern, which also prevents path traversal. Display names are sanitized.
- **Safe PDF processing.** Bytes are size-bounded, signature- and EOF-checked, read for at most 150 pages, and never rendered. Text extraction evaluates no font programs.
- **Prompt injection.** There are five layers:
  - the summarizer has no tools
  - the document text is fenced, and fence-closing sequences are neutralized
  - the instructions classify that content as data
  - the output must match a schema, and suspected injection is flagged and shown in the UI
  - deterministic validation runs after the model
- **Idempotency.** There are three layers: publish dedup keys, lease-guarded claims and completion, and generation fencing (section 7).
- **Error handling.** Errors are typed (`DocumentProcessingError`, `InputValidationError`, `ConfigurationError`). API responses carry a stable code and never a stack trace. Logs are structured JSON with identifiers only, never document text. The routes have error boundaries.
- **Headers.** `nosniff`, `strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`, a restrictive `Permissions-Policy`, and no `X-Powered-By`.
- **Cost guards.** There is a per-document token and cost budget. AI Gateway reporting is cached. The tag set is deliberately small, because each tag is a billed Custom Reporting write.
- **Abuse limits.** Uploads are capped at 20 MB, PDF only, through short-lived scoped tokens. There is no per-caller rate limiting, so deployed demos should set `APP_ACCESS_KEY` and/or Vercel Deployment Protection (or add rate limiting, for example with Vercel Firewall rules) before sharing a public URL.

## 11. Design and UI/UX decisions

- **Navigation.** A persistent sidebar names each experience with a one-line purpose. Below `lg`, a top bar opens a navigation drawer. The sidebar ends with a **Platform status** panel showing which integrations are connected, using a local fallback, or not configured.
- **Design system.**
  - It extends the template's shadcn/ui and Tailwind 4 tokens instead of adding a new UI framework.
  - It adds status tokens (success, warning, danger, info), each always paired with an icon and a label.
  - It adds a validated chart palette with separately validated dark-mode steps.
  - New primitives: `Card`, `Badge`, `Table`, `Sheet`, `SegmentedControl` (radio semantics, arrow keys), `Stat`, `EmptyState`, `SourceNotice`, `Skeleton`.
- **Chat.**
  - An in-flow header shows the agent's identity and live status, plus a copyable session ID.
  - Agent messages carry an identity row; user messages are right-aligned bubbles.
  - Tool, skill, and subagent steps stay visible through the existing trace components.
  - The empty state offers scenario cards labeled by capability (reasoning, tool call, skill, subagent, orchestration, session memory), and the conversation view offers follow-up suggestions.
- **Dashboards.**
  - One filter row sits above everything it scopes.
  - Charts have legends and direct values.
  - Every chart has a table view, the accessible exact-value equivalent.
  - Tooltips work by keyboard as well as by hover.
- **Accessibility.**
  - Muted text was raised to WCAG AA contrast (it was below 4.5:1).
  - There is a skip link, `aria-current` navigation, ARIA live regions for status and progress, labeled progress bars, and focus rings on every control.
  - `prefers-reduced-motion` is honored.
- **Correctness fixes found during visual review:**
  - The template's unlayered `button { font: inherit }` silently overrode Tailwind's text-size utilities. It moved into `@layer base`.
  - Axis ticks now use a nice-step scale, so count charts never show duplicated or fractional ticks.
  - Two vendored components (AI Elements) used render-phase ref access and setState-in-effect. They were fixed with React's recommended patterns.
- **Responsive design.** Verified at 1440 px (light and dark) and at 390 px mobile.

## 12. Deployment and configuration

**Required Vercel resources** (none were created as part of this work; provisioning needs account authorization):

1. **Postgres.** For example, Neon from the Vercel Marketplace, which injects `DATABASE_URL`. Migrations run automatically on first use, or explicitly with `npm run db:migrate`. They run in a single transaction under a transaction-scoped advisory lock, so they're safe behind Neon's pooled (PgBouncer transaction-mode) connection string.
2. **Blob store with access `private`,** connected to the project for Production, Preview, and Development so that `vercel env pull` works locally. OIDC connections supply `BLOB_STORE_ID` and `BLOB_WEBHOOK_PUBLIC_KEY`; `BLOB_READ_WRITE_TOKEN` is optional.
3. **Vercel Queues** (beta) on the team. The trigger is part of the build output from `vercel.ts`.
4. **AI Gateway.** The deployment authenticates with OIDC, so no key is needed. Custom Reporting needs Pro or Enterprise.
5. **Tracing sampling rule** for Agent Runs and custom spans on existing projects (Settings → Tracing → 100%).
6. **Deployment Protection** is recommended for internal demos. `vercelOidc()` covers internal calls, and `VERCEL_AUTOMATION_BYPASS_SECRET` is supported if needed.

**Environment variables:** see [`.env.example`](../.env.example). Required: `DATABASE_URL`. Platform-provided: `VERCEL_OIDC_TOKEN`, `BLOB_STORE_ID`, `BLOB_WEBHOOK_PUBLIC_KEY`. Optional: `BLOB_READ_WRITE_TOKEN`, `AI_GATEWAY_API_KEY`, `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID`, `VERCEL_TEAM_SLUG`, `VERCEL_PROJECT_NAME`, `APP_ACCESS_KEY`, and the `DOCUMENT_*` limits and queue settings.

**Deploy:** `eve link` then `eve deploy`. `eve deploy` deploys to production and was **not** run as part of this work.

**Local development:**

```bash
npm install
npm run db:up && export DATABASE_URL=postgres://postgres:postgres@localhost:54329/it_support_agent
npx vercel link && npx vercel env pull   # AI Gateway OIDC token (and Blob, if connected)
npm run dev:all                          # vercel dev --local: web + both agents
```

Without `vercel link`, `vercel dev` still serves all three services. However, the IT support agent's default sandbox is a Vercel Sandbox under `vercel dev` and can't be prepared without the project's OIDC token, and model calls can't authenticate.

## 13. Testing and validation

All results below come from this environment: macOS, Node.js 24.22.3, local PostgreSQL 14.18, and Vercel CLI 69.4.0.

| Check | Command | Result |
| --- | --- | --- |
| TypeScript (agents, core, tests, scripts, web) | `npm run typecheck` | ✅ Pass |
| ESLint | `npm run lint` | ✅ 0 findings |
| Unit tests | `npm test` | ✅ 80/80 |
| Integration tests (real Postgres) | `npm run test:integration` | ✅ 19/19 |
| eve workspace build + per-agent builds | `npm run build`, `eve build` in each member | ✅ Pass (10.9 MB per agent bundle) |
| Next.js production build | `npm run build:web` | ✅ Pass; all platform routes dynamic |
| eve evals, IT support (6 scenarios) | `npm run eval:it-support` | ⚠️ Executed; **blocked**: each run fails at its first model call with `MODEL_CALL_FAILED`, "AI Gateway received no credentials" |
| eve evals, document agent (2) | `npm run eval:documents` | ⚠️ Executed; **blocked** for the same reason |

**Unit coverage (80):**

- PDF signature, EOF, and size validation; real extraction from generated PDFs (multi-page, page limit, blank, and corrupt files); normalization and bounding
- The queue message contract (strict, versioned, no content); retry backoff and `@vercel/queue` directives; the emitted trigger
- Prompt fencing and injection neutralization; summary normalization and schema
- Principal resolution and constant-time comparison; pathname validation and traversal
- Environment and driver resolution, including the `vercel dev` cases
- Telemetry event mapping (gateway cost as a string, control calls skipped, failures)
- Time-range bucketing; demo-data determinism and internal consistency
- The AI Gateway reporting client (unconfigured, 403, query shape, caching); deployment summaries and dashboard links
- The simulated status tool, including the preserved SQL Server values
- The full document service with in-memory fakes:
  - registration
  - rejecting non-PDF content (the file is deleted)
  - cross-workspace pathnames
  - publish failure and recovery
  - success
  - duplicate delivery
  - a held lease
  - lease takeover
  - transient retry then success
  - budget exhaustion
  - stale generation
  - permanent failure
  - malformed messages

**Integration coverage (19, real Postgres):**

- Migrations are idempotent and lock-protected.
- Sequence numbers are assigned in order.
- Registration deduplicates.
- 8 concurrent claims produce exactly 1 winner.
- Completion is guarded by the lease owner, and leases can be taken over after expiry.
- Retry and failure transitions, recovery, and generation fencing work.
- Recovery rules and per-generation resets are enforced; queue wait is never negative.
- Workspace scoping holds.
- Pipeline metrics are correct.
- Telemetry upserts work in both arrival orders.
- Agent, model, and tool aggregations and run detail are correct.
- eve's session-level failure semantics are counted.
- End-to-end processing with local storage and a real PDF works, including concurrent duplicate deliveries and retry history.

**Manual end-to-end verification** (`vercel dev --local`, all three services):

- All pages return 200 and the agents' `/health` endpoints are ready.
- Uploads are rejected as designed: a non-PDF gets 415 `NOT_A_PDF`, and a foreign-workspace pathname gets 400.
- A real PDF went through each stage in order:
  1. stored, registered, and published
  2. delivered and claimed
  3. extracted (2 pages, 457 characters)
  4. sent to the eve document agent over its OIDC/localDev-protected API
  5. stopped at the model by the credential blocker, then scheduled for retry with backoff (15 s → 30 s → 60 s → 120 s)
- A stalled document was detected and recovered through the UI drawer, producing generation 2.
- eve instrumentation wrote sessions, turns, and failed model calls to Postgres from the agent services' runtime, and the live dashboard rendered them.
- The visual review covered desktop light, desktop dark, and mobile.

**Requires deployed or credentialed infrastructure (not executed here):**

- All model-dependent behavior: the six support scenarios, summary quality, and injection handling.
- Real Vercel Blob upload and reads, and the upload-completed webhook.
- Real Vercel Queues delivery, platform retries, and `maxConcurrency` scaling.
- The AI Gateway Custom Reporting response.
- Deployment build activity.
- Agent Runs traces.
- Session persistence across a browser refresh against a working model. It is covered by `session-persistence.eval.ts`; the chat's resume path is unchanged from the template.

To run the credentialed checks: `npx vercel link && npx vercel env pull && npm run eval`. Against a preview deployment: `cd agents/it-support && npx eve eval --url https://<preview>/eve/it-support`.

## 14. Demo walkthrough

The full script with timings and talking points is in [DEMO_WALKTHROUGH.md](DEMO_WALKTHROUGH.md). In outline:

1. **Open the app.** Show the sidebar, the three experiences, and the Platform status panel.
2. **IT Support.** Run "Retrieve the operational status of our SQL Server." Point out the `get_system_status` step and that the data is labeled simulated. Then run the multi-step orchestration scenario: tool, skill, `database-specialist` delegation, and escalation.
3. **Inspect execution.** Open Observability → Recent runs → Inspect: the timeline of turns, model calls, tools, and the delegated session. Then Agent Runs in Vercel for full traces.
4. **Observability.** Walk the source badges. Toggle Demo data for a populated view, then explain how live, AI Gateway, REST, demo, and dashboard-only metrics differ.
5. **Upload a PDF.** Show the drag-and-drop upload with progress, the private Blob storage, and the server-side signature check (try a renamed `.txt`).
6. **Watch queue processing.** Follow the document through uploaded → queued → processing → completed in the lifecycle strip and the drawer's event timeline: delivery number, extraction, agent session.
7. **Inspect the summary.** Show the structured fields, tokens and cost, Open PDF (the authorized private read), and the injection flag with a crafted PDF.
8. **Scaling and telemetry.** Explain at-least-once delivery and approximate order versus the sequence-based history, `maxConcurrency` versus active jobs, Fluid compute scaling, and the Queues tab and Agent Runs in the dashboard.

## 15. Limitations and future improvements

**Depends on account configuration:**

- AI Gateway credentials: the evals and every model-dependent path.
- A private Blob store, Postgres, and Queues on the project.
- A tracing sampling rule for Agent Runs and custom spans.
- A Pro or Enterprise plan for Custom Reporting.
- Observability Plus for programmatic platform metrics.

**Platform limits documented here:**

- Vercel Queues is in beta, offers no FIFO guarantee, and exposes no instance count or backlog API.
- `vercel dev` can't register queue triggers on service-hosted functions; the app uses a local dispatcher instead.
- Several metrics are available only in the dashboard.
- Custom Reporting has daily granularity, delays of a few minutes, and is billed per query.

**Known gaps and next steps:**

1. **Identity.** Replace the shared access key with Sign in with Vercel or an IdP for per-user workspaces and audit trails.
2. **Rate limiting.** Add per-caller limits on uploads and agent turns (for example Vercel Firewall rate-limit rules) for public deployments.
3. **Strict ordering.** If needed, add a per-workspace ordering gate in the claim step.
4. **OCR.** Scanned PDFs currently fail with `NO_EXTRACTABLE_TEXT`.
5. **Metrics at scale.** Pre-aggregate telemetry in rollup tables; queries currently aggregate raw rows, which is fine for demo volumes. Retention policies for `document_events`, telemetry, and Blob objects (`ttlDays`).
6. **Exports.** Trace and log Drains to an external APM; alerts on retry depth and failure rate.
7. **Delivery tests.** Contract tests against a deployed preview: Blob, Queues, and evals run in CI with `EVE_EVAL_OIDC_TOKEN`.
8. **Unverified behaviors.** The document agent's model choice and the summary length limits should be tuned with eval data once credentials are available.
9. **Runtime version.** `package.json` declares Node.js 26.x; local verification ran on Node.js 24.22.3.
