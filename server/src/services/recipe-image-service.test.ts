import { buffer as streamBuffer } from "node:stream/consumers";
import {
  parseRuntimeConfig,
  recipeDraftRetentionMilliseconds,
  type AuthenticatedUser
} from "@ocrecipe/shared";
import { describe, expect, it } from "vitest";
import {
  InMemoryBlobContractFake,
  InMemoryRecipeImageService
} from "../test/blob-contract-fake.js";
import {
  createPng,
  createRecipeImageFixtures
} from "../test/image-fixtures.js";
import { InMemoryRecipeRepository } from "../test/in-memory-recipe-repository.js";
import {
  createAzureRecipeImageService,
  RecipeImageServiceConfigurationError,
  RecipeImageServiceUnavailableError,
  RecipeImageValidationError,
  recipeImageEnvironmentVariableNames
} from "./recipe-image-service.js";
import { runExpiredDraftCleanupBatch } from "./recipe-image-cleanup.js";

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

function draftInput(image: Awaited<ReturnType<InMemoryRecipeImageService["putNew"]>>) {
  return {
    content: {
      title: "Soup",
      ingredients: [],
      instructions: [],
      categories: ["Dinner"],
      tags: []
    },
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

describe("recipe image service", () => {
  it("stores validated images under unpredictable names and streams them in bounds", async () => {
    const contract = new InMemoryBlobContractFake();
    const service = new InMemoryRecipeImageService(contract);
    const first = await service.putNew({
      bytes: createPng(),
      declaredContentType: "image/png"
    });
    const second = await service.putNew({
      bytes: createPng(80, 64),
      declaredContentType: "image/png"
    });
    const opened = await service.read(first.blobName, 10 * 1024 * 1024);

    expect(first).toMatchObject({
      contentType: "image/png",
      width: 64,
      height: 64
    });
    expect(first.byteLength).toBeGreaterThan(0);
    expect(first.checksumSha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(first.blobName).toMatch(
      /^recipe-images\/[0-9a-f-]{36}\/[A-Za-z0-9_-]+$/u
    );
    expect(first.blobName).not.toBe(second.blobName);
    expect(opened).not.toBeNull();
    if (opened === null) {
      throw new Error("Expected the stored image.");
    }
    expect(await streamBuffer(opened.stream)).toEqual(
      createPng()
    );
    await expect(service.read("missing", 1_024)).resolves.toBeNull();
  });

  it("rejects MIME spoofing, unsupported input, invalid dimensions, and oversized bytes", async () => {
    const service = new InMemoryRecipeImageService(
      undefined,
      { maximumBytes: 512 }
    );

    await expect(
      service.putNew({
        bytes: createPng(),
        declaredContentType: "image/jpeg"
      })
    ).rejects.toMatchObject({ code: "UNSUPPORTED_MEDIA_TYPE" });
    await expect(
      service.putNew({
        bytes: Buffer.from("not an image"),
        declaredContentType: "image/png"
      })
    ).rejects.toBeInstanceOf(RecipeImageValidationError);
    await expect(
      service.putNew({
        bytes: createPng(50, 64),
        declaredContentType: "image/png"
      })
    ).rejects.toMatchObject({ code: "INVALID_IMAGE_DIMENSIONS" });
    await expect(
      service.putNew({
        bytes: new Uint8Array(513),
        declaredContentType: "image/png"
      })
    ).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
  });

  it("accepts complete containers for every supported image family", async () => {
    const fixtures = await createRecipeImageFixtures();

    for (const fixture of fixtures) {
      const service = new InMemoryRecipeImageService();
      await expect(
        service.putNew({
          bytes: fixture.bytes,
          declaredContentType: fixture.contentType
        })
      ).resolves.toMatchObject({
        width: 64,
        height: 64
      });
    }
  });

  it("accepts an iPhone-style MPF container declared as JPEG", async () => {
    const fixtures = await createRecipeImageFixtures();
    const mpo = fixtures.find(
      (fixture) => fixture.contentType === "image/mpo"
    );
    if (mpo === undefined) {
      throw new Error("MPO fixture is unavailable.");
    }
    const service = new InMemoryRecipeImageService();

    await expect(
      service.putNew({
        bytes: mpo.bytes,
        declaredContentType: "image/jpeg"
      })
    ).resolves.toMatchObject({
      contentType: "image/jpeg",
      width: 64,
      height: 64
    });
  });

  it("rejects incomplete PNG data and trailing data before storage", async () => {
    const contract = new InMemoryBlobContractFake();
    const service = new InMemoryRecipeImageService(contract);
    const png = createPng();
    const incomplete = png.subarray(0, 33);
    expect(incomplete.byteLength).toBe(33);

    await expect(
      service.putNew({
        bytes: incomplete,
        declaredContentType: "image/png"
      })
    ).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    await expect(
      service.putNew({
        bytes: Buffer.concat([
          png,
          Buffer.from("<script>polyglot()</script>")
        ]),
        declaredContentType: "image/png"
      })
    ).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    expect(contract.names()).toEqual([]);
  });

  it("rejects incomplete JPEG, MPO, GIF, WEBP, BMP, ICO, and TIFF containers", async () => {
    const fixtures = await createRecipeImageFixtures();
    const malformedFamilies = new Set([
      "JPEG",
      "MPO",
      "GIF",
      "WEBP",
      "BMP",
      "ICO",
      "TIFF"
    ]);

    for (const fixture of fixtures) {
      if (!malformedFamilies.has(fixture.label)) {
        continue;
      }
      const contract = new InMemoryBlobContractFake();
      const service = new InMemoryRecipeImageService(contract);
      await expect(
        service.putNew({
          bytes: fixture.bytes.subarray(0, fixture.bytes.length - 1),
          declaredContentType: fixture.contentType
        })
      ).rejects.toBeInstanceOf(RecipeImageValidationError);
      expect(contract.names(), fixture.label).toEqual([]);
    }
  });

  it("rejects trailing bytes for every supported image family", async () => {
    const fixtures = await createRecipeImageFixtures();

    for (const fixture of fixtures) {
      const contract = new InMemoryBlobContractFake();
      const service = new InMemoryRecipeImageService(contract);
      await expect(
        service.putNew({
          bytes: Buffer.concat([
            fixture.bytes,
            Buffer.from("<script>polyglot()</script>")
          ]),
          declaredContentType: fixture.contentType
        })
      ).rejects.toBeInstanceOf(RecipeImageValidationError);
      expect(contract.names(), fixture.label).toEqual([]);
    }
  });

  it("keeps the prior blob intact when a repository replacement commit fails", async () => {
    const contract = new InMemoryBlobContractFake();
    const service = new InMemoryRecipeImageService(contract);
    const previous = await service.putNew({
      bytes: createPng(),
      declaredContentType: "image/png"
    });
    let uploadedBlobName = "";
    const failure = new Error("Commit failed.");

    await expect(
      service.replace({
        previousImage: previous,
        input: {
          bytes: createPng(80, 64),
          declaredContentType: "image/png"
        },
        commit: (image) => {
          uploadedBlobName = image.blobName;
          return Promise.reject(failure);
        }
      })
    ).rejects.toBe(failure);
    await expect(contract.read(previous.blobName)).resolves.not.toBeNull();
    await expect(contract.read(uploadedBlobName)).resolves.toBeNull();
  });

  it("removes the previous blob only after a successful replacement commit", async () => {
    const contract = new InMemoryBlobContractFake();
    const service = new InMemoryRecipeImageService(contract);
    const previous = await service.putNew({
      bytes: createPng(),
      declaredContentType: "image/png"
    });
    const replacement = await service.replace({
      previousImage: previous,
      input: {
        bytes: createPng(96, 64),
        declaredContentType: "image/png"
      },
      commit: (image) => Promise.resolve({ image })
    });

    await expect(contract.read(previous.blobName)).resolves.toBeNull();
    await expect(contract.read(replacement.image.blobName)).resolves.not.toBeNull();
  });

  it("rejects stored blobs that exceed the bounded read limit", async () => {
    const contract = new InMemoryBlobContractFake();
    await contract.write("oversized", {
      bytes: new Uint8Array(128),
      contentType: "image/png"
    });
    const service = new InMemoryRecipeImageService(contract, {
      maximumBytes: 64
    });

    await expect(service.read("oversized", 64)).rejects.toBeInstanceOf(
      RecipeImageServiceUnavailableError
    );
  });

  it("fails closed on Azure image storage configuration", () => {
    const baseEnvironment = {
      [recipeImageEnvironmentVariableNames.endpoint]:
        "https://ocrecipe.example.blob.core.windows.net/",
      [recipeImageEnvironmentVariableNames.containerName]: "recipe-images"
    };

    expect(() =>
      createAzureRecipeImageService({
        runtimeConfig: parseRuntimeConfig({ NODE_ENV: "production" }),
        environment: baseEnvironment
      })
    ).toThrow(RecipeImageServiceConfigurationError);
    expect(() =>
      createAzureRecipeImageService({
        runtimeConfig: parseRuntimeConfig({ NODE_ENV: "production" }),
        environment: {
          ...baseEnvironment,
          [recipeImageEnvironmentVariableNames.endpoint]:
            "https://user:password@ocrecipe.example.blob.core.windows.net/"
        }
      })
    ).toThrow(RecipeImageServiceConfigurationError);
    expect(
      createAzureRecipeImageService({
        runtimeConfig: parseRuntimeConfig({ NODE_ENV: "test" }),
        environment: baseEnvironment
      })
    ).toBeDefined();
  });
});

describe("expired draft image cleanup", () => {
  it("bounds a batch and continues after an individual Blob cleanup failure", async () => {
    let now = startTime;
    const repository = new InMemoryRecipeRepository({
      now: () => new Date(now),
      newId: (() => {
        const ids = [
          "70000000-0000-4000-8000-000000000001",
          "70000000-0000-4000-8000-000000000002",
          "70000000-0000-4000-8000-000000000003"
        ];
        let index = 0;
        return () => {
          const id = ids[index];
          index += 1;
          if (id === undefined) {
            throw new Error("Test ID sequence exhausted.");
          }
          return id;
        };
      })()
    });
    const contract = new InMemoryBlobContractFake();
    const imageService = new InMemoryRecipeImageService(contract);
    for (const [index, user] of [owner, owner, member].entries()) {
      const image = await imageService.putNew({
        bytes: createPng(64 + index, 64),
        declaredContentType: "image/png"
      });
      await repository.createDraft(user, draftInput(image));
    }

    now += recipeDraftRetentionMilliseconds;
    contract.failNext("remove");
    const result = await runExpiredDraftCleanupBatch({
      batchSize: 2,
      imageService,
      recipeRepository: repository,
      tenantId: owner.tenantId
    });
    const remaining = await repository.listExpiredDraftsForCleanup(
      owner.tenantId
    );

    expect(result).toEqual({
      scanned: 2,
      processed: 2,
      failed: 1
    });
    expect(remaining.items).toHaveLength(1);
    expect(contract.names()).toHaveLength(2);
  });
});
