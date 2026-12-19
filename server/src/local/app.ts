import type { RuntimeConfig } from "@ocrecipe/shared";
import { createApp } from "../app.js";
import { RecipeImageProposalService } from "../services/recipe-image-proposal-service.js";
import { RecipeSearchSyncService } from "../services/recipe-search-sync-service.js";
import { InMemoryRecipeImageService } from "../test/blob-contract-fake.js";
import { InMemoryRecipeRepository } from "../test/in-memory-recipe-repository.js";
import { InMemoryRecipeSearchIndexRepository } from "../test/in-memory-recipe-search-index-repository.js";

/**
 * Creates an isolated, ephemeral upload simulation using the real API routes.
 * Requires local fixture authentication outside production; no Azure clients
 * are created, and every image yields the same explicitly labeled sample.
 */
export function createLocalApp(config: RuntimeConfig) {
  if (
    config.runtimeHost !== "local" ||
    config.nodeEnvironment === "production" ||
    config.localAuth.mode !== "fixture"
  ) {
    throw new Error(
      "Local recipe simulation requires non-production local fixture authentication."
    );
  }

  const recipeRepository = new InMemoryRecipeRepository();
  const searchIndexRepository = new InMemoryRecipeSearchIndexRepository();
  const proposalService = new RecipeImageProposalService({
    deployment: "local-simulation",
    parse: () => Promise.resolve({
      kind: "succeeded",
      proposal: {
        title: "Local sample garden soup",
        description:
          "Simulated recipe for local testing. This sample was not extracted from your image.",
        ingredients: ["2 carrots, chopped", "4 tomatoes, chopped", "500 ml vegetable stock"],
        instructions: [
          "Combine the vegetables and stock in a saucepan.",
          "Simmer for 25 minutes, until tender."
        ],
        categories: ["Soup"],
        tags: ["local-simulation"],
        servings: 2,
        timing: { prepMinutes: 10, cookMinutes: 25, totalMinutes: 35 }
      },
      provenance: {
        provider: "azure-openai",
        status: "succeeded",
        deployment: "local-simulation",
        modelVersion: "local-fixture-v1"
      }
    })
  });

  return createApp({
    config,
    expectedTenantId: config.localAuth.user.tenantId,
    recipeRepository,
    imageService: new InMemoryRecipeImageService(undefined, {
      maximumBytes: config.imageMaxBytes
    }),
    proposalService,
    searchIndexRepository,
    searchSyncPort: new RecipeSearchSyncService(
      recipeRepository,
      searchIndexRepository,
      {
        maxAttempts: config.searchSyncMaxAttempts,
        windowMinutes: config.searchSyncWindowMinutes
      }
    )
  });
}
