import { eveChannel } from "eve/channels/eve";
import { localDev, none, vercelOidc, type AuthFn } from "eve/channels/auth";
import { resolvePrincipal } from "../../../../core/auth/principal";

const publicDemo = none<Request>();

/**
 * Browser access, aligned with the web app's authorization boundary:
 *
 * - Without APP_ACCESS_KEY: a public demo, exactly like the original `none()` entry.
 * - With APP_ACCESS_KEY: the caller must present the same key the web app's /access page
 *   stores in an httpOnly cookie (or the `x-app-access-key` header); otherwise 401.
 *
 * For real users, replace this entry with your identity provider (Auth.js, Clerk, Sign in
 * with Vercel…).
 */
const appAccess: AuthFn<Request> = (request) => {
  const accessKey = process.env.APP_ACCESS_KEY?.trim() || undefined;
  if (accessKey === undefined) return publicDemo(request);
  const principal = resolvePrincipal(request, accessKey);
  if (principal === null) return null; // last entry: the walk ends with 401
  return {
    authenticator: "app-access-key",
    principalId: principal.id,
    principalType: "user",
    attributes: { workspaceId: principal.workspaceId },
  };
};

export default eveChannel({
  auth: [
    // Lets the eve TUI, evals, and your Vercel deployments reach the deployed agent.
    vercelOidc(),
    // Open on localhost for `eve dev` and the REPL; ignored in production.
    localDev(),
    // Browser users: public demo, or the shared access key when configured.
    appAccess,
  ],
});
