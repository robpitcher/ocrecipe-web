import { once } from "node:events";
import type { Server } from "node:http";
import type { Express } from "express";
import {
  environmentVariableNames,
  parseRuntimeConfig,
  type AuthenticatedUser
} from "@ocrecipe/shared";
import {
  createApp,
  type CreateAppOptions
} from "../app.js";

export const localAuthenticatedUser: AuthenticatedUser = Object.freeze({
  objectId: "11111111-1111-4111-8111-111111111111",
  tenantId: "22222222-2222-4222-8222-222222222222",
  displayName: "Local Test User",
  principalName: "local.user@example.test"
});

export function createLocalAuthEnvironment(
  user: AuthenticatedUser,
  nodeEnvironment: "development" | "test" = "test"
): Record<string, string> {
  return {
    NODE_ENV: nodeEnvironment,
    [environmentVariableNames.localAuthMode]: "fixture",
    [environmentVariableNames.localAuthObjectId]: user.objectId,
    [environmentVariableNames.localAuthTenantId]: user.tenantId,
    [environmentVariableNames.localAuthDisplayName]: user.displayName,
    [environmentVariableNames.localAuthPrincipalName]: user.principalName
  };
}

export function createLocalAuthTestApp(options: {
  readonly user: AuthenticatedUser;
  readonly nodeEnvironment?: "development" | "test";
  readonly dependencies?: CreateAppOptions["dependencies"];
  readonly imageService?: CreateAppOptions["imageService"];
  readonly proposalService?: CreateAppOptions["proposalService"];
  readonly publishIdempotencyStore?: CreateAppOptions["publishIdempotencyStore"];
  readonly recipeRepository?: CreateAppOptions["recipeRepository"];
  readonly searchIndexRepository?: CreateAppOptions["searchIndexRepository"];
  readonly searchSyncPort?: CreateAppOptions["searchSyncPort"];
  readonly webRoot?: string;
}): Express {
  const config = parseRuntimeConfig(
    createLocalAuthEnvironment(
      options.user,
      options.nodeEnvironment ?? "test"
    )
  );

  return createApp({
    config,
    ...(options.dependencies === undefined
      ? {}
      : { dependencies: options.dependencies }),
    ...(options.imageService === undefined
      ? {}
      : { imageService: options.imageService }),
    ...(options.proposalService === undefined
      ? {}
      : { proposalService: options.proposalService }),
    ...(options.publishIdempotencyStore === undefined
      ? {}
      : {
          publishIdempotencyStore: options.publishIdempotencyStore
        }),
    ...(options.recipeRepository === undefined
      ? {}
      : { recipeRepository: options.recipeRepository }),
    ...(options.searchIndexRepository === undefined
      ? {}
      : {
          searchIndexRepository:
            options.searchIndexRepository
        }),
    ...(options.searchSyncPort === undefined
      ? {}
      : { searchSyncPort: options.searchSyncPort }),
    ...(options.webRoot === undefined ? {} : { webRoot: options.webRoot })
  });
}

export interface RunningTestServer {
  readonly origin: string;
  readonly server: Server;
  readonly close: () => Promise<void>;
}

export async function startTestServer(
  app: Express
): Promise<RunningTestServer> {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("The test server did not bind to a TCP port.");
  }

  const port = address.port;

  return {
    origin: `http://127.0.0.1:${port}`,
    server,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      })
  };
}

export function createEasyAuthHeaders(
  user: AuthenticatedUser
): Record<string, string> {
  const principal = {
    auth_typ: "aad",
    claims: [
      {
        typ: "http://schemas.microsoft.com/identity/claims/objectidentifier",
        val: user.objectId
      },
      {
        typ: "http://schemas.microsoft.com/identity/claims/tenantid",
        val: user.tenantId
      },
      {
        typ: "name",
        val: user.displayName
      },
      {
        typ: "preferred_username",
        val: user.principalName
      }
    ],
    name_typ: "preferred_username",
    role_typ: "roles"
  };

  return {
    "X-MS-CLIENT-PRINCIPAL": Buffer.from(
      JSON.stringify(principal)
    ).toString("base64"),
    "X-MS-CLIENT-PRINCIPAL-ID": user.objectId,
    "X-MS-CLIENT-PRINCIPAL-NAME": user.principalName
  };
}
