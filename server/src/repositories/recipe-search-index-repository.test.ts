import type {
  PublishedRecipeServer
} from "@ocrecipe/shared";
import { parseRuntimeConfig } from "@ocrecipe/shared";
import { describe, expect, it, vi } from "vitest";
import {
  AzureRecipeSearchIndexRepository,
  createAzureRecipeSearchIndexRepository,
  RecipeSearchIndexConfigurationError,
  RecipeSearchQueryValidationError
} from "./recipe-search-index-repository.js";

const recipe: PublishedRecipeServer = {
  id: "11111111-1111-4111-8111-111111111111",
  tenantId: "22222222-2222-4222-8222-222222222222",
  ownerObjectId: "33333333-3333-4333-8333-333333333333",
  ownerDisplayName: "Recipe Owner",
  createdAt: "2026-04-10T12:00:00.000Z",
  updatedAt: "2026-04-10T12:00:00.000Z",
  updatedByObjectId: "33333333-3333-4333-8333-333333333333",
  updatedByDisplayName: "Recipe Owner",
  version: 2,
  status: "published",
  visibility: "private",
  title: "Éasy Soup",
  ingredients: ["Carrots"],
  instructions: ["Simmer."],
  categories: ["Dinner"],
  tags: ["quick"],
  publishedAt: "2026-04-10T12:00:00.000Z",
  image: {
    id: "44444444-4444-4444-8444-444444444444",
    contentType: "image/jpeg",
    byteLength: 128,
    width: 640,
    height: 480,
    uploadedAt: "2026-04-10T11:59:00.000Z",
    blobName:
      "recipes/44444444-4444-4444-8444-444444444444/original.jpg",
    checksumSha256: "a".repeat(64)
  },
  searchSync: {
    status: "pending",
    indexedVersion: null,
    targetVersion: 2,
    attemptCount: 0,
    nextAttemptAt: "2026-04-10T12:00:00.000Z",
    lastAttemptAt: null,
    lastErrorCategory: null
  }
};

function searchCandidate(
  id = recipe.id,
  tenantId = recipe.tenantId
) {
  return {
    score: 1.5,
    document: {
      id,
      tenantId,
      updatedAt: recipe.updatedAt
    }
  };
}

function initialSearchResult(
  items = [searchCandidate()]
) {
  const iterator = (async function* () {
    await Promise.resolve();
    for (const item of items) {
      yield item;
    }
  })();
  return {
    count: items.length,
    facets: {
      categories: [{ value: "Dinner", count: 1 }],
      tags: [{ value: "quick", count: 1 }]
    },
    continuationToken: "next-page-token",
    results: Object.assign(iterator, {
      byPage: vi.fn()
    })
  };
}

function sdkContinuationToken(
  filter: string,
  overrides: Record<string, unknown> = {}
): string {
  return Buffer.from(
    JSON.stringify({
      apiVersion: "2025-05-01-preview",
      nextLink: "https://search.invalid/next",
      nextPageParameters: {
        filter,
        includeTotalCount: true,
        select: "id,tenantId,updatedAt",
        top: 1,
        ...overrides
      }
    }),
    "utf8"
  ).toString("base64");
}

