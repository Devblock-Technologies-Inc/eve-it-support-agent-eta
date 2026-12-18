import { withEve } from "eve/vercel";
import {
  DOCUMENT_CONSUMER_FUNCTION,
  documentQueueTrigger,
  getDocumentQueueSettings,
} from "./core/queue/config";

const queue = getDocumentQueueSettings();

// `vercel dev` (Vercel CLI 69) rejects queue triggers on service-hosted functions
// (DEV_QUEUE_FUNCTION_UNSUPPORTED: "not supported locally yet"). Locally, the app delivers
// queue messages through its in-process development dispatcher instead (see
// core/queue/publisher.ts), so the trigger is only emitted for real builds.
const isLocalDev = process.env.__VERCEL_DEV_RUNNING === "1";

// The Next.js web service. With Vercel Services, function settings (including queue
// triggers) live inside the service, keyed relative to the service root.
const web = {
  framework: "nextjs",
  root: "apps/web",
  buildCommand: "node ../../node_modules/next/dist/bin/next build",
  ...(isLocalDev
    ? {}
    : {
        functions: {
          [DOCUMENT_CONSUMER_FUNCTION]: {
            maxDuration: queue.maxDurationSeconds,
            experimentalTriggers: [documentQueueTrigger(queue)],
          },
        },
      }),
};

// withEve adds every eve workspace member (agents/it-support, agents/document-summarizer)
// as its own service, mounted at /eve/<name>/v1/*.
export default await withEve({
  services: { web },
  routes: [{ src: "^(.*)$", destination: { type: "service", service: "web" } }],
});
