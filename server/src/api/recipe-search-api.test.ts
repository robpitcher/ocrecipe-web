import {
  featuredRecipeResponseSchema,
  parseRuntimeConfig,
  recipeListResponseSchema,
  safeErrorEnvelopeSchema,
  type AuthenticatedUser,
  type PublishedRecipeServer
} from "@ocrecipe/shared";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import {
  type RecipeSearchCandidate,
  type RecipeSearchIndexQuery,
  type RecipeSearchPage
} from "../repositories/recipe-search-index-repository.js";
import type { RecipeRepositorySnapshot } from "../repositories/recipe-repository.js";
import { InMemoryRecipeSearchIndexRepository } from "../test/in-memory-recipe-search-index-repository.js";
import { InMemoryRecipeRepository } from "../test/in-memory-recipe-repository.js";
import { createLocalAuthTestApp } from "../test/server-fixtures.js";

const owner: AuthenticatedUser = Object.freeze({
  objectId: "11111111-1111-4111-8111-111111111111",
  tenantId: "22222222-2222-4222-8222-222222222222",
  displayName: "Recipe Owner",
  principalName: "owner@example.test"
});

const member: AuthenticatedUser = Object.freeze({
  objectId: "33333333-3333-4333-8333-333333333333",
  tenantId: owner.tenantId,
  displayName: "Tenant Member",
  principalName: "member@example.test"
});

const now = new Date("2026-11-25T12:00:00.000Z");

function publishInput(
  title: string,
  version: number,
  visibility: "public" | "private" = "public"
) {
  return {
    title,
    description: `${title} description.`,
    ingredients: ["1 ingredient"],
    instructions: ["Prepare recipe."],
    categories: ["Dinner"],
    tags: ["quick"],
    visibility,
    version
  };
}

it("searches published recipe notes", async () => {
  const repository = new InMemoryRecipeRepository({ now: () => now });
  const index = new InMemoryRecipeSearchIndexRepository();
  const published = await createSyncedRecipe(
    repository,
    index,
    "Family Bread"
  );
  await repository.updatePublished(
    owner,
    published.recipe.id,
    {
      ...publishInput("Family Bread", published.recipe.version),
      notes: "Best served with whipped honey butter"
    },
    published.etag
  );
  const refreshed = await repository.getPublished(owner, published.recipe.id);
  const synced = await repository.markSearchSyncSucceeded(
    { ownerObjectId: owner.objectId, tenantId: owner.tenantId },
    refreshed.recipe.id,
    refreshed.recipe.version,
    refreshed.etag,
    now
  );
  if (synced.recipe.status !== "published") {
    throw new Error("Expected published recipe.");
  }
  index.seed(synced.recipe);
  const app = createLocalAuthTestApp({
    user: member,
    recipeRepository: repository,
    searchIndexRepository: index
  });

  const response = await request(app)
    .get("/api/recipes")
    .query({ query: "honey butter" });
  const body = recipeListResponseSchema.parse(response.body);

  expect(body.items.map((item) => item.id)).toEqual([
    published.recipe.id
  ]);
});

async function createSyncedRecipe(
  repository: InMemoryRecipeRepository,
  index: InMemoryRecipeSearchIndexRepository,
  title: string,
  visibility: "public" | "private" = "public"
): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>> {
  const draft = await repository.createDraft(owner, {
    content: {
      title,
      description: "",
      ingredients: [],
      instructions: [],
      categories: ["Dinner"],
      tags: ["quick"]
    },
    ocr: {
      metadata: {
        provider: "azure-openai",
        status: "pending",
        requestedAt: now.toISOString()
      }
    }
  });
  const published = await repository.publishDraft(
    owner,
    draft.recipe.id,
    publishInput(title, draft.recipe.version, visibility),
    draft.etag
  );
  const synced = await repository.markSearchSyncSucceeded(
    {
      ownerObjectId: owner.objectId,
      tenantId: owner.tenantId
    },
    published.recipe.id,
    published.recipe.version,
    published.etag,
    now
  );
  if (synced.recipe.status !== "published") {
    throw new Error("Expected a published Search snapshot.");
  }
  index.seed(synced.recipe);
  return {
    etag: synced.etag,
    recipe: synced.recipe
  };
}

function expectSafeError(body: unknown, code: string): void {
  const result = safeErrorEnvelopeSchema.parse(body);
  expect(result.error.code).toBe(code);
}

