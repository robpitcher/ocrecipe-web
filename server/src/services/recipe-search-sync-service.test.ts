import {
  parseRuntimeConfig,
  publishedRecipeClientSchema,
  type AuthenticatedUser
} from "@ocrecipe/shared";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import {
  RecipeSearchIndexOperationError,
  type RecipeSearchIndexWriteRepository
} from "../repositories/recipe-search-index-repository.js";
import {
  toPublishedRecipeSearchProjection,
  type PublishedRecipeSearchProjection
} from "../repositories/recipe-search-projection.js";
import type { PublishedRecipeServer } from "@ocrecipe/shared";
import { InMemoryRecipeRepository } from "../test/in-memory-recipe-repository.js";
import { createLocalAuthEnvironment } from "../test/server-fixtures.js";
import {
  CosmosRecipeLifecycleValidator
} from "./recipe-lifecycle-validator.js";
import { RecipeSearchSyncService } from "./recipe-search-sync-service.js";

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

const startTime = Date.parse("2026-04-10T12:00:00.000Z");

function draftInput() {
  return {
    content: {
      title: "Soup",
      ingredients: [],
      instructions: [],
      categories: ["Dinner"],
      tags: ["quick"]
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

function publishInput(version: number, title = "Weeknight Soup") {
  return {
    title,
    description: "A quick soup.",
    ingredients: ["2 carrots"],
    instructions: ["Simmer."],
    categories: ["Dinner"],
    tags: ["quick"],
    visibility: "public" as const,
    version
  };
}

class InMemoryRecipeSearchIndex
  implements RecipeSearchIndexWriteRepository
{
  readonly documents = new Map<
    string,
    PublishedRecipeSearchProjection
  >();
  readonly deletedIds: string[] = [];
  mergeCalls = 0;
  deleteCalls = 0;
  failMerge = false;
  failDelete = false;
  mergeGate?: Promise<void>;
  onMergeStarted?: () => void;

  async mergeOrUpload(recipe: PublishedRecipeServer): Promise<void> {
    this.mergeCalls += 1;
    this.onMergeStarted?.();
    if (this.mergeGate !== undefined) {
      await this.mergeGate;
    }
    if (this.failMerge) {
      throw new RecipeSearchIndexOperationError("UNAVAILABLE");
    }
    this.documents.set(
      recipe.id,
      toPublishedRecipeSearchProjection(recipe)
    );
  }

  delete(id: string): Promise<void> {
    this.deleteCalls += 1;
    if (this.failDelete) {
      return Promise.reject(
        new RecipeSearchIndexOperationError("UNAVAILABLE")
      );
    }
    this.deletedIds.push(id);
    this.documents.delete(id);
    return Promise.resolve();
  }
}

function createService(
  repository: InMemoryRecipeRepository,
  index: RecipeSearchIndexWriteRepository,
  now: () => Date,
  maxAttempts = 10
) {
  return new RecipeSearchSyncService(repository, index, {
    maxAttempts,
    windowMinutes: 30,
    now
  });
}

async function createPublished(
  repository: InMemoryRecipeRepository,
  title = "Weeknight Soup"
) {
  const draft = await repository.createDraft(owner, draftInput());
  return await repository.publishDraft(
    owner,
    draft.recipe.id,
    publishInput(draft.recipe.version, title),
    draft.etag
  );
}

describe("recipe Search synchronization", () => {
  it("returns saved-but-pending after a post-Cosmos failure and repairs it", async () => {
    let now = startTime;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(now)
    });
    const index = new InMemoryRecipeSearchIndex();
    const service = createService(
      repository,
      index,
      () => new Date(now)
    );
    const draft = await repository.createDraft(owner, draftInput());
    index.failMerge = true;
    const app = createApp({
      config: parseRuntimeConfig(createLocalAuthEnvironment(owner)),
      recipeRepository: repository,
      searchSyncPort: service
    });

    const response = await request(app)
      .post(`/api/drafts/${draft.recipe.id}/publish`)
      .set("Idempotency-Key", "publish-search-failure-0001")
      .send(publishInput(draft.recipe.version));
    const bodyRecipe = publishedRecipeClientSchema.parse(
      (response.body as { recipe: unknown }).recipe
    );
    const pending = await repository.getSearchSyncSnapshot(
      owner.tenantId,
      draft.recipe.id
    );

    expect(response.status).toBe(200);
    expect(bodyRecipe.searchSync.status).toBe("pending");
    expect(pending.recipe.searchSync).toMatchObject({
      attemptCount: 1,
      status: "pending",
      lastErrorCategory: "UNAVAILABLE"
    });

    index.failMerge = false;
    now =
      Date.parse(
        pending.recipe.searchSync.nextAttemptAt ?? ""
      ) + 1;
    const repaired = await service.reconcilePending(owner.tenantId);
    await service.reconcilePending(owner.tenantId);
    const synced = await repository.getSearchSyncSnapshot(
      owner.tenantId,
      draft.recipe.id
    );

    expect(repaired.synced).toBe(1);
    expect(synced.recipe.searchSync).toMatchObject({
      status: "synced",
      attemptCount: 2,
      indexedVersion: synced.recipe.version,
      nextAttemptAt: null
    });
    expect(index.documents).toHaveLength(1);
    expect(index.mergeCalls).toBe(2);
  });

  it("bounds deletion cleanup at ten attempts and exposes terminal status safely", async () => {
    let now = startTime;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(now)
    });
    const index = new InMemoryRecipeSearchIndex();
    const service = createService(
      repository,
      index,
      () => new Date(now)
    );
    const published = await createPublished(repository);
    await service.upsertPublished(owner, published);
    const indexed = await repository.getPublished(
      owner,
      published.recipe.id
    );
    index.failDelete = true;
    const ownerApp = createApp({
      config: parseRuntimeConfig(createLocalAuthEnvironment(owner)),
      recipeRepository: repository,
      searchSyncPort: service
    });
    const memberApp = createApp({
      config: parseRuntimeConfig(createLocalAuthEnvironment(member)),
      recipeRepository: repository,
      searchSyncPort: service
    });

    const deleted = await request(ownerApp)
      .delete(`/api/recipes/${published.recipe.id}`)
      .set("If-Match", indexed.etag)
      .send({ version: indexed.recipe.version });
    let current = await repository.getSearchSyncSnapshot(
      owner.tenantId,
      published.recipe.id
    );
    while (
      current.recipe.searchSync.status === "pending" &&
      current.recipe.searchSync.nextAttemptAt !== null
    ) {
      now =
        Date.parse(current.recipe.searchSync.nextAttemptAt) + 1;
      await service.reconcilePending(owner.tenantId);
      current = await repository.getSearchSyncSnapshot(
        owner.tenantId,
        published.recipe.id
      );
    }

    const status = await request(ownerApp).get(
      `/api/recipes/${published.recipe.id}/status`
    );
    const hidden = await request(memberApp).get(
      `/api/recipes/${published.recipe.id}/status`
    );

    expect(deleted.status).toBe(200);
    expect(current.recipe.searchSync.status).toBe("cleanupFailed");
    expect(current.recipe.searchSync.attemptCount).toBe(10);
    expect(
      current.recipe.status === "deleted"
        ? current.recipe.cleanup.search
        : ""
    ).toBe("failed");
    expect(index.deleteCalls).toBe(10);
    expect(status.status).toBe(200);
    expect(
      (status.body as { recipe: { searchSync: unknown } }).recipe
        .searchSync
    ).toEqual({ status: "cleanupFailed" });
    expect(
      (status.body as { searchSync: Record<string, unknown> })
        .searchSync
    ).toMatchObject({
      status: "cleanupFailed",
      attemptCount: 10,
      targetVersion: published.recipe.version + 1,
      lastErrorCategory: "UNAVAILABLE"
    });
    expect(hidden.status).toBe(404);
  });

  it("deletes repeatedly only once once the tombstone is synced", async () => {
    const now = startTime;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(now)
    });
    const index = new InMemoryRecipeSearchIndex();
    const service = createService(
      repository,
      index,
      () => new Date(now)
    );
    const published = await createPublished(repository);
    await service.upsertPublished(owner, published);
    const indexed = await repository.getPublished(
      owner,
      published.recipe.id
    );
    const deleted = await repository.tombstoneRecipe(
      owner,
      published.recipe.id,
      { version: indexed.recipe.version },
      indexed.etag
    );

    await service.deletePublished(owner, deleted);
    await service.reconcilePending(owner.tenantId);
    await service.deletePublished(
      owner,
      deleted
    );
    const state = await repository.getSearchSyncSnapshot(
      owner.tenantId,
      published.recipe.id
    );

    expect(index.deleteCalls).toBe(1);
    expect(state.recipe.searchSync.status).toBe("synced");
  });

  it("terminates pending cleanup when the thirty-minute window expires", async () => {
    let now = startTime;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(now)
    });
    const index = new InMemoryRecipeSearchIndex();
    const service = createService(
      repository,
      index,
      () => new Date(now)
    );
    const published = await createPublished(repository);
    await service.upsertPublished(owner, published);
    const indexed = await repository.getPublished(
      owner,
      published.recipe.id
    );
    const deleted = await repository.tombstoneRecipe(
      owner,
      published.recipe.id,
      { version: indexed.recipe.version },
      indexed.etag
    );
    index.failDelete = true;
    await service.deletePublished(owner, deleted);
    now = startTime + 30 * 60_000 + 1;

    await service.reconcilePending(owner.tenantId);
    const terminal = await repository.getSearchSyncSnapshot(
      owner.tenantId,
      published.recipe.id
    );

    expect(terminal.recipe.searchSync.status).toBe(
      "cleanupFailed"
    );
    expect(terminal.recipe.searchSync.attemptCount).toBe(2);
    expect(index.deleteCalls).toBe(1);
  });

  it("rejects stale published versions and upserts one keyed document", async () => {
    let now = startTime;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(now)
    });
    const index = new InMemoryRecipeSearchIndex();
    const service = createService(
      repository,
      index,
      () => new Date(now)
    );
    const published = await createPublished(repository);
    now += 1_000;
    const updated = await repository.updatePublished(
      owner,
      published.recipe.id,
      publishInput(
        published.recipe.version,
        "Edited Weeknight Soup"
      ),
      published.etag
    );

    const stale = await service.upsertPublished(owner, published);
    const repaired = await service.reconcilePending(owner.tenantId);
    await service.upsertPublished(owner, updated);
    const current = await repository.getSearchSyncSnapshot(
      owner.tenantId,
      published.recipe.id
    );

    expect(stale.outcome).toBe(
      "saved-but-indexing-pending"
    );
    expect(stale.snapshot.recipe.version).toBe(2);
    expect(repaired.synced).toBe(1);
    expect(current.recipe.version).toBe(3);
    expect(current.recipe.searchSync.indexedVersion).toBe(3);
    expect(index.mergeCalls).toBe(1);
    expect(index.documents).toHaveLength(1);
  });

  it("serializes a late upload behind concurrent deletion cleanup", async () => {
    let now = startTime;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(now)
    });
    const index = new InMemoryRecipeSearchIndex();
    const service = createService(
      repository,
      index,
      () => new Date(now)
    );
    const published = await createPublished(repository);
    let releaseMerge: () => void = () => undefined;
    index.mergeGate = new Promise<void>((resolve) => {
      releaseMerge = () => resolve();
    });
    let signalStarted: () => void = () => undefined;
    const mergeStarted = new Promise<void>((resolve) => {
      signalStarted = () => resolve();
    });
    index.onMergeStarted = signalStarted;
    const upload = service.upsertPublished(owner, published);
    await mergeStarted;
    now += 1_000;
    const deleted = await repository.tombstoneRecipe(
      owner,
      published.recipe.id,
      { version: published.recipe.version },
      published.etag
    );
    const cleanup = service.deletePublished(owner, deleted);
    releaseMerge();

    await Promise.all([upload, cleanup]);
    const terminal = await repository.getSearchSyncSnapshot(
      owner.tenantId,
      published.recipe.id
    );

    expect(index.mergeCalls).toBe(1);
    expect(index.deleteCalls).toBe(1);
    expect(index.documents).toHaveLength(0);
    expect(terminal.recipe.searchSync.status).toBe("synced");
    expect(terminal.recipe.status).toBe("deleted");
  });

  it("filters tombstoned, stale, foreign, and duplicate Search hits", async () => {
    let now = startTime;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(now)
    });
    const index = new InMemoryRecipeSearchIndex();
    const service = createService(
      repository,
      index,
      () => new Date(now)
    );
    const kept = await createPublished(repository, "Kept Soup");
    const deleted = await createPublished(repository, "Deleted Soup");
    const valid = await createPublished(repository, "Valid Soup");
    await service.upsertPublished(owner, kept);
    await service.upsertPublished(owner, deleted);
    await service.upsertPublished(owner, valid);
    const current = await repository.getPublished(
      owner,
      kept.recipe.id
    );
    const indexedDeleted = await repository.getPublished(
      owner,
      deleted.recipe.id
    );
    await repository.tombstoneRecipe(
      owner,
      deleted.recipe.id,
      { version: indexedDeleted.recipe.version },
      indexedDeleted.etag
    );
    now += 1_000;
    const staleVersion = await repository.updatePublished(
      owner,
      kept.recipe.id,
      publishInput(
        current.recipe.version,
        "New Kept Soup"
      ),
      current.etag
    );
    const validator =
      new CosmosRecipeLifecycleValidator(repository);
    const keptCandidate = {
      id: kept.recipe.id,
      tenantId: kept.recipe.tenantId,
      updatedAt: kept.recipe.updatedAt,
      version: kept.recipe.version
    };

    const filtered = await validator.validatePublishedPage(owner, [
      keptCandidate,
      keptCandidate,
      { ...keptCandidate, tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
      {
        id: deleted.recipe.id,
        tenantId: deleted.recipe.tenantId,
        updatedAt: deleted.recipe.updatedAt,
        version: deleted.recipe.version
      },
      {
        id: staleVersion.recipe.id,
        tenantId: staleVersion.recipe.tenantId,
        updatedAt: kept.recipe.updatedAt,
        version: staleVersion.recipe.version
      },
      {
        id: valid.recipe.id,
        tenantId: valid.recipe.tenantId,
        updatedAt: valid.recipe.updatedAt,
        version: valid.recipe.version
      },
      {
        id: valid.recipe.id,
        tenantId: valid.recipe.tenantId,
        updatedAt: valid.recipe.updatedAt,
        version: valid.recipe.version
      }
    ]);

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.candidate.id).toBe(valid.recipe.id);
  });
});
