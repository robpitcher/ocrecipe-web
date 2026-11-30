import { AzureCliCredential } from "@azure/identity";
import { SearchIndexClient } from "@azure/search-documents";
import { setTimeout } from "node:timers/promises";

import { createRecipeSearchIndex } from "./azure/search-schema.mjs";

const client = new SearchIndexClient(process.argv[2], new AzureCliCredential(), {
  retryOptions: { maxRetries: 0 }
});
for (let attempt = 1; attempt <= 20; attempt += 1) {
  try {
    await client.createOrUpdateIndex(createRecipeSearchIndex());
    break;
  } catch (error) {
    if (
      attempt === 20 ||
      ![403, 408, 409, 429, 500, 502, 503, 504].includes(error.statusCode)
    ) {
      throw error;
    }
    await setTimeout(30_000);
  }
}
