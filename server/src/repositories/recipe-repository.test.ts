import {
  parseRuntimeConfig,
  recipeDraftRetentionMilliseconds,
  type AuthenticatedUser,
  type RecipeEditableContent
} from "@ocrecipe/shared";
import { describe, expect, it } from "vitest";
import { InMemoryRecipeRepository } from "../test/in-memory-recipe-repository.js";
import {
  cosmosEnvironmentVariableNames,
  CosmosRecipeRepositoryConfigurationError,
  createCosmosRecipeRepository
} from "./cosmos-recipe-repository.js";
import {
  RecipeRepositoryAuthenticationError,
  RecipeRepositoryConflictError,
  RecipeRepositoryNotFoundError,
  RecipeRepositoryUnauthorizedError,
  RecipeRepositoryValidationError
} from "./recipe-repository.js";
import { toPublishedRecipeSearchProjection } from "./recipe-search-projection.js";

const owner: AuthenticatedUser = Object.freeze({
  objectId: "11111111-1111-4111-8111-111111111111",
  tenantId: "22222222-2222-4222-8222-222222222222",
  displayName: "Owner User",
  principalName: "owner@example.test"
});

const tenantMember: AuthenticatedUser = Object.freeze({
  objectId: "33333333-3333-4333-8333-333333333333",
  tenantId: owner.tenantId,
  displayName: "Tenant Member",
  principalName: "member@example.test"
});

const otherTenantUser: AuthenticatedUser = Object.freeze({
  objectId: "44444444-4444-4444-8444-444444444444",
  tenantId: "55555555-5555-4555-8555-555555555555",
  displayName: "Other Tenant User",
  principalName: "other@example.test"
});

const startTime = Date.parse("2026-01-10T12:00:00.000Z");

function draftContent(title = ""): RecipeEditableContent {
  return {
    title,
    description: "A recipe draft.",
    ingredients: [],
    instructions: [],
    categories: ["Dinner"],
    tags: ["quick"]
  };
}

function createInput(title = "") {
  return {
    content: draftContent(title),
    image: {
      id: "66666666-6666-4666-8666-666666666666",
      contentType: "image/jpeg" as const,
      byteLength: 256,
      width: 640,
      height: 480,
      uploadedAt: new Date(startTime).toISOString(),
      blobName: "recipes/66666666-6666-4666-8666-666666666666/original.jpg"
    },
    ocr: {
      metadata: {
        provider: "azure-openai" as const,
        status: "pending" as const,
        requestedAt: new Date(startTime).toISOString()
      }
    }
  };
}

function publishableInput(version: number, title = "Weeknight Soup") {
  return {
    title,
    description: "A warm weeknight soup.",
    ingredients: ["2 carrots"],
    instructions: ["Simmer until tender."],
    categories: ["Dinner"],
    tags: ["quick"],
    visibility: "public" as const,
    version
  };
}

