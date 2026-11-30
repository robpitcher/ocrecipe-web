import { fileURLToPath } from "node:url";
import { parseRuntimeConfig } from "@ocrecipe/shared";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { LocalAuthenticationConfigurationError } from "./auth.js";
import {
  createEasyAuthHeaders,
  createLocalAuthEnvironment,
  createLocalAuthTestApp,
  localAuthenticatedUser,
  startTestServer
} from "./test/server-fixtures.js";
import {
  expectAuthenticatedSessionContract,
  expectUnauthenticatedContract
} from "./test/supertest-contracts.js";

describe("server foundation", () => {
  it("reports process health and valid configuration", async () => {
    const app = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "test" })
    });

    const healthResponse = await request(app).get("/health");
    const configurationResponse = await request(app).get(
      "/api/config/validate"
    );

    expect(healthResponse.status).toBe(200);
    expect(healthResponse.body).toEqual({
      configuration: "valid",
      status: "ok"
    });
    expect(configurationResponse.status).toBe(200);
    expect(configurationResponse.body).toMatchObject({
      environment: "test",
      limits: {
        browsePageSize: 24,
        browsePageSizeMax: 100,
        deployReadinessTimeoutMinutes: 15,
        draftRetentionDays: 30,
        imageMaxBytes: 10 * 1024 * 1024,
        recipeProposalTimeoutSeconds: 30,
        rbacPropagationWaitMinutes: 10,
        searchSyncMaxAttempts: 10,
        searchSyncWindowMinutes: 30
      },
      status: "valid"
    });
  });

  it("serves the web entry point and SPA fallback in production", async () => {
    const app = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "production" }),
      webRoot: fileURLToPath(new URL("../../web/", import.meta.url))
    });

    const response = await request(app).get("/recipes/example");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.text).toContain("<title>OCRecipe</title>");
  });

  it("exercises the reusable ephemeral server fixture with an injected user", async () => {
    const app = createLocalAuthTestApp({
      user: localAuthenticatedUser
    });
    const running = await startTestServer(app);

    try {
      const response = await fetch(`${running.origin}/api/auth/session`);
      const body: unknown = await response.json();

      expect(response.status).toBe(200);
      expect(body).toEqual({
        user: {
          objectId: localAuthenticatedUser.objectId,
          displayName: localAuthenticatedUser.displayName
        }
      });
    } finally {
      await running.close();
    }
  });
});

describe("authentication identity", () => {
  it("uses only the explicit local fixture even when a request carries other identity", async () => {
    const injectedUser = localAuthenticatedUser;
    const requestUser = {
      ...injectedUser,
      objectId: "33333333-3333-4333-8333-333333333333",
      displayName: "Request-Supplied User",
      principalName: "request.user@example.test"
    };
    const app = createLocalAuthTestApp({ user: injectedUser });

    const response = await request(app)
      .get("/api/auth/session")
      .set(createEasyAuthHeaders(requestUser))
      .set("X-Ocrecipe-Local-User", "request.user@example.test");

    expectAuthenticatedSessionContract(response, injectedUser);
  });

  it("returns an explicit anonymous session when local injection is off", async () => {
    const app = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "test" })
    });

    const response = await request(app).get("/api/auth/session");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ user: null });
  });

  it("accepts a valid Easy Auth principal in production", async () => {
    const app = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "production" })
    });

    const response = await request(app)
      .get("/api/auth/session")
      .set(createEasyAuthHeaders(localAuthenticatedUser));

    expectAuthenticatedSessionContract(response, localAuthenticatedUser);
  });

  it("accepts a supported Easy Auth name claim when another differs", async () => {
    const app = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "production" })
    });
    const principal = createEasyAuthHeaders(localAuthenticatedUser);
    const encodedPrincipal = principal["X-MS-CLIENT-PRINCIPAL"];
    if (encodedPrincipal === undefined) {
      throw new Error("Expected an encoded Easy Auth principal.");
    }
    const decoded = JSON.parse(
      Buffer.from(encodedPrincipal, "base64").toString("utf8")
    ) as unknown;
    if (
      typeof decoded !== "object" ||
      decoded === null ||
      !("claims" in decoded) ||
      !Array.isArray(decoded.claims)
    ) {
      throw new Error("Expected an Easy Auth claims collection.");
    }
    decoded.claims.push({
      typ: "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
      val: "alternate@example.test"
    });
    principal["X-MS-CLIENT-PRINCIPAL"] =
      Buffer.from(JSON.stringify(decoded), "utf8").toString("base64");

    const response = await request(app)
      .get("/api/auth/session")
      .set(principal);

    expectAuthenticatedSessionContract(response, localAuthenticatedUser);
  });

  it("rejects production local-auth bypass headers and malformed principals", async () => {
    const app = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "production" })
    });

    const bypassResponse = await request(app)
      .get("/api/drafts")
      .set("X-Ocrecipe-Local-User", localAuthenticatedUser.principalName);
    const malformedResponse = await request(app)
      .get("/api/drafts")
      .set("X-MS-CLIENT-PRINCIPAL-ID", localAuthenticatedUser.objectId)
      .set(
        "X-MS-CLIENT-PRINCIPAL-NAME",
        localAuthenticatedUser.principalName
      )
      .set("X-MS-CLIENT-PRINCIPAL", "not base64");

    expectUnauthenticatedContract(bypassResponse);
    expectUnauthenticatedContract(malformedResponse);
  });

  it("defensively rejects a fixture configuration in production", () => {
    const fixtureConfig = parseRuntimeConfig(
      createLocalAuthEnvironment(localAuthenticatedUser)
    );
    const bypassConfig = {
      ...fixtureConfig,
      nodeEnvironment: "production" as const
    };

    expect(() => createApp({ config: bypassConfig })).toThrow(
      LocalAuthenticationConfigurationError
    );
  });
});
