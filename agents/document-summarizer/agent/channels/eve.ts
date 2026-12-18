import { localDev, vercelOidc } from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";

/**
 * Server-to-server only. The document pipeline's queue consumer calls this agent with the
 * deployment's Vercel OIDC token; browsers and other external callers are rejected.
 * `localDev()` admits requests only on a development server.
 */
export default eveChannel({
  auth: [vercelOidc(), localDev()],
});