describe("recipe repository ownership and lifecycle", () => {
  it("keeps drafts owner-private while making published detail tenant-readable", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const created = await repository.createDraft(owner, createInput("Soup"));

    await expect(
      repository.getDraft(tenantMember, created.recipe.id)
    ).rejects.toBeInstanceOf(RecipeRepositoryNotFoundError);
    await expect(
      repository.listDrafts(tenantMember)
    ).resolves.toMatchObject({ items: [], hasMore: false });
    await expect(
      repository.updateDraft(
        tenantMember,
        created.recipe.id,
        {
          ...draftContent("Intruder edit"),
          version: created.recipe.version
        },
        created.etag
      )
    ).rejects.toBeInstanceOf(RecipeRepositoryUnauthorizedError);

    const published = await repository.publishDraft(
      owner,
      created.recipe.id,
      publishableInput(created.recipe.version),
      created.etag
    );
    const updated = await repository.updatePublished(
      owner,
      published.recipe.id,
      publishableInput(published.recipe.version, "Owner edit"),
      published.etag
    );
    const tenantRead = await repository.getPublished(
      tenantMember,
      updated.recipe.id
    );

    expect(tenantRead.recipe.status).toBe("published");
    expect(tenantRead.recipe.title).toBe("Owner edit");
    expect(updated.recipe.version).toBe(3);
    expect(updated.recipe.searchSync.targetVersion).toBe(3);
    await expect(
      repository.getPublished(otherTenantUser, updated.recipe.id)
    ).rejects.toBeInstanceOf(RecipeRepositoryNotFoundError);
    await expect(
      repository.updatePublished(
        tenantMember,
        updated.recipe.id,
        publishableInput(updated.recipe.version, "Unauthorized edit"),
        updated.etag
      )
    ).rejects.toBeInstanceOf(RecipeRepositoryUnauthorizedError);
  });

  it("checks tenant identity on every operation", async () => {
    const repository = new InMemoryRecipeRepository();
    const invalidUser: AuthenticatedUser = {
      ...owner,
      tenantId: "not-a-uuid"
    };

    await expect(
      repository.createDraft(invalidUser, createInput())
    ).rejects.toBeInstanceOf(RecipeRepositoryAuthenticationError);
    await expect(
      repository.listDrafts(invalidUser)
    ).rejects.toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
  });

  it("enforces both version and ETag for conditional updates", async () => {
    let now = startTime;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(now)
    });
    const created = await repository.createDraft(
      owner,
      createInput("Initial")
    );

    now += 60_000;
    const updated = await repository.updateDraft(
      owner,
      created.recipe.id,
      {
        ...draftContent("Updated"),
        version: created.recipe.version
      },
      created.etag
    );

    expect(updated.recipe.version).toBe(2);
    expect(updated.recipe.title).toBe("Updated");
    await expect(
      repository.updateDraft(
        owner,
        created.recipe.id,
        {
          ...draftContent("Stale ETag"),
          version: updated.recipe.version
        },
        created.etag
      )
    ).rejects.toMatchObject({
      code: "CONFLICT",
      expectedVersion: 2,
      currentVersion: 2
    });
    await expect(
      repository.updateDraft(
        owner,
        created.recipe.id,
        {
          ...draftContent("Stale version"),
          version: created.recipe.version
        },
        updated.etag
      )
    ).rejects.toBeInstanceOf(RecipeRepositoryConflictError);
  });

  it("updates only image metadata with version and ETag preconditions", async () => {
    let now = startTime;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(now)
    });
    const draft = await repository.createDraft(owner, createInput("Soup"));
    if (draft.recipe.image === undefined) {
      throw new Error("Expected initial image metadata.");
    }
    const replacementImage = {
      ...draft.recipe.image,
      id: "77777777-7777-4777-8777-777777777777",
      blobName:
        "recipe-images/77777777-7777-4777-8777-777777777777/replacement",
      width: 800,
      uploadedAt: new Date(startTime + 60_000).toISOString()
    };
    now += 60_000;

    const updatedDraft = await repository.updateDraftImage(
      owner,
      draft.recipe.id,
      {
        image: replacementImage,
        version: draft.recipe.version
      },
      draft.etag
    );
    const published = await repository.publishDraft(
      owner,
      updatedDraft.recipe.id,
      publishableInput(updatedDraft.recipe.version),
      updatedDraft.etag
    );
    const updatedPublished = await repository.updatePublishedImage(
      owner,
      published.recipe.id,
      {
        image: {
          ...replacementImage,
          id: "88888888-8888-4888-8888-888888888888",
          blobName:
            "recipe-images/88888888-8888-4888-8888-888888888888/replacement",
          width: 960
        },
        version: published.recipe.version
      },
      published.etag
    );

    expect(updatedDraft.recipe).toMatchObject({
      title: "Soup",
      ingredients: [],
      ocr: draft.recipe.ocr,
      version: 2
    });
    expect(updatedDraft.recipe.image?.width).toBe(800);
    expect(updatedPublished.recipe).toMatchObject({
      title: "Weeknight Soup",
      version: 4
    });
    expect(updatedPublished.recipe.image?.width).toBe(960);
    expect(updatedPublished.recipe.searchSync).toMatchObject({
      status: "pending",
      targetVersion: 4
    });
  });

  it("returns owner-only bounded draft pages with scoped continuation tokens", async () => {
    const ids = [
      "70000000-0000-4000-8000-000000000001",
      "70000000-0000-4000-8000-000000000002",
      "70000000-0000-4000-8000-000000000003",
      "70000000-0000-4000-8000-000000000004"
    ];
    let index = 0;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime),
      newId: () => {
        const id = ids[index];
        index += 1;
        if (id === undefined) {
          throw new Error("Test ID sequence exhausted.");
        }
        return id;
      }
    });

    await repository.createDraft(owner, createInput("One"));
    await repository.createDraft(owner, createInput("Two"));
    await repository.createDraft(owner, createInput("Three"));
    const otherDraft = await repository.createDraft(
      tenantMember,
      createInput("Private member draft")
    );

    const first = await repository.listDrafts(owner, { pageSize: 2 });
    if (first.nextContinuationToken === undefined) {
      throw new Error("Expected a continuation token.");
    }
    const second = await repository.listDrafts(owner, {
      pageSize: 2,
      continuationToken: first.nextContinuationToken
    });

    expect(first.items).toHaveLength(2);
    expect(first.hasMore).toBe(true);
    expect(second.items).toHaveLength(1);
    expect(second.hasMore).toBe(false);
    expect(
      [...first.items, ...second.items].some(
        (item) => item.id === otherDraft.recipe.id
      )
    ).toBe(false);
    expect(first.items[0]).not.toHaveProperty("ocr");
    expect(first.items[0]?.image).not.toHaveProperty("blobName");
    await expect(
      repository.listDrafts(tenantMember, {
        continuationToken: first.nextContinuationToken
      })
    ).rejects.toBeInstanceOf(RecipeRepositoryValidationError);
  });

  it("replaces a published recipe with a minimized deletion tombstone", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const draft = await repository.createDraft(owner, createInput("Soup"));
    const published = await repository.publishDraft(
      owner,
      draft.recipe.id,
      publishableInput(draft.recipe.version),
      draft.etag
    );
    const deleted = await repository.tombstoneRecipe(
      owner,
      published.recipe.id,
      { version: published.recipe.version },
      published.etag
    );

    expect(deleted.recipe.status).toBe("deleted");
    expect(deleted.recipe.version).toBe(3);
    expect(Object.keys(deleted.recipe).sort()).toEqual(
      [
        "cleanup",
        "createdAt",
        "deletedAt",
        "id",
        "ownerDisplayName",
        "ownerObjectId",
        "publishedAt",
        "searchSync",
        "status",
        "tenantId",
        "updatedAt",
        "updatedByDisplayName",
        "updatedByObjectId",
        "version"
      ].sort()
    );
    expect(deleted.recipe.cleanup).toEqual({
      image: "pending",
      search: "pending"
    });
    expect(deleted.recipe.searchSync).toMatchObject({
      status: "pending",
      targetVersion: 3
    });
    expect(deleted.recipe).not.toHaveProperty("title");
    expect(deleted.recipe).not.toHaveProperty("ingredients");
    expect(deleted.recipe).not.toHaveProperty("instructions");
    expect(deleted.recipe).not.toHaveProperty("ocr");
    expect(deleted.recipe).not.toHaveProperty("image");
    await expect(
      repository.getPublished(tenantMember, deleted.recipe.id)
    ).rejects.toBeInstanceOf(RecipeRepositoryNotFoundError);
    await expect(
      repository.getDraft(owner, deleted.recipe.id)
    ).rejects.toBeInstanceOf(RecipeRepositoryNotFoundError);
  });

  it("exposes only owner-scoped expired drafts after the 30-day boundary", async () => {
    let now = startTime;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(now)
    });
    const first = await repository.createDraft(owner, createInput("One"));
    const second = await repository.createDraft(owner, createInput("Two"));
    await repository.createDraft(tenantMember, createInput("Other owner"));

    now += recipeDraftRetentionMilliseconds;
    const active = await repository.listDrafts(owner);
    const expired = await repository.listExpiredDrafts(owner, {
      pageSize: 1
    });
    if (expired.nextContinuationToken === undefined) {
      throw new Error("Expected an expiry continuation token.");
    }
    const expiredNext = await repository.listExpiredDrafts(owner, {
      pageSize: 1,
      continuationToken: expired.nextContinuationToken
    });

    expect(active.items).toEqual([]);
    expect(expired.items).toHaveLength(1);
    expect(expired.hasMore).toBe(true);
    expect(expiredNext.items).toHaveLength(1);
    expect(expiredNext.hasMore).toBe(false);
    expect(
      [...expired.items, ...expiredNext.items]
        .map((snapshot) => snapshot.recipe.id)
        .sort()
    ).toEqual([first.recipe.id, second.recipe.id].sort());
    await expect(
      repository.getDraft(owner, first.recipe.id)
    ).rejects.toBeInstanceOf(RecipeRepositoryNotFoundError);
    const memberExpired = await repository.listExpiredDrafts(tenantMember);
    expect(memberExpired.items).toHaveLength(1);
    expect(memberExpired.items[0]?.recipe.ownerObjectId).toBe(
      tenantMember.objectId
    );
  });

  it("projects published content for Search without OCR or Blob internals", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const draft = await repository.createDraft(
      owner,
      createInput("Éasy   Weeknight Soup")
    );
    const published = await repository.publishDraft(
      owner,
      draft.recipe.id,
      publishableInput(draft.recipe.version, "Éasy   Weeknight Soup"),
      draft.etag
    );
    const projection = toPublishedRecipeSearchProjection(
      published.recipe
    );

    expect(projection).toMatchObject({
      firstLetter: "E",
      normalizedTitle: "easy weeknight soup",
      ingredients: ["2 carrots"],
      instructions: ["Simmer until tender."],
      status: "published",
      tenantId: owner.tenantId
    });
    expect(projection).not.toHaveProperty("ocr");
    expect(projection).not.toHaveProperty("image");
    expect(projection.imageId).toBe(draft.recipe.image?.id);
    expect(projection.imageContentType).toBe(
      draft.recipe.image?.contentType
    );
  });
});

