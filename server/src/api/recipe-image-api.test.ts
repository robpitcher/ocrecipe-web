import {
  deleteRecipeResponseSchema,
  parseRuntimeConfig,
  publishedRecipeClientSchema,
  type AuthenticatedUser,
  type RecipeEditableContent
} from "@ocrecipe/shared";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type {
  RecipeImageService,
  RecipeSearchSyncPort
} from "../app-dependencies.js";
import { InMemoryRecipeRepository } from "../test/in-memory-recipe-repository.js";
import {
  InMemoryBlobContractFake,
  InMemoryRecipeImageService
} from "../test/blob-contract-fake.js";
import { createPng } from "../test/image-fixtures.js";
import { createLocalAuthEnvironment } from "../test/server-fixtures.js";
import { createApp } from "../app.js";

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

const startTime = Date.parse("2026-03-01T12:00:00.000Z");

function draftContent(): RecipeEditableContent {
  return {
    title: "Soup",
    description: "A soup.",
    ingredients: [],
    instructions: [],
    categories: ["Dinner"],
    tags: ["easy"]
  };
}

function draftInput(image: Awaited<ReturnType<RecipeImageService["putNew"]>>) {
  return {
    content: draftContent(),
    image,
    ocr: {
      metadata: {
        provider: "azure-openai" as const,
        status: "pending" as const,
        requestedAt: new Date(startTime).toISOString()
      }
    }
  };
}

function localApp(
  user: AuthenticatedUser,
  recipeRepository: InMemoryRecipeRepository,
  imageService: InMemoryRecipeImageService,
  options?: {
    readonly environment?: Readonly<Record<string, string>>;
    readonly searchSyncPort?: RecipeSearchSyncPort;
  }
) {
  return createApp({
    config: parseRuntimeConfig({
      ...createLocalAuthEnvironment(user),
      ...options?.environment
    }),
    imageService,
    recipeRepository,
    ...(options?.searchSyncPort === undefined
      ? {}
      : { searchSyncPort: options.searchSyncPort })
  });
}

async function createDraft(
  repository: InMemoryRecipeRepository,
  imageService: InMemoryRecipeImageService,
  bytes = createPng()
) {
  const image = await imageService.putNew({
    bytes,
    declaredContentType: "image/png"
  });
  return repository.createDraft(owner, draftInput(image));
}

function publishInput(version: number) {
  return {
    title: "Published Soup",
    description: "A soup.",
    ingredients: ["One onion"],
    instructions: ["Simmer."],
    categories: ["Dinner"],
    tags: ["easy"],
    visibility: "public" as const,
    version
  };
}

