import { fileURLToPath } from "node:url";
import express, { type RequestHandler } from "express";
import {
  clientAuthenticatedUserSchema,
  type RuntimeConfig
} from "@ocrecipe/shared";
import type { AppDependencies } from "./app-dependencies.js";
import { safeErrorRequestHandler } from "./api/errors.js";
import { createRecipeRouter } from "./api/recipe-router.js";
import { requestIdMiddleware } from "./api/request-context.js";
import {
  createAuthenticationMiddleware,
  createOptionalAuthenticationMiddleware,
  getOptionalAuthenticatedUser
} from "./auth.js";

export interface CreateAppOptions {
  readonly config: RuntimeConfig;
  readonly dependencies?: AppDependencies;
  readonly expectedTenantId?: string;
  readonly recipeRepository?: AppDependencies["recipeRepository"];
  readonly imageService?: AppDependencies["imageService"];
  readonly proposalService?: AppDependencies["proposalService"];
  readonly publishIdempotencyStore?: AppDependencies["publishIdempotencyStore"];
  readonly searchIndexRepository?: AppDependencies["searchIndexRepository"];
  readonly searchSyncPort?: AppDependencies["searchSyncPort"];
  readonly webRoot?: string;
}

const healthHandler: RequestHandler = (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.status(200).json({
    configuration: "valid",
    status: "ok"
  });
};

const sessionHandler: RequestHandler = (request, response) => {
  const user = getOptionalAuthenticatedUser(request);

  response.setHeader("Cache-Control", "no-store");
  response.status(200).json({
    user:
      user === undefined
        ? null
        : clientAuthenticatedUserSchema.parse({
            objectId: user.objectId,
            displayName: user.displayName
          })
  });
};

function createConfigurationHandler(config: RuntimeConfig): RequestHandler {
  return (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.status(200).json({
      environment: config.nodeEnvironment,
      limits: {
        browsePageSize: config.browsePageSize,
        browsePageSizeMax: config.browsePageSizeMax,
        deployReadinessTimeoutMinutes: config.deployReadinessTimeoutMinutes,
        draftRetentionDays: config.draftRetentionDays,
        imageMaxBytes: config.imageMaxBytes,
        recipeProposalTimeoutSeconds:
          config.recipeProposalTimeoutSeconds,
        rbacPropagationWaitMinutes: config.rbacPropagationWaitMinutes,
        searchSyncMaxAttempts: config.searchSyncMaxAttempts,
        searchSyncWindowMinutes: config.searchSyncWindowMinutes
      },
      status: "valid"
    });
  };
}

export function createApp(options: CreateAppOptions) {
  const app = express();
  const recipeRepository =
    options.dependencies?.recipeRepository ?? options.recipeRepository;
  const publishIdempotencyStore =
    options.dependencies?.publishIdempotencyStore ??
    options.publishIdempotencyStore;
  const imageService =
    options.dependencies?.imageService ?? options.imageService;
  const proposalService =
    options.dependencies?.proposalService ??
    options.proposalService;
  const searchSyncPort =
    options.dependencies?.searchSyncPort ?? options.searchSyncPort;
  const searchIndexRepository =
    options.dependencies?.searchIndexRepository ??
    options.searchIndexRepository;
  const requireAuthentication = createAuthenticationMiddleware(
    options.config,
    options.expectedTenantId
  );
  const allowOptionalAuthentication =
    createOptionalAuthenticationMiddleware(
      options.config,
      options.expectedTenantId
    );
  const configurationHandler = createConfigurationHandler(options.config);
  const webRoot =
    options.webRoot ??
    fileURLToPath(new URL("../../web/dist/", import.meta.url));

  app.disable("x-powered-by");
  app.use(requestIdMiddleware);
  app.get("/health", healthHandler);
  app.get("/health/config", configurationHandler);
  app.get("/api/config/validate", configurationHandler);
  app.get(
    "/api/auth/session",
    allowOptionalAuthentication,
    sessionHandler
  );
  app.use(
    "/api",
    createRecipeRouter({
      config: options.config,
      ...(options.expectedTenantId === undefined
        ? {}
        : { expectedTenantId: options.expectedTenantId }),
      allowOptionalAuthentication,
      requireAuthentication,
      ...(imageService === undefined ? {} : { imageService }),
      ...(proposalService === undefined
        ? {}
        : { proposalService }),
      ...(recipeRepository === undefined ? {} : { recipeRepository }),
      ...(publishIdempotencyStore === undefined
        ? {}
        : { publishIdempotencyStore }),
      ...(searchIndexRepository === undefined
        ? {}
        : { searchIndexRepository }),
      ...(searchSyncPort === undefined ? {} : { searchSyncPort })
    })
  );

  if (options.config.nodeEnvironment === "production") {
    app.use(express.static(webRoot));
    app.use((request, response, next) => {
      const servesApi =
        request.path === "/health" ||
        request.path.startsWith("/health/") ||
        request.path.startsWith("/api/");

      if (request.method !== "GET" || servesApi) {
        next();
        return;
      }

      response.sendFile("index.html", { root: webRoot }, (error) => {
        if (error) {
          next(error);
        }
      });
    });
  }

  app.use(safeErrorRequestHandler);

  return app;
}