describe("Cosmos recipe repository configuration", () => {
  const endpoint = "https://ocrecipe-example.documents.azure.com/";
  const baseEnvironment = {
    [cosmosEnvironmentVariableNames.endpoint]: endpoint,
    [cosmosEnvironmentVariableNames.databaseName]: "ocrecipe",
    [cosmosEnvironmentVariableNames.containerName]: "recipes"
  };

  it("uses local DefaultAzureCredential without requiring a UAMI client ID", () => {
    const repository = createCosmosRecipeRepository({
      runtimeConfig: parseRuntimeConfig({ NODE_ENV: "test" }),
      environment: baseEnvironment
    });

    expect(repository).toBeDefined();
  });

  it("fails closed in production when the UAMI client ID is absent", () => {
    try {
      createCosmosRecipeRepository({
        runtimeConfig: parseRuntimeConfig({ NODE_ENV: "production" }),
        environment: baseEnvironment
      });
      throw new Error("Expected configuration to fail.");
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(
        CosmosRecipeRepositoryConfigurationError
      );
      if (error instanceof CosmosRecipeRepositoryConfigurationError) {
        expect(error.variable).toBe(
          cosmosEnvironmentVariableNames.managedIdentityClientId
        );
      }
    }
  });

  it("constructs the production managed-identity repository with a UAMI client ID", () => {
    const repository = createCosmosRecipeRepository({
      runtimeConfig: parseRuntimeConfig({ NODE_ENV: "production" }),
      environment: {
        ...baseEnvironment,
        [cosmosEnvironmentVariableNames.managedIdentityClientId]:
          "77777777-7777-4777-8777-777777777777"
      }
    });

    expect(repository).toBeDefined();
  });

  it("rejects non-HTTPS and credential-like connection-string configuration", () => {
    expect(() =>
      createCosmosRecipeRepository({
        runtimeConfig: parseRuntimeConfig({ NODE_ENV: "test" }),
        environment: {
          ...baseEnvironment,
          [cosmosEnvironmentVariableNames.endpoint]:
            "AccountEndpoint=http://example;AccountKey=not-a-secret"
        }
      })
    ).toThrow(CosmosRecipeRepositoryConfigurationError);
  });
});
