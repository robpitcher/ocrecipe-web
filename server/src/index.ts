import {
  formatRuntimeConfigurationError,
  parseRuntimeConfig,
  RuntimeConfigurationError
} from "@ocrecipe/shared";
import { createApp } from "./app.js";
import { createCosmosRecipeRepository } from "./repositories/cosmos-recipe-repository.js";
import {
  createAzureRecipeSearchIndexRepository,
  recipeSearchEnvironmentVariableNames
} from "./repositories/recipe-search-index-repository.js";
import { startExpiredDraftCleanup } from "./services/recipe-image-cleanup.js";
import {
  createAzureRecipeImageService,
  parseRecipeCleanupTenantId,
  recipeImageEnvironmentVariableNames
} from "./services/recipe-image-service.js";
import { RecipeImageProposalService } from "./services/recipe-image-proposal-service.js";
import {
  createAzureRecipeProposalParser,
  recipeProposalEnvironmentVariableNames
} from "./services/recipe-proposal-parser.js";
import {
  RecipeSearchSyncService,
  startRecipeSearchSyncWorker
} from "./services/recipe-search-sync-service.js";

function startServer(): void {
  let configuration;

  try {
    configuration = parseRuntimeConfig(process.env);
  } catch (error: unknown) {
    if (error instanceof RuntimeConfigurationError) {
      console.error(
        `Startup configuration is invalid: ${formatRuntimeConfigurationError(error)}`
      );
    } else {
      console.error("Startup configuration validation failed.");
    }

    process.exitCode = 1;
    return;
  }

  try {
    const recipeRepository =
      configuration.runtimeHost === "azure"
        ? createCosmosRecipeRepository({
            runtimeConfig: configuration,
            environment: process.env
          })
        : undefined;
    const hasBlobConfiguration =
      process.env[recipeImageEnvironmentVariableNames.endpoint] !==
        undefined ||
      process.env[recipeImageEnvironmentVariableNames.containerName] !==
        undefined;
    const imageService =
      configuration.runtimeHost === "azure" || hasBlobConfiguration
        ? createAzureRecipeImageService({
            runtimeConfig: configuration,
            environment: process.env
          })
        : undefined;
    const hasProposalConfiguration =
      process.env[recipeProposalEnvironmentVariableNames.endpoint] !==
        undefined ||
      process.env[
        recipeProposalEnvironmentVariableNames.deployment
      ] !== undefined;
    const usesProposalParser =
      configuration.runtimeHost === "azure" ||
      hasProposalConfiguration;
    const proposalParser =
      usesProposalParser
        ? createAzureRecipeProposalParser({
            runtimeConfig: configuration,
            environment: process.env
          })
        : undefined;
    const proposalService =
      proposalParser === undefined
        ? undefined
        : new RecipeImageProposalService(proposalParser, {
            timeoutMilliseconds:
              configuration.recipeProposalTimeoutSeconds *
              1_000
          });
    const hasSearchConfiguration =
      process.env[recipeSearchEnvironmentVariableNames.endpoint] !==
        undefined ||
      process.env[recipeSearchEnvironmentVariableNames.indexName] !==
        undefined;
    const searchIndexRepository =
      configuration.runtimeHost === "azure" || hasSearchConfiguration
        ? createAzureRecipeSearchIndexRepository({
            runtimeConfig: configuration,
            environment: process.env
          })
        : undefined;
    const searchSyncService =
      recipeRepository !== undefined &&
      searchIndexRepository !== undefined
        ? new RecipeSearchSyncService(
            recipeRepository,
            searchIndexRepository,
            {
              maxAttempts: configuration.searchSyncMaxAttempts,
              windowMinutes: configuration.searchSyncWindowMinutes
            }
          )
        : undefined;
    const expectedTenantId =
      process.env.AZURE_TENANT_ID === undefined
        ? undefined
        : parseRecipeCleanupTenantId(process.env.AZURE_TENANT_ID);
    if (
      configuration.runtimeHost === "azure" &&
      expectedTenantId === undefined
    ) {
      throw new Error("The authenticated tenant is not configured.");
    }
    const app = createApp({
      config: configuration,
      ...(expectedTenantId === undefined ? {} : { expectedTenantId }),
      ...(imageService === undefined ? {} : { imageService }),
      ...(proposalService === undefined
        ? {}
        : { proposalService }),
      ...(recipeRepository === undefined ? {} : { recipeRepository }),
      ...(searchIndexRepository === undefined
        ? {}
        : { searchIndexRepository }),
      ...(searchSyncService === undefined
        ? {}
        : { searchSyncPort: searchSyncService })
    });
    const stopCleanup =
      recipeRepository !== undefined &&
      imageService !== undefined &&
      expectedTenantId !== undefined
        ? startExpiredDraftCleanup({
            batchSize: configuration.browsePageSizeMax,
            imageService,
            recipeRepository,
            tenantId: expectedTenantId
          })
        : undefined;
    const stopSearchSync =
      searchSyncService !== undefined && expectedTenantId !== undefined
        ? startRecipeSearchSyncWorker({
            service: searchSyncService,
            tenantId: expectedTenantId
          })
        : undefined;
    const server = app.listen(configuration.port, () => {
      console.info(
        `OCRecipe server listening on configured port ${configuration.port}.`
      );
    });

    const stop = () => {
      stopCleanup?.();
      stopSearchSync?.();
      server.close();
    };

    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch {
    console.error("Recipe API startup configuration is invalid.");
    process.exitCode = 1;
  }
}

startServer();
