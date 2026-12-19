import {
  deleteRecipeResponseSchema,
  draftListResponseSchema,
  draftRecipeClientSchema,
  parseRuntimeConfig,
  publishRecipeResponseSchema,
  publishedRecipeClientSchema,
  safeErrorEnvelopeSchema,
  type AuthenticatedUser,
  type RecipeEditableContent,
  type RuntimeConfig
} from "@ocrecipe/shared";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import type { RecipeSearchSyncPort } from "../app-dependencies.js";
import { InMemoryRecipeRepository } from "../test/in-memory-recipe-repository.js";
import {
  createEasyAuthHeaders,
  createLocalAuthEnvironment
} from "../test/server-fixtures.js";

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

const otherTenant: AuthenticatedUser = Object.freeze({
  objectId: "44444444-4444-4444-8444-444444444444",
  tenantId: "55555555-5555-4555-8555-555555555555",
  displayName: "Other Tenant",
  principalName: "other@example.test"
});

const startTime = Date.parse("2026-02-01T12:00:00.000Z");

function draftContent(
  title = "Draft Soup",
  description = "Original description."
): RecipeEditableContent {
  return {
    title,
    description,
    ingredients: [],
    instructions: [],
    categories: ["Dinner"],
    tags: ["weeknight"]
  };
}

