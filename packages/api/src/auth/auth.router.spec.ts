import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRouterClient, implement } from "@orpc/server";
import { appContract } from "@cove/shared";

import { RateLimitService } from "../academies/rate-limit.service.js";
import type { ORPCContext, ORPCDeps } from "../orpc/context.js";
import { createAuthRouter } from "./auth.router.js";

const bffSecret = "auth-router-spec-bff-secret";

describe("auth.me budget", () => {
  beforeEach(() => vi.stubEnv("BFF_SHARED_SECRET", bffSecret));
  afterEach(() => vi.unstubAllEnvs());

  function setup() {
    const me = vi.fn().mockResolvedValue({
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        authUserId: "00000000-0000-4000-8000-000000000002",
        email: null,
        username: "manager",
        displayName: "Manager",
        avatarUrl: null,
        imageUrl: null,
        platformRole: "USER",
        status: "ACTIVE",
        emailIsPlaceholder: false,
        memberships: [],
        applications: [],
      },
    });
    const deps = {
      authService: { me },
      rateLimitService: new RateLimitService(),
      supabaseAuthService: {
        verifyAccessToken: vi.fn().mockResolvedValue({ authUserId: "auth-1" }),
      },
    } as unknown as ORPCDeps;
    const router = createAuthRouter(
      implement(appContract).$context<ORPCContext>(),
      deps,
    );
    const caller = (headers: Record<string, string> = {}) =>
      createRouterClient(router, {
        context: {
          req: {
            headers: { authorization: "Bearer fixture-token", ...headers },
            ip: "198.51.100.7",
            socket: {},
          },
        } as never,
      });
    return {
      me,
      browser: caller(),
      server: caller({ "x-cove-bff-secret": bffSecret }),
      forged: caller({ "x-cove-bff-secret": "a-guess" }),
    };
  }

  type Caller = ReturnType<typeof setup>["browser"];

  async function call(caller: Caller, times: number) {
    for (let i = 0; i < times; i += 1) await caller.me({});
  }

  it("holds a browser calling the API directly to sixty a minute", async () => {
    const { browser } = setup();
    await call(browser, 60);
    await expect(browser.me({})).rejects.toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
    });
  });

  it("lets the web server render quick refreshes of a page full of prefetched links", async () => {
    const { server, me } = setup();
    // A render for the page and one for each link Next prefetches: twenty
    // refreshes of a page carrying twenty-five links, inside one minute.
    await call(server, 20 * 26);
    expect(me).toHaveBeenCalledTimes(520);
  });

  it("keeps the web server's renders out of the browser's budget", async () => {
    const { server, browser } = setup();
    await call(server, 100);
    await call(browser, 60);
    await expect(browser.me({})).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("still bounds a runaway render loop", async () => {
    const { server } = setup();
    await call(server, 1_200);
    await expect(server.me({})).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("holds a wrong secret to the browser's budget", async () => {
    const { forged } = setup();
    await call(forged, 60);
    await expect(forged.me({})).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});