class ForeignCandidateSearchIndex
  extends InMemoryRecipeSearchIndexRepository
{
  readonly #foreign: RecipeSearchCandidate;

  constructor(foreign: RecipeSearchCandidate) {
    super();
    this.#foreign = foreign;
  }

  override async searchPublished(
    query: RecipeSearchIndexQuery
  ): Promise<RecipeSearchPage> {
    const page = await super.searchPublished(query);
    return {
      ...page,
      candidates: [...page.candidates, this.#foreign],
      totalCount: page.totalCount + 1
    };
  }
}

class ConcurrencyTrackingRecipeRepository
  extends InMemoryRecipeRepository
{
  activeReads = 0;
  maximumReads = 0;

  override async getPublished(
    user: AuthenticatedUser,
    id: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>> {
    this.activeReads += 1;
    this.maximumReads = Math.max(this.maximumReads, this.activeReads);
    await new Promise((resolve) => setTimeout(resolve, 5));
    try {
      return await super.getPublished(user, id);
    } finally {
      this.activeReads -= 1;
    }
  }
}

describe("recipe Search query API", () => {
  it("limits anonymous Search to public recipes and owner Search to private plus public", async () => {
    const repository = new InMemoryRecipeRepository({ now: () => now });
    const index = new InMemoryRecipeSearchIndexRepository();
    const publicRecipe = await createSyncedRecipe(
      repository,
      index,
      "Public Soup",
      "public"
    );
    await createSyncedRecipe(
      repository,
      index,
      "Private Soup",
      "private"
    );
    const anonymousApp = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "test" }),
      expectedTenantId: owner.tenantId,
      recipeRepository: repository,
      searchIndexRepository: index
    });
    const ownerApp = createLocalAuthTestApp({
      user: owner,
      recipeRepository: repository,
      searchIndexRepository: index
    });

    const anonymous = await request(anonymousApp).get("/api/recipes");
    const ownerResult = await request(ownerApp).get("/api/recipes");
    const anonymousBody = recipeListResponseSchema.parse(anonymous.body);
    const ownerBody = recipeListResponseSchema.parse(ownerResult.body);

    expect(anonymous.status).toBe(200);
    expect(anonymousBody.items.map((item) => item.id)).toEqual([
      publicRecipe.recipe.id
    ]);
    expect(index.queries[0]).toMatchObject({
      tenantId: owner.tenantId
    });
    expect(index.queries[0]?.readerObjectId).toBeUndefined();
    expect(ownerBody.items.map((item) => item.title)).toEqual([
      "Private Soup",
      "Public Soup"
    ]);
    expect(index.queries[1]).toMatchObject({
      tenantId: owner.tenantId,
      readerObjectId: owner.objectId
    });
  });

  it("does not expose continuation metadata from stale private hits", async () => {
    const repository = new InMemoryRecipeRepository({ now: () => now });
    const index = new InMemoryRecipeSearchIndexRepository();
    const stale = await createSyncedRecipe(
      repository,
      index,
      "A Private Recipe",
      "public"
    );
    await createSyncedRecipe(
      repository,
      index,
      "B Public Recipe",
      "public"
    );
    await repository.updatePublished(
      owner,
      stale.recipe.id,
      publishInput("A Private Recipe", stale.recipe.version, "private"),
      stale.etag
    );
    const anonymousApp = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "test" }),
      expectedTenantId: owner.tenantId,
      recipeRepository: repository,
      searchIndexRepository: index
    });

    const response = await request(anonymousApp)
      .get("/api/recipes")
      .query({ pageSize: 1, sort: "title-asc" });
    const body = recipeListResponseSchema.parse(response.body);

    expect(body.items).toEqual([]);
    expect(body.facets).toBeUndefined();
    expect(body.pagination.totalCount).toBeUndefined();
    expect(body.pagination.hasMore).toBe(false);
    expect(
      body.pagination.nextContinuationToken
    ).toBeUndefined();
  });

  it("does not expose global metadata from an off-page stale private hit", async () => {
    const repository = new InMemoryRecipeRepository({ now: () => now });
    const index = new InMemoryRecipeSearchIndexRepository();
    const visible = await createSyncedRecipe(
      repository,
      index,
      "A Public Recipe",
      "public"
    );
    const stale = await createSyncedRecipe(
      repository,
      index,
      "Z Private Recipe",
      "public"
    );
    await repository.updatePublished(
      owner,
      stale.recipe.id,
      publishInput("Z Private Recipe", stale.recipe.version, "private"),
      stale.etag
    );
    const anonymousApp = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "test" }),
      expectedTenantId: owner.tenantId,
      recipeRepository: repository,
      searchIndexRepository: index
    });

    const response = await request(anonymousApp)
      .get("/api/recipes")
      .query({ pageSize: 1, sort: "title-asc" });
    const body = recipeListResponseSchema.parse(response.body);

    expect(body.items.map((item) => item.id)).toEqual([
      visible.recipe.id
    ]);
    expect(body.facets).toBeUndefined();
    expect(body.pagination.totalCount).toBeUndefined();
  });

  it("validates Search candidates with bounded concurrency in result order", async () => {
    const repository = new ConcurrencyTrackingRecipeRepository({
      now: () => now
    });
    const index = new InMemoryRecipeSearchIndexRepository();
    const recipes = await Promise.all(
      Array.from({ length: 12 }, (_, row) =>
        createSyncedRecipe(repository, index, `Recipe ${row}`)
      )
    );
    repository.activeReads = 0;
    repository.maximumReads = 0;
    const app = createLocalAuthTestApp({
      user: member,
      recipeRepository: repository,
      searchIndexRepository: index
    });

    const response = await request(app)
      .get("/api/recipes")
      .query({ pageSize: 12, sort: "title-asc" });
    const body = recipeListResponseSchema.parse(response.body);

    expect(response.status).toBe(200);
    expect(body.items.map((item) => item.id)).toEqual(
      recipes
        .sort((left, right) =>
          left.recipe.title.localeCompare(right.recipe.title)
        )
        .map((snapshot) => snapshot.recipe.id)
    );
    expect(repository.maximumReads).toBeGreaterThan(1);
    expect(repository.maximumReads).toBeLessThanOrEqual(8);
  });

  it("returns a client projection with Search scores, facets, and count", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => now
    });
    const index = new InMemoryRecipeSearchIndexRepository();
    await createSyncedRecipe(repository, index, "Éasy Weeknight Soup");
    await createSyncedRecipe(repository, index, "Berry Tart");
    const app = createLocalAuthTestApp({
      user: member,
      recipeRepository: repository,
      searchIndexRepository: index
    });

    const response = await request(app)
      .get("/api/recipes")
      .query({
        query: "soup",
        category: "Dinner",
        tag: "quick",
        pageSize: "24",
        sort: "relevance"
      });
    const body = recipeListResponseSchema.parse(response.body);

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe(
      "private, no-store"
    );
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      title: "Éasy Weeknight Soup",
      firstLetter: "E",
      isOwner: false,
      searchScore: 1
    });
    expect(body.items[0]).not.toHaveProperty("ingredients");
    expect(body.items[0]).not.toHaveProperty("tenantId");
    expect(body.items[0]?.image).toBeUndefined();
    expect(body.facets).toBeUndefined();
    expect(body.pagination).toMatchObject({
      pageSize: 24,
      itemCount: 1,
      hasMore: false
    });
    expect(body.pagination.totalCount).toBeUndefined();
    expect(index.queries[0]).toMatchObject({
      query: "soup",
      category: "Dinner",
      tag: "quick",
      pageSize: 24,
      sort: "relevance"
    });
  });

  it("filters stale, tombstoned, and foreign Search candidates", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => now
    });
    const foreign: RecipeSearchCandidate = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      tenantId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      updatedAt: now.toISOString(),
      score: 100
    };
    const index = new ForeignCandidateSearchIndex(foreign);
    const valid = await createSyncedRecipe(
      repository,
      index,
      "Current Recipe"
    );
    const stale = await createSyncedRecipe(
      repository,
      index,
      "Stale Recipe"
    );
    const deleted = await createSyncedRecipe(
      repository,
      index,
      "Deleted Recipe"
    );
    await repository.updatePublished(
      owner,
      stale.recipe.id,
      publishInput("Stale Recipe Revised", stale.recipe.version),
      stale.etag
    );
    await repository.tombstoneRecipe(
      owner,
      deleted.recipe.id,
      { version: deleted.recipe.version },
      deleted.etag
    );
    const app = createLocalAuthTestApp({
      user: member,
      recipeRepository: repository,
      searchIndexRepository: index
    });

    const response = await request(app).get("/api/recipes");
    const body = recipeListResponseSchema.parse(response.body);

    expect(response.status).toBe(200);
    expect(body.items.map((item) => item.id)).toEqual([
      valid.recipe.id
    ]);
    expect(body.pagination).toMatchObject({
      itemCount: 1,
      hasMore: false
    });
    expect(body.pagination.totalCount).toBeUndefined();
    expect(body.facets).toBeUndefined();
  });

  it("supports page and continuation pagination and validates all query fields", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => now
    });
    const index = new InMemoryRecipeSearchIndexRepository();
    await createSyncedRecipe(repository, index, "Alpha");
    await createSyncedRecipe(repository, index, "Bravo");
    await createSyncedRecipe(repository, index, "Charlie");
    const app = createLocalAuthTestApp({
      user: owner,
      recipeRepository: repository,
      searchIndexRepository: index
    });

    const first = await request(app).get(
      "/api/recipes?pageSize=1&sort=title-asc"
    );
    const firstBody = recipeListResponseSchema.parse(first.body);
    const token =
      firstBody.pagination.nextContinuationToken;
    expect(token).toBeDefined();
    if (token === undefined) {
      throw new Error("Expected a continuation token.");
    }
    const next = await request(app)
      .get("/api/recipes")
      .query({
        pageSize: "1",
        continuation: token,
        sort: "title-asc"
      });
    const page = await request(app)
      .get("/api/recipes")
      .query({
        pageSize: "1",
        page: "2",
        sort: "title-asc"
      });
    const letterPage = await request(app)
      .get("/api/recipes")
      .query({
        letter: "A",
        sort: "updated-desc"
      });
    const oversized = await request(app).get(
      "/api/recipes?pageSize=101"
    );
    const incompatible = await request(app)
      .get("/api/recipes")
      .query({ page: "1", continuation: token });
    const unknown = await request(app).get(
      "/api/recipes?q=soup"
    );
    const invalidLetter = await request(app).get(
      "/api/recipes?letter=AB"
    );
    const invalidSort = await request(app).get(
      "/api/recipes?sort=random"
    );

    expect(first.status).toBe(200);
    expect(next.status).toBe(200);
    expect(page.status).toBe(200);
    expect(letterPage.status).toBe(200);
    expect(
      recipeListResponseSchema.parse(letterPage.body).items.map(
        (item) => item.title
      )
    ).toEqual(["Alpha"]);
    expect(
      recipeListResponseSchema.parse(next.body).items[0]?.title
    ).toBe("Bravo");
    expect(
      recipeListResponseSchema.parse(page.body).pagination.page
    ).toBe(2);
    for (const response of [
      oversized,
      incompatible,
      unknown,
      invalidLetter,
      invalidSort
    ]) {
      expect(response.status).toBe(400);
      expectSafeError(response.body, "VALIDATION_ERROR");
    }
  });

  it("returns retryable Search-unavailable errors without a Cosmos fallback", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => now
    });
    const index = new InMemoryRecipeSearchIndexRepository();
    await createSyncedRecipe(repository, index, "Available in Cosmos");
    index.unavailable = true;
    const unavailableApp = createLocalAuthTestApp({
      user: owner,
      recipeRepository: repository,
      searchIndexRepository: index
    });
    const missingApp = createLocalAuthTestApp({
      user: owner,
      recipeRepository: repository
    });

    const unavailable = await request(unavailableApp).get(
      "/api/recipes"
    );
    const missing = await request(missingApp).get("/api/recipes");

    expect(unavailable.status).toBe(503);
    expect(unavailable.headers["retry-after"]).toBe("1");
    expectSafeError(unavailable.body, "SEARCH_UNAVAILABLE");
    expect(missing.status).toBe(503);
    expect(missing.headers["retry-after"]).toBe("1");
    expectSafeError(missing.body, "SEARCH_UNAVAILABLE");
  });

  it("selects deterministic daily featured recipes over a bounded Search set", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => now
    });
    const index = new InMemoryRecipeSearchIndexRepository();
    for (let number = 1; number <= 12; number += 1) {
      await createSyncedRecipe(
        repository,
        index,
        `Featured Recipe ${String(number).padStart(2, "0")}`
      );
    }
    const app = createLocalAuthTestApp({
      user: member,
      recipeRepository: repository,
      searchIndexRepository: index
    });

    const first = await request(app).get(
      "/api/recipes/featured?count=6"
    );
    const second = await request(app).get(
      "/api/recipes/featured?count=6"
    );
    const invalid = await request(app).get(
      "/api/recipes/featured?count=13"
    );
    const firstBody = featuredRecipeResponseSchema.parse(first.body);
    const secondBody = featuredRecipeResponseSchema.parse(second.body);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(firstBody.items.map((item) => item.id)).toEqual(
      secondBody.items.map((item) => item.id)
    );
    expect(firstBody.items).toHaveLength(6);
    for (const item of firstBody.items) {
      expect(item).not.toHaveProperty("searchScore");
    }
    expect(index.queries.at(-1)).toMatchObject({
      pageSize: 50,
      sort: "updated-desc",
      includeFacets: false
    });
    expect(invalid.status).toBe(400);
    expectSafeError(invalid.body, "VALIDATION_ERROR");
  });
});