function createDraftInput() {
  return {
    content: draftContent(),
    image: {
      id: "66666666-6666-4666-8666-666666666666",
      contentType: "image/jpeg" as const,
      byteLength: 256,
      width: 640,
      height: 480,
      uploadedAt: new Date(startTime).toISOString(),
      blobName:
        "recipes/66666666-6666-4666-8666-666666666666/original.jpg",
      checksumSha256: "a".repeat(64)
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

function publishBody(
  version: number,
  description = "Published description."
) {
  return {
    title: "Weeknight Soup",
    description,
    ingredients: ["2 carrots"],
    instructions: ["Simmer until tender."],
    categories: ["Dinner"],
    tags: ["weeknight"],
    visibility: "public" as const,
    version
  };
}

function createLocalApp(
  user: AuthenticatedUser,
  repository: InMemoryRecipeRepository,
  options?: {
    readonly config?: RuntimeConfig;
    readonly searchSyncPort?: RecipeSearchSyncPort;
  }
) {
  return createApp({
    config:
      options?.config ??
      parseRuntimeConfig(createLocalAuthEnvironment(user)),
    recipeRepository: repository,
    ...(options?.searchSyncPort === undefined
      ? {}
      : { searchSyncPort: options.searchSyncPort })
  });
}

function expectSafeError(
  body: unknown,
  code: string
): void {
  const result = safeErrorEnvelopeSchema.safeParse(body);
  expect(result.success).toBe(true);
  if (result.success) {
    expect(result.data.error.code).toBe(code);
  }
}

function bodyRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected an object response body.");
  }
  return value as Record<string, unknown>;
}

describe("authenticated recipe and draft API", () => {
  it("requires Easy Auth and rejects a principal from a different tenant", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    await repository.createDraft(owner, createDraftInput());
    const app = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "test" }),
      expectedTenantId: owner.tenantId,
      recipeRepository: repository
    });

    const unauthenticated = await request(app).get("/api/drafts");
    const wrongTenant = await request(app)
      .get("/api/drafts")
      .set(createEasyAuthHeaders(otherTenant));
    const accepted = await request(app)
      .get("/api/drafts")
      .set(createEasyAuthHeaders(owner));

    expect(unauthenticated.status).toBe(401);
    expect(wrongTenant.status).toBe(401);
    expect(accepted.status).toBe(200);
    expect(
      draftListResponseSchema.parse(accepted.body as unknown).items
    ).toHaveLength(1);
  });

  it("lists and reads only owner drafts while removing server storage fields", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const draft = await repository.createDraft(owner, createDraftInput());
    await repository.createDraft(member, createDraftInput());
    const ownerApp = createLocalApp(owner, repository);
    const memberApp = createLocalApp(member, repository);

    const list = await request(ownerApp).get(
      "/api/drafts?pageSize=1"
    );
    const detail = await request(ownerApp).get(
      `/api/drafts/${draft.recipe.id}`
    );
    const forbiddenRead = await request(memberApp).get(
      `/api/drafts/${draft.recipe.id}`
    );

    expect(list.status).toBe(200);
    const listBody = draftListResponseSchema.parse(list.body as unknown);
    const detailBody = bodyRecord(detail.body as unknown);
    const detailRecipe = draftRecipeClientSchema.parse(detailBody.recipe);

    expect(listBody.items).toHaveLength(1);
    expect(listBody.pagination).toMatchObject({
      itemCount: 1,
      pageSize: 1,
      hasMore: false
    });
    expect(listBody.items[0]).not.toHaveProperty("tenantId");
    expect(listBody.items[0]?.image).not.toHaveProperty("blobName");
    expect(detail.status).toBe(200);
    expect(detail.headers.etag).toBe(draft.etag);
    expect(detail.headers["x-request-id"]).toMatch(
      /^[0-9a-f-]{36}$/u
    );
    expect(detailRecipe).toMatchObject({
      id: draft.recipe.id,
      title: "Draft Soup",
      description: "Original description.",
      isOwner: true,
      status: "draft"
    });
    expect(detailRecipe).not.toHaveProperty("tenantId");
    expect(detailRecipe).not.toHaveProperty("ownerObjectId");
    expect(detailRecipe.image).not.toHaveProperty("blobName");
    expect(detailRecipe.image).not.toHaveProperty(
      "checksumSha256"
    );
    expect(detailRecipe.ocr).toBeDefined();
    expect(forbiddenRead.status).toBe(404);
    expectSafeError(forbiddenRead.body, "NOT_FOUND");
  });

  it("enforces strict draft updates, ownership, version, and quoted ETag", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const draft = await repository.createDraft(owner, createDraftInput());
    const ownerApp = createLocalApp(owner, repository);
    const memberApp = createLocalApp(member, repository);
    const update = {
      title: "Updated Soup",
      description: "Edited description.",
      version: draft.recipe.version
    };

    const forbiddenField = await request(ownerApp)
      .patch(`/api/drafts/${draft.recipe.id}`)
      .set("If-Match", draft.etag)
      .send({ ...update, ownerObjectId: member.objectId });
    const unsafeEtag = await request(ownerApp)
      .patch(`/api/drafts/${draft.recipe.id}`)
      .set("If-Match", draft.etag.slice(1, -1))
      .send(update);
    const nonOwner = await request(memberApp)
      .patch(`/api/drafts/${draft.recipe.id}`)
      .set("If-Match", draft.etag)
      .send(update);
    const updated = await request(ownerApp)
      .patch(`/api/drafts/${draft.recipe.id}`)
      .set("If-Match", draft.etag)
      .send(update);
    const stale = await request(ownerApp)
      .patch(`/api/drafts/${draft.recipe.id}`)
      .set("If-Match", draft.etag)
      .send({
        ...update,
        title: "Stale change",
        version: draft.recipe.version
      });

    expect(forbiddenField.status).toBe(400);
    expect(unsafeEtag.status).toBe(400);
    expect(nonOwner.status).toBe(404);
    expect(updated.status).toBe(200);
    const updatedRecipe = draftRecipeClientSchema.parse(
      bodyRecord(updated.body as unknown).recipe
    );
    expect(updatedRecipe).toMatchObject({
      title: "Updated Soup",
      description: "Edited description.",
      version: 2
    });
    expect(updated.headers.etag).not.toBe(draft.etag);
    expect(stale.status).toBe(409);
    const staleError = safeErrorEnvelopeSchema.parse(stale.body as unknown);
    expect(staleError.error.details).toMatchObject({
      expectedVersion: 1,
      currentVersion: 2
    });
  });

  it("publishes once per key and conflicts on stale reuse", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const draft = await repository.createDraft(owner, createDraftInput());
    const publishedEvents: string[] = [];
    const searchSyncPort: RecipeSearchSyncPort = {
      upsertPublished(_actor, snapshot) {
        publishedEvents.push(snapshot.recipe.id);
        return {
          outcome: "saved-but-indexing-pending",
          snapshot
        };
      },
      deletePublished(_actor, snapshot) {
        return {
          outcome: "saved-but-cleanup-pending",
          snapshot
        };
      }
    };
    const app = createLocalApp(owner, repository, { searchSyncPort });
    const body = publishBody(draft.recipe.version);
    const key = "publish-soup-2026-02-01-000001";

    const invalidPublish = await request(app)
      .post(`/api/drafts/${draft.recipe.id}/publish`)
      .set("Idempotency-Key", "publish-soup-2026-02-01-invalid")
      .send({ ...body, instructions: [] });
    const missingKey = await request(app)
      .post(`/api/drafts/${draft.recipe.id}/publish`)
      .send(body);
    const published = await request(app)
      .post(`/api/drafts/${draft.recipe.id}/publish`)
      .set("Idempotency-Key", key)
      .send(body);
    const replay = await request(app)
      .post(`/api/drafts/${draft.recipe.id}/publish`)
      .set("If-Match", '"obsolete-but-quoted"')
      .set("Idempotency-Key", key)
      .send(body);
    const differentBody = await request(app)
      .post(`/api/drafts/${draft.recipe.id}/publish`)
      .set("If-Match", '"obsolete-but-quoted"')
      .set("Idempotency-Key", key)
      .send({ ...body, description: "A changed retry." });
    const staleDifferentKey = await request(app)
      .post(`/api/drafts/${draft.recipe.id}/publish`)
      .set("If-Match", draft.etag)
      .set("Idempotency-Key", "publish-soup-2026-02-01-000002")
      .send(body);

    expect(invalidPublish.status).toBe(400);
    expect(missingKey.status).toBe(400);
    expect(published.status).toBe(200);
    const publishedBody = publishRecipeResponseSchema.parse(
      published.body as unknown
    );
    expect(publishedBody).toMatchObject({
      idempotentReplay: false,
      recipe: {
        id: draft.recipe.id,
        description: "Published description.",
        status: "published",
        version: 2
      }
    });
    expect(replay.status).toBe(200);
    expect(
      publishRecipeResponseSchema.parse(replay.body as unknown)
    ).toEqual({
      ...publishedBody,
      idempotentReplay: true
    });
    expect(replay.headers.etag).toBe(published.headers.etag);
    expect(differentBody.status).toBe(409);
    expectSafeError(differentBody.body, "IDEMPOTENCY_KEY_REUSED");
    expect(staleDifferentKey.status).toBe(409);
    expectSafeError(staleDifferentKey.body, "CONFLICT");
    expect(publishedEvents).toEqual([draft.recipe.id]);
  });

  it("discards an owned draft as a minimized tombstone", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const draft = await repository.createDraft(owner, createDraftInput());
    const ownerApp = createLocalApp(owner, repository);
    const memberApp = createLocalApp(member, repository);

    const nonOwner = await request(memberApp)
      .delete(`/api/drafts/${draft.recipe.id}`)
      .set("If-Match", draft.etag)
      .send({ version: draft.recipe.version });
    const deleted = await request(ownerApp)
      .delete(`/api/drafts/${draft.recipe.id}`)
      .set("If-Match", draft.etag)
      .send({ version: draft.recipe.version });
    const afterDelete = await request(ownerApp).get(
      `/api/drafts/${draft.recipe.id}`
    );
    const deletedBody = deleteRecipeResponseSchema.parse(
      deleted.body as unknown
    );

    expect(nonOwner.status).toBe(403);
    expect(deleted.status).toBe(200);
    expect(deletedBody.recipe).toMatchObject({
      id: draft.recipe.id,
      status: "deleted",
      version: 2,
      cleanup: {
        image: "pending",
        search: "notRequired"
      }
    });
    expect(deletedBody.recipe).not.toHaveProperty("title");
    expect(deletedBody.recipe).not.toHaveProperty("ocr");
    expect(afterDelete.status).toBe(404);
  });

  it("makes published details tenant-readable and mutations owner-only", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const draft = await repository.createDraft(owner, createDraftInput());
    const published = await repository.publishDraft(
      owner,
      draft.recipe.id,
      publishBody(draft.recipe.version),
      draft.etag
    );
    const ownerApp = createLocalApp(owner, repository);
    const memberApp = createLocalApp(member, repository);
    const otherApp = createLocalApp(otherTenant, repository);

    const memberRead = await request(memberApp).get(
      `/api/recipes/${published.recipe.id}`
    );
    const otherTenantRead = await request(otherApp).get(
      `/api/recipes/${published.recipe.id}`
    );
    const memberPatch = await request(memberApp)
      .patch(`/api/recipes/${published.recipe.id}`)
      .set("If-Match", published.etag)
      .send(
        publishBody(
          published.recipe.version,
          "Tenant member must not edit."
        )
      );
    const ownerPatch = await request(ownerApp)
      .patch(`/api/recipes/${published.recipe.id}`)
      .set("If-Match", published.etag)
      .send({
        description: "Owner-edited description.",
        version: published.recipe.version
      });
    const ownerPatchEtag = ownerPatch.headers.etag;
    if (ownerPatchEtag === undefined) {
      throw new Error("Expected an updated recipe ETag.");
    }
    const deleted = await request(ownerApp)
      .delete(`/api/recipes/${published.recipe.id}`)
      .set("If-Match", ownerPatchEtag)
      .send({ version: 3 });
    const afterDelete = await request(memberApp).get(
      `/api/recipes/${published.recipe.id}`
    );
    const memberRecipe = publishedRecipeClientSchema.parse(
      bodyRecord(memberRead.body as unknown).recipe
    );
    const ownerPatchedRecipe = publishedRecipeClientSchema.parse(
      bodyRecord(ownerPatch.body as unknown).recipe
    );
    const deletedBody = deleteRecipeResponseSchema.parse(
      deleted.body as unknown
    );

    expect(memberRead.status).toBe(200);
    expect(memberRecipe.isOwner).toBe(false);
    expect(otherTenantRead.status).toBe(404);
    expect(memberPatch.status).toBe(403);
    expect(ownerPatch.status).toBe(200);
    expect(ownerPatchedRecipe).toMatchObject({
      description: "Owner-edited description.",
      version: 3
    });
    expect(deleted.status).toBe(200);
    expect(deletedBody.recipe).toMatchObject({
      status: "deleted",
      version: 4
    });
    expect(deletedBody.recipe).not.toHaveProperty("ingredients");
    expect(afterDelete.status).toBe(404);
  });

  it("allows anonymous public reads while keeping private recipes owner-only", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const publicDraft = await repository.createDraft(owner, createDraftInput());
    const privateDraft = await repository.createDraft(owner, {
      ...createDraftInput(),
      content: draftContent("Private Draft Soup")
    });
    const publicRecipe = await repository.publishDraft(
      owner,
      publicDraft.recipe.id,
      publishBody(publicDraft.recipe.version),
      publicDraft.etag
    );
    const privateRecipe = await repository.publishDraft(
      owner,
      privateDraft.recipe.id,
      {
        ...publishBody(privateDraft.recipe.version),
        title: "Private Published Soup",
        visibility: "private"
      },
      privateDraft.etag
    );
    const anonymousApp = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "test" }),
      expectedTenantId: owner.tenantId,
      recipeRepository: repository
    });
    const ownerApp = createLocalApp(owner, repository);
    const memberApp = createLocalApp(member, repository);

    const publicRead = await request(anonymousApp).get(
      `/api/recipes/${publicRecipe.recipe.id}`
    );
    const anonymousPrivateRead = await request(anonymousApp).get(
      `/api/recipes/${privateRecipe.recipe.id}`
    );
    const ownerPrivateRead = await request(ownerApp).get(
      `/api/recipes/${privateRecipe.recipe.id}`
    );
    const memberPrivateRead = await request(memberApp).get(
      `/api/recipes/${privateRecipe.recipe.id}`
    );
    const protectedDrafts = await request(anonymousApp).get("/api/drafts");
    const session = await request(anonymousApp).get("/api/auth/session");

    expect(publicRead.status).toBe(200);
    expect(publicRead.body).toHaveProperty("recipe.visibility", "public");
    expect(publicRead.body).toHaveProperty("recipe.isOwner", false);
    expect(anonymousPrivateRead.status).toBe(404);
    expect(ownerPrivateRead.status).toBe(200);
    expect(ownerPrivateRead.body).toHaveProperty("recipe.isOwner", true);
    expect(memberPrivateRead.status).toBe(404);
    expect(protectedDrafts.status).toBe(401);
    expect(session.status).toBe(200);
    expect(session.body).toEqual({ user: null });
  });

  it("bounds draft pagination and rejects invalid query parameters", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const app = createLocalApp(owner, repository);

    const oversized = await request(app).get(
      "/api/drafts?pageSize=101"
    );
    const unsupportedPage = await request(app).get(
      "/api/drafts?page=2"
    );
    const unavailable = await request(
      createApp({
        config: parseRuntimeConfig(createLocalAuthEnvironment(owner))
      })
    ).get("/api/drafts");

    expect(oversized.status).toBe(400);
    expect(unsupportedPage.status).toBe(400);
    expect(unavailable.status).toBe(503);
    expectSafeError(oversized.body, "VALIDATION_ERROR");
    expectSafeError(unavailable.body, "SERVICE_UNAVAILABLE");
  });
});
