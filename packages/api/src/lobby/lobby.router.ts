import { createAccess } from "../orpc/access.js";
import type { ORPCDeps, ORPCImplementer } from "../orpc/context.js";

export function createLobbyRouter(os: ORPCImplementer, deps: ORPCDeps) {
  const access = createAccess(os, deps);

  return {
    academy: os.lobby.academy
      .use(access.authenticated)
      .handler(({ context, input }) =>
        deps.lobbyService.academy(context.identity, input.academySlug)
      ),
  };
}