describe("authorized recipe image API", () => {
  it("streams draft images only to the owner and published images to tenant readers", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const imageService = new InMemoryRecipeImageService();
    const imageBytes = createPng();
    const draft = await createDraft(repository, imageService, imageBytes);
    const ownerDraft = localApp(owner, repository, imageService);
    const memberDraft = localApp(member, repository, imageService);

    const ownerRead = await request(ownerDraft).get(
      `/api/drafts/${draft.recipe.id}/image`
    );
    const memberRead = await request(memberDraft).get(
      `/api/drafts/${draft.recipe.id}/image`
    );
    expect(ownerRead.status).toBe(200);
    expect(ownerRead.headers["cache-control"]).toBe(
      "private, no-store, max-age=0"
    );
    expect(ownerRead.headers["x-content-type-options"]).toBe("nosniff");
    expect(ownerRead.headers["content-type"]).toMatch(/^image\/png/u);
    expect(ownerRead.body as Buffer).toEqual(imageBytes);
    expect(memberRead.status).toBe(404);
    expect(ownerRead.headers.location).toBeUndefined();

    const published = await repository.publishDraft(
      owner,
      draft.recipe.id,
      publishInput(draft.recipe.version),
      draft.etag
    );
    const memberPublished = await request(memberDraft).get(
      `/api/recipes/${published.recipe.id}/image`
    );
    expect(memberPublished.status).toBe(200);
    expect(memberPublished.body as Buffer).toEqual(imageBytes);
  });

  it("streams public images anonymously while denying private images", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const imageService = new InMemoryRecipeImageService();
    const imageBytes = createPng();
    const draft = await createDraft(repository, imageService, imageBytes);
    const published = await repository.publishDraft(
      owner,
      draft.recipe.id,
      publishInput(draft.recipe.version),
      draft.etag
    );
    const anonymousApp = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "test" }),
      expectedTenantId: owner.tenantId,
      recipeRepository: repository,
      imageService
    });

    const publicRead = await request(anonymousApp).get(
      `/api/recipes/${published.recipe.id}/image`
    );
    const privateUpdate = await repository.updatePublished(
      owner,
      published.recipe.id,
      {
        ...publishInput(published.recipe.version),
        visibility: "private"
      },
      published.etag
    );
    const privateRead = await request(anonymousApp).get(
      `/api/recipes/${privateUpdate.recipe.id}/image`
    );

    expect(publicRead.status).toBe(200);
    expect(publicRead.body as Buffer).toEqual(imageBytes);
    expect(privateRead.status).toBe(404);
  });

  it("returns not found without a direct URL when the Blob is missing", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const imageService = new InMemoryRecipeImageService();
    const draft = await createDraft(repository, imageService);
    if (draft.recipe.image === undefined) {
      throw new Error("Expected an image.");
    }
    await imageService.remove(draft.recipe.image.blobName);

    const response = await request(
      localApp(owner, repository, imageService)
    ).get(`/api/drafts/${draft.recipe.id}/image`);

    expect(response.status).toBe(404);
    expect(response.headers.location).toBeUndefined();
    expect(JSON.stringify(response.body)).not.toContain("blob.core");
  });

  it("replaces an owned draft image atomically and strips Blob internals", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const imageService = new InMemoryRecipeImageService();
    const draft = await createDraft(repository, imageService);
    const previousBlobName = draft.recipe.image?.blobName;
    if (previousBlobName === undefined) {
      throw new Error("Expected an image.");
    }

    const response = await request(
      localApp(owner, repository, imageService)
    )
      .put(`/api/drafts/${draft.recipe.id}/image`)
      .set("If-Match", draft.etag)
      .field("version", String(draft.recipe.version))
      .attach("image", createPng(96, 64), {
        contentType: "image/png",
        filename: "ignored.png"
      });

    expect(response.status).toBe(200);
    expect(response.headers.etag).not.toBe(draft.etag);
    expect(response.body).toHaveProperty("recipe.version", 2);
    expect(response.body).toHaveProperty("recipe.image.width", 96);
    expect(response.body).not.toHaveProperty("recipe.image.blobName");
    expect(response.body).not.toHaveProperty(
      "recipe.image.checksumSha256"
    );
    await expect(
      imageService.blobContract.read(previousBlobName)
    ).resolves.toBeNull();
    expect(imageService.blobContract.names()).toHaveLength(1);
  });

  it("rejects a stale replacement without deleting the old Blob or leaving an orphan", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const contract = new InMemoryBlobContractFake();
    const imageService = new InMemoryRecipeImageService(contract);
    const draft = await createDraft(repository, imageService);
    const previousBlobName = draft.recipe.image?.blobName;
    if (previousBlobName === undefined) {
      throw new Error("Expected an image.");
    }

    const response = await request(
      localApp(owner, repository, imageService)
    )
      .put(`/api/drafts/${draft.recipe.id}/image`)
      .set("If-Match", '"stale-etag"')
      .field("version", String(draft.recipe.version))
      .attach("image", createPng(80, 64), {
        contentType: "image/png",
        filename: "replacement.png"
      });

    expect(response.status).toBe(409);
    expect(contract.names()).toEqual([previousBlobName]);
    expect((await repository.getDraft(owner, draft.recipe.id)).recipe.version).toBe(1);
  });

  it("rejects spoofed MIME, invalid dimensions, and oversized multipart files", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const imageService = new InMemoryRecipeImageService();
    const draft = await createDraft(repository, imageService);
    const app = localApp(owner, repository, imageService);

    const spoofed = await request(app)
      .put(`/api/drafts/${draft.recipe.id}/image`)
      .set("If-Match", draft.etag)
      .field("version", String(draft.recipe.version))
      .attach("image", createPng(), {
        contentType: "image/jpeg",
        filename: "spoof.jpg"
      });
    const invalidDimensions = await request(app)
      .put(`/api/drafts/${draft.recipe.id}/image`)
      .set("If-Match", draft.etag)
      .field("version", String(draft.recipe.version))
      .attach("image", createPng(50, 64), {
        contentType: "image/png",
        filename: "small.png"
      });

    const boundedApp = localApp(owner, repository, imageService, {
      environment: { IMAGE_MAX_BYTES: "64" }
    });
    const oversized = await request(boundedApp)
      .put(`/api/drafts/${draft.recipe.id}/image`)
      .set("If-Match", draft.etag)
      .field("version", String(draft.recipe.version))
      .attach("image", Buffer.alloc(65), {
        contentType: "image/png",
        filename: "large.png"
      });
    const wrongMediaType = await request(app)
      .put(`/api/drafts/${draft.recipe.id}/image`)
      .set("If-Match", draft.etag)
      .send({ version: draft.recipe.version });

    expect(spoofed.status).toBe(415);
    expect(invalidDimensions.status).toBe(400);
    expect(oversized.status).toBe(413);
    expect(wrongMediaType.status).toBe(415);
    expect(imageService.blobContract.names()).toHaveLength(1);
  });

  it("keeps a published image mutation owner-only and synchronizes a successful replacement", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const imageService = new InMemoryRecipeImageService();
    const draft = await createDraft(repository, imageService);
    const published = await repository.publishDraft(
      owner,
      draft.recipe.id,
      publishInput(draft.recipe.version),
      draft.etag
    );
    const synchronized: string[] = [];
    const searchSyncPort: RecipeSearchSyncPort = {
      upsertPublished(_user, snapshot) {
        synchronized.push(snapshot.recipe.id);
        return {
          outcome: "saved-but-indexing-pending",
          snapshot
        };
      },
      deletePublished(_user, snapshot) {
        return {
          outcome: "saved-but-cleanup-pending",
          snapshot
        };
      }
    };
    const ownerApp = localApp(owner, repository, imageService, {
      searchSyncPort
    });
    const memberApp = localApp(member, repository, imageService, {
      searchSyncPort
    });

    const forbidden = await request(memberApp)
      .put(`/api/recipes/${published.recipe.id}/image`)
      .set("If-Match", published.etag)
      .field("version", String(published.recipe.version))
      .attach("image", createPng(80, 64), {
        contentType: "image/png",
        filename: "member.png"
      });
    expect(imageService.blobContract.names()).toHaveLength(1);
    const replaced = await request(ownerApp)
      .put(`/api/recipes/${published.recipe.id}/image`)
      .set("If-Match", published.etag)
      .field("version", String(published.recipe.version))
      .attach("image", createPng(80, 64), {
        contentType: "image/png",
        filename: "owner.png"
      });

    expect(forbidden.status).toBe(403);
    expect(replaced.status).toBe(200);
    expect(
      publishedRecipeClientSchema.parse(
        (replaced.body as Record<string, unknown>).recipe
      )
    ).toMatchObject({ isOwner: true, version: 3 });
    expect(synchronized).toEqual([published.recipe.id]);
  });

  it("deletes Blob data after tombstoning and records cleanup failures", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const contract = new InMemoryBlobContractFake();
    const imageService = new InMemoryRecipeImageService(contract);
    const draft = await createDraft(repository, imageService);
    contract.failNext("remove");

    const response = await request(
      localApp(owner, repository, imageService)
    )
      .delete(`/api/drafts/${draft.recipe.id}`)
      .set("If-Match", draft.etag)
      .send({ version: draft.recipe.version });
    const body = deleteRecipeResponseSchema.parse(response.body as unknown);
    const afterDelete = await request(
      localApp(owner, repository, imageService)
    ).get(`/api/drafts/${draft.recipe.id}/image`);

    expect(response.status).toBe(200);
    expect(body.recipe.cleanup.image).toBe("failed");
    expect(afterDelete.status).toBe(404);
    expect(contract.names()).toHaveLength(1);
  });

  it("calls the Search deletion port even when published Blob cleanup fails", async () => {
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(startTime)
    });
    const contract = new InMemoryBlobContractFake();
    const imageService = new InMemoryRecipeImageService(contract);
    const draft = await createDraft(repository, imageService);
    const published = await repository.publishDraft(
      owner,
      draft.recipe.id,
      publishInput(draft.recipe.version),
      draft.etag
    );
    const deleted: string[] = [];
    const searchSyncPort: RecipeSearchSyncPort = {
      upsertPublished(_user, snapshot) {
        return {
          outcome: "saved-but-indexing-pending",
          snapshot
        };
      },
      deletePublished(_user, snapshot) {
        deleted.push(snapshot.recipe.id);
        return {
          outcome: "saved-but-cleanup-pending",
          snapshot
        };
      }
    };
    contract.failNext("remove");

    const response = await request(
      localApp(owner, repository, imageService, { searchSyncPort })
    )
      .delete(`/api/recipes/${published.recipe.id}`)
      .set("If-Match", published.etag)
      .send({ version: published.recipe.version });
    const body = deleteRecipeResponseSchema.parse(response.body as unknown);

    expect(response.status).toBe(200);
    expect(body.recipe.cleanup).toMatchObject({
      image: "failed",
      search: "pending"
    });
    expect(deleted).toEqual([published.recipe.id]);
  });
});
