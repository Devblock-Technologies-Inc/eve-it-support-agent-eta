# IT Ops Console — AI support on Vercel and eve

An enterprise IT operations demo built on [eve](https://eve.dev) and the Vercel platform:

- **IT Support** — a conversational triage agent with tools, a skill, a database specialist subagent, multi-step orchestration, and durable sessions.
- **Observability** — agent runs, model usage and AI Gateway spend, tool execution, the document pipeline, and Vercel infrastructure, with every number labeled by its source.
- **Document Processing** — PDFs uploaded to private Vercel Blob, processed asynchronously through Vercel Queues, and summarized by a dedicated eve agent.

Architecture, Vercel services, security, and test results: [docs/ARCHITECTURE_AND_VERCEL_PLATFORM_GUIDE.md](docs/ARCHITECTURE_AND_VERCEL_PLATFORM_GUIDE.md).
Live demo script: [docs/DEMO_WALKTHROUGH.md](docs/DEMO_WALKTHROUGH.md).

## Repository layout

```text
agents/
  it-support/            eve workspace member: the IT support agent (/eve/it-support/v1)
    agent/               instructions, tools, skills, subagents, channel, instrumentation
    evals/               regression evals for the six support scenarios
  document-summarizer/   eve workspace member: server-only summarization agent (/eve/document-summarizer/v1)
apps/web/                Next.js 16 App Router app (UI, route handlers, queue consumer)
core/                    framework-free domain and infrastructure code shared by the app and agents
tests/                   Vitest unit and Postgres integration tests
docs/                    architecture guide and demo walkthrough
vercel.ts                Vercel Services graph (web + both agents) and the queue trigger
```

## Run locally

Prerequisites: Node.js 24 or 26, npm, Docker (or any Postgres 14+), and the Vercel CLI (used through `npx`).

```bash
npm install
npm run db:up                                   # local Postgres on port 54329
export DATABASE_URL=postgres://postgres:postgres@localhost:54329/it_support_agent

# Model calls go through AI Gateway. Link the project to pull an OIDC token (and,
# if the project has them, Blob credentials) into .env.local:
npx vercel link && npx vercel env pull
# …or set AI_GATEWAY_API_KEY instead.

npm run dev:all                                 # web + both agents via `vercel dev --local`
```

Without Blob credentials, uploads use a local-filesystem fallback, and queue messages use an in-process dispatcher, because `vercel dev` can't register queue triggers on service-hosted functions yet. The sidebar's **Platform status** panel shows which integrations are live and which are using a fallback. Copy [.env.example](.env.example) for every supported variable.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev:all` | Full service graph locally (`vercel dev --local`) |
| `npm run dev` | IT support agent in the eve terminal UI |
| `npm run dev:web` | Next.js app only |
| `npm run typecheck` | TypeScript for the agents, core, tests, and the web app |
| `npm run lint` | ESLint (Next.js core web vitals + TypeScript rules) |
| `npm test` | Unit tests |
| `npm run test:integration` | Postgres integration tests (needs `TEST_DATABASE_URL` ending in `_test`) |
| `npm run eval` | eve evals for both agents (needs AI Gateway credentials) |
| `npm run db:migrate` | Apply schema migrations to `DATABASE_URL` |
| `npm run build` / `npm run build:web` | eve workspace build / Next.js production build |
| `npm run check` | Typecheck, lint, unit tests, and both builds |

## Deploy

Provision a **private** Blob store, a Postgres database (for example Neon from the Vercel Marketplace), Vercel Queues (beta), and AI Gateway access on the project, then deploy with `eve deploy`. Details are in section 12 of the architecture guide.