describe("Azure recipe Search index repository", () => {
  it("requires the bootstrapped versioned index name", () => {
    expect(() =>
      createAzureRecipeSearchIndexRepository({
        runtimeConfig: parseRuntimeConfig({ NODE_ENV: "test" }),
        environment: {
          SEARCH_INDEX_NAME: "recipes-v2",
          SEARCH_SERVICE_ENDPOINT:
            "https://ocrecipe-search.search.windows.net"
        }
      })
    ).toThrow(RecipeSearchIndexConfigurationError);
  });

  it("uses mergeOrUpload with the exact index projection", async () => {
    const mergeOrUploadDocuments = vi.fn(() =>
      Promise.resolve({
        results: [
          {
            key: recipe.id,
            statusCode: 200,
            succeeded: true
          }
        ]
      })
    );
    const deleteDocuments = vi.fn(() =>
      Promise.resolve({
        results: [
          {
            key: recipe.id,
            statusCode: 200,
            succeeded: true
          }
        ]
      })
    );
    const repository = new AzureRecipeSearchIndexRepository({
      mergeOrUploadDocuments,
      deleteDocuments
    } as never);

    await repository.mergeOrUpload(recipe);

    expect(mergeOrUploadDocuments).toHaveBeenCalledWith(
      [
        {
          id: recipe.id,
          tenantId: recipe.tenantId,
          ownerObjectId: recipe.ownerObjectId,
          ownerDisplayName: recipe.ownerDisplayName,
          isPublic: false,
          status: "published",
          title: recipe.title,
          normalizedTitle: "easy soup",
          description: null,
          ingredients: ["Carrots"],
          instructions: ["Simmer."],
          notes: null,
          categories: ["Dinner"],
          tags: ["quick"],
          firstLetter: "E",
          publishedAt: recipe.publishedAt,
          updatedAt: recipe.updatedAt,
          imageId: recipe.image?.id,
          imageContentType: "image/jpeg"
        }
      ],
      { throwOnAnyFailure: true }
    );
  });

  it("uses an idempotent key delete action", async () => {
    const mergeOrUploadDocuments = vi.fn(() =>
      Promise.resolve({ results: [] })
    );
    const deleteDocuments = vi.fn(() =>
      Promise.resolve({
        results: [
          {
            key: recipe.id,
            statusCode: 200,
            succeeded: true
          }
        ]
      })
    );
    const repository = new AzureRecipeSearchIndexRepository({
      mergeOrUploadDocuments,
      deleteDocuments
    } as never);

    await repository.delete(recipe.id);

    expect(deleteDocuments).toHaveBeenCalledWith(
      "id",
      [recipe.id],
      { throwOnAnyFailure: true }
    );
  });

  it("builds bounded targeted Search queries with escaped values", async () => {
    const search = vi.fn(() =>
      Promise.resolve(initialSearchResult())
    );
    const repository = new AzureRecipeSearchIndexRepository({
      deleteDocuments: vi.fn(),
      mergeOrUploadDocuments: vi.fn(),
      search
    } as never);

    const result = await repository.searchPublished({
      tenantId: recipe.tenantId,
      query: "soup",
      category: "Chef's Dinner",
      tag: "family's",
      letter: "E",
      page: 2,
      pageSize: 100,
      sort: "relevance",
      includeFacets: true
    });

    expect(search).toHaveBeenCalledWith(
      "soup",
      expect.objectContaining({
        filter:
          "tenantId eq '22222222-2222-4222-8222-222222222222' and " +
          "status eq 'published' and " +
          "isPublic eq true and " +
          "categories/any(category: category eq 'Chef''s Dinner') and " +
          "tags/any(tag: tag eq 'family''s') and " +
          "firstLetter eq 'E'",
        includeTotalCount: true,
        facets: ["categories,count:100", "tags,count:100"],
        orderBy: ["normalizedTitle asc", "updatedAt desc"],
        queryType: "simple",
        searchMode: "any",
        select: ["id", "tenantId", "updatedAt"],
        skip: 100,
        top: 100
      })
    );
    expect(result).toMatchObject({
      pageSize: 100,
      totalCount: 1,
      hasMore: false,
      candidates: [
        {
          id: recipe.id,
          tenantId: recipe.tenantId,
          score: 1.5
        }
      ],
      facets: {
        categories: [{ value: "Dinner", count: 1 }],
        tags: [{ value: "quick", count: 1 }]
      }
    });
  });

  it("limits authenticated Search to public or owned private recipes", async () => {
    const search = vi.fn(() =>
      Promise.resolve(initialSearchResult())
    );
    const repository = new AzureRecipeSearchIndexRepository({
      deleteDocuments: vi.fn(),
      mergeOrUploadDocuments: vi.fn(),
      search
    } as never);

    await repository.searchPublished({
      tenantId: recipe.tenantId,
      readerObjectId: recipe.ownerObjectId,
      pageSize: 24,
      sort: "updated-desc",
      includeFacets: true
    });

    expect(search).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        filter:
          "tenantId eq '22222222-2222-4222-8222-222222222222' and " +
          "status eq 'published' and " +
          "(isPublic eq true or ownerObjectId eq " +
          "'33333333-3333-4333-8333-333333333333')"
      })
    );
  });

  it("accepts Azure SDK Date objects for Search DateTimeOffset fields", async () => {
    const candidate = searchCandidate();
    candidate.document.updatedAt = new Date(
      recipe.updatedAt
    ) as unknown as string;
    const search = vi.fn(() =>
      Promise.resolve(initialSearchResult([candidate]))
    );
    const repository = new AzureRecipeSearchIndexRepository({
      deleteDocuments: vi.fn(),
      mergeOrUploadDocuments: vi.fn(),
      search
    } as never);

    const result = await repository.searchPublished({
      tenantId: recipe.tenantId,
      pageSize: 12,
      sort: "relevance",
      includeFacets: false
    });

    expect(result.candidates[0]?.updatedAt).toBe(recipe.updatedAt);
  });

  it("continues the Search iterator with an opaque SDK token", async () => {
    const filter =
      `tenantId eq '${recipe.tenantId}' and ` +
      "status eq 'published' and " +
      "isPublic eq true";
    const token = sdkContinuationToken(filter);
    const byPage = vi.fn(() =>
      (async function* () {
        await Promise.resolve();
        yield {
          count: 2,
          facets: {},
          continuationToken: "final-page-token",
          results: [searchCandidate()]
        };
      })()
    );
    const initial = initialSearchResult([]);
    initial.results.byPage = byPage;
    const search = vi.fn(() => Promise.resolve(initial));
    const repository = new AzureRecipeSearchIndexRepository({
      deleteDocuments: vi.fn(),
      mergeOrUploadDocuments: vi.fn(),
      search
    } as never);

    const result = await repository.searchPublished({
      tenantId: recipe.tenantId,
      continuation: token,
      pageSize: 1,
      sort: "relevance",
      includeFacets: false
    });

    expect(byPage).toHaveBeenCalledWith({
      continuationToken: token
    });
    expect(result).toMatchObject({
      totalCount: 2,
      hasMore: true,
      nextContinuationToken: "final-page-token"
    });
  });

  it("rejects a continuation token whose tenant filter was altered", async () => {
    const search = vi.fn(() =>
      Promise.resolve(initialSearchResult([]))
    );
    const repository = new AzureRecipeSearchIndexRepository({
      deleteDocuments: vi.fn(),
      mergeOrUploadDocuments: vi.fn(),
      search
    } as never);
    const token = sdkContinuationToken(
      "tenantId eq '88888888-8888-4888-8888-888888888888' and " +
        "status eq 'published'"
    );

    await expect(
      repository.searchPublished({
        tenantId: recipe.tenantId,
        continuation: token,
        pageSize: 1,
        sort: "relevance",
        includeFacets: true
      })
    ).rejects.toBeInstanceOf(RecipeSearchQueryValidationError);
    expect(search).not.toHaveBeenCalled();
  });
});
