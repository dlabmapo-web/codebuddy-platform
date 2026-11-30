import { createAccess } from "../orpc/access.js";
import type { ORPCDeps, ORPCImplementer } from "../orpc/context.js";

// Older browsers expect an ISO date and sign out locally when it passes.
// Keep their response shape during rollout. Authentication still runs on every call.
function legacySessionDeadline() {
  return { deadline: "9999-12-31T23:59:59.999Z" };
}

export function createStudentSessionRouter(
  os: ORPCImplementer,
  deps: ORPCDeps,
) {
  const access = createAccess(os, deps);
  return {
    begin: os.studentSession.begin
      .use(access.trustedBff)
      .use(access.authenticated)
      .handler(legacySessionDeadline),
    current: os.studentSession.current
      .use(access.authenticated)
      .handler(legacySessionDeadline),
    extend: os.studentSession.extend
      .use(access.authenticated)
      .handler(legacySessionDeadline),
  };
}
