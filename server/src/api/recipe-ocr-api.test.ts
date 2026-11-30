import {
  draftRecipeClientSchema,
  parseRuntimeConfig,
  publishedRecipeClientSchema,
  type AuthenticatedUser,
  type DraftOcr,
  type RecipeEditableContent
} from "@ocrecipe/shared";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type {
  RecipeImageUpload,
  RecipeProposalService
} from "../app-dependencies.js";
import { createApp } from "../app.js";
import { InMemoryBlobContractFake } from "../test/blob-contract-fake.js";
import { InMemoryRecipeImageService } from "../test/blob-contract-fake.js";
import { createPng } from "../test/image-fixtures.js";
import { InMemoryRecipeRepository } from "../test/in-memory-recipe-repository.js";
import {
  createLocalAuthTestApp,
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

const startTime = "2026-03-01T12:00:00.000Z";

class FakeRecipeProposalService implements RecipeProposalService {
  readonly inputs: RecipeImageUpload[] = [];
  readonly #outcomes: DraftOcr[];
  readonly #beforeAnalyze?: () => void;

  constructor(
    outcomes: DraftOcr[],
    beforeAnalyze?: () => void
  ) {
    this.#outcomes = [...outcomes];
    if (beforeAnalyze !== undefined) {
      this.#beforeAnalyze = beforeAnalyze;
    }
  }

  analyze(input: RecipeImageUpload): Promise<DraftOcr> {
    this.inputs.push({
      bytes: Uint8Array.from(input.bytes),
      declaredContentType: input.declaredContentType
    });
    this.#beforeAnalyze?.();
    const outcome = this.#outcomes.shift();
    if (outcome === undefined) {
      return Promise.reject(new Error("No queued proposal outcome."));
    }
    return Promise.resolve(outcome);
  }
}

function successfulProposal(text: string): DraftOcr {
  return {
    metadata: {
      provider: "azure-openai",
      status: "succeeded",
      requestedAt: startTime,
      completedAt: startTime,
      modelVersion: "2026-09-22"
    },
    proposal: {
      title: text,
      ingredients: [],
      instructions: [],
      categories: [],
      tags: []
    },
    proposalProvenance: {
      provider: "azure-openai",
      status: "succeeded",
      deployment: "recipe-parser",
      modelVersion: "2026-09-22"
    }
  };
}

function modelParsedProposal(text: string): DraftOcr {
  return {
    ...successfulProposal(text),
    proposal: {
      title: "Garden Soup",
      description: "A bright weeknight soup.",
      ingredients: ["2 carrots"],
      instructions: ["Simmer until tender."],
      categories: [],
      tags: []
    },
    reviewWarnings: {
      fields: ["title", "ingredients", "instructions"]
    },
    proposalProvenance: {
      provider: "azure-openai",
      status: "succeeded",
      deployment: "recipe-parser",
      modelVersion: "2026-09-22",
      inputTokens: 2_106
    }
  };
}

function failedProposal(
  errorCode:
    | "PARSER_TIMEOUT"
    | "PARSER_THROTTLED"
    | "PARSER_SERVICE_ERROR"
    | "PARSER_IMAGE_UNSUPPORTED"
): DraftOcr {
  return {
    metadata: {
      provider: "azure-openai",
      status: "failed",
      requestedAt: startTime,
      completedAt: startTime,
      errorCode
    }
  };
}

function editableContent(): RecipeEditableContent {
  return {
    title: "Edited Soup",
    description: "A carefully edited description.",
    ingredients: ["Two carrots"],
    instructions: ["Simmer gently."],
    categories: ["Dinner"],
    tags: ["edited"]
  };
}

function recipeFromResponse(body: unknown): unknown {
  if (
    typeof body !== "object" ||
    body === null ||
    !("recipe" in body)
  ) {
    throw new Error("Expected a recipe response.");
  }
  return body.recipe;
}

async function createExistingDraft(
  repository: InMemoryRecipeRepository,
  imageService: InMemoryRecipeImageService
) {
  const image = await imageService.putNew({
    bytes: createPng(),
    declaredContentType: "image/png"
  });
  return repository.createDraft(owner, {
    content: editableContent(),
    image,
    ocr: successfulProposal("Original proposal")
  });
}

describe("recipe proposal draft upload API", () => {
  it("requires authentication and stores a private original before proposal creation", async () => {
    const repository = new InMemoryRecipeRepository();
    const contract = new InMemoryBlobContractFake();
    const imageService = new InMemoryRecipeImageService(contract);
    const ocrService = new FakeRecipeProposalService(
      [
        modelParsedProposal(
          [
            "Garden Soup",
            "Description: A bright weeknight soup.",
            "Ingredients:",
            "- 2 carrots",
            "Instructions:",
            "1. Simmer until tender."
          ].join("\n")
        )
      ],
      () => {
        expect(contract.names()).toHaveLength(1);
      }
    );
    const unauthenticated = createApp({
      config: parseRuntimeConfig({ NODE_ENV: "test" }),
      imageService,
      proposalService: ocrService,
      recipeRepository: repository
    });
    const image = createPng(96, 64);

    const denied = await request(unauthenticated)
      .post("/api/drafts")
      .attach("image", image, {
        contentType: "image/png",
        filename: "recipe.png"
      });

    expect(denied.status).toBe(401);
    expect(ocrService.inputs).toHaveLength(0);
    expect(contract.names()).toHaveLength(0);

    const created = await request(
      createLocalAuthTestApp({
        user: owner,
        imageService,
        proposalService: ocrService,
        recipeRepository: repository
      })
    )
      .post("/api/drafts")
      .attach("image", image, {
        contentType: "image/png",
        filename: "recipe.png"
      });

    expect(created.status).toBe(201);
    expect(created.headers.location).toMatch(/^\/api\/drafts\/[0-9a-f-]+$/u);
    expect(created.body).toMatchObject({
      recipe: {
        title: "Garden Soup",
        description: "A bright weeknight soup.",
        ingredients: ["2 carrots"],
        instructions: ["Simmer until tender."],
        categories: [],
        tags: [],
        status: "draft",
        ocr: {
          metadata: { status: "succeeded" },
          proposal: {
            title: "Garden Soup",
            description: "A bright weeknight soup.",
            ingredients: ["2 carrots"],
            instructions: ["Simmer until tender."],
            categories: [],
            tags: []
          },
          proposalProvenance: {
            provider: "azure-openai",
            status: "succeeded",
            deployment: "recipe-parser",
            modelVersion: "2026-09-22",
            inputTokens: 2_106
          }
        }
      }
    });
    expect(created.body).not.toHaveProperty("recipe.image.blobName");
    expect(ocrService.inputs).toHaveLength(1);
    expect(contract.names()).toHaveLength(1);
    const stored = draftRecipeClientSchema.parse(
      recipeFromResponse(created.body)
    );
    const persisted = await repository.getDraft(owner, stored.id);
    expect(persisted.recipe.title).toBe("Garden Soup");
    expect(persisted.recipe.ocr.proposal).toEqual(stored.ocr.proposal);
  });

  it("rejects oversized and invalid images before calling the proposal service", async () => {
    const repository = new InMemoryRecipeRepository();
    const imageService = new InMemoryRecipeImageService();
    const ocrService = new FakeRecipeProposalService([
      successfulProposal("unused")
    ]);
    const boundedApp = createApp({
      config: parseRuntimeConfig({
        ...createLocalAuthEnvironment(owner),
        IMAGE_MAX_BYTES: "64"
      }),
      imageService,
      proposalService: ocrService,
      recipeRepository: repository
    });
    const app = createLocalAuthTestApp({
      user: owner,
      imageService,
      proposalService: ocrService,
      recipeRepository: repository
    });

    const oversized = await request(boundedApp)
      .post("/api/drafts")
      .attach("image", Buffer.alloc(65), {
        contentType: "image/png",
        filename: "large.png"
      });
    const spoofed = await request(app)
      .post("/api/drafts")
      .attach("image", createPng(), {
        contentType: "image/jpeg",
        filename: "spoofed.jpg"
      });

    expect(oversized.status).toBe(413);
    expect(spoofed.status).toBe(415);
    expect(ocrService.inputs).toHaveLength(0);
    expect(imageService.blobContract.names()).toHaveLength(0);
  });

  it.each([
    "PARSER_TIMEOUT",
    "PARSER_THROTTLED",
    "PARSER_SERVICE_ERROR",
    "PARSER_IMAGE_UNSUPPORTED"
  ] as const)(
    "retains a stored image when OCR finishes as %s",
    async (errorCode) => {
      const repository = new InMemoryRecipeRepository();
      const imageService = new InMemoryRecipeImageService();
      const ocrService = new FakeRecipeProposalService([
        failedProposal(errorCode)
      ]);

      const response = await request(
        createLocalAuthTestApp({
          user: owner,
          imageService,
          proposalService: ocrService,
          recipeRepository: repository
        })
      )
        .post("/api/drafts")
        .attach("image", createPng(), {
          contentType: "image/png",
          filename: "recipe.png"
        });

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        recipe: {
          title: "",
          ocr: {
            metadata: {
              errorCode,
              status: "failed"
            }
          }
        }
      });
      const recipe = draftRecipeClientSchema.parse(
        recipeFromResponse(response.body)
      );
      expect(recipe.ocr).not.toHaveProperty("raw");
      expect(recipe.ocr).not.toHaveProperty("proposal");
      expect(imageService.blobContract.names()).toHaveLength(1);
    }
  );

  it("keeps draft fields while replacing the image and OCR proposal", async () => {
    const repository = new InMemoryRecipeRepository();
    const imageService = new InMemoryRecipeImageService();
    const draft = await createExistingDraft(repository, imageService);
    const priorImage = draft.recipe.image;
    if (priorImage === undefined) {
      throw new Error("Expected an initial draft image.");
    }
    const ocrService = new FakeRecipeProposalService([
      successfulProposal("Fresh recipe proposal")
    ]);

    const response = await request(
      createLocalAuthTestApp({
        user: owner,
        imageService,
        proposalService: ocrService,
        recipeRepository: repository
      })
    )
      .put(`/api/drafts/${draft.recipe.id}/image`)
      .set("If-Match", draft.etag)
      .field("version", String(draft.recipe.version))
      .attach("image", createPng(96, 64), {
        contentType: "image/png",
        filename: "replacement.png"
      });

    expect(response.status).toBe(200);
    const recipe = draftRecipeClientSchema.parse(
      recipeFromResponse(response.body)
    );
    expect(recipe).toMatchObject({
      title: "Edited Soup",
      description: "A carefully edited description.",
      ingredients: ["Two carrots"],
      instructions: ["Simmer gently."],
      image: { width: 96 },
      ocr: {
        proposal: {
          title: "Fresh recipe proposal",
          ingredients: [],
          instructions: [],
          categories: [],
          tags: []
        }
      }
    });
    expect(recipe.image?.id).not.toBe(priorImage.id);
    const stored = await repository.getDraft(owner, draft.recipe.id);
    expect(stored.recipe.ocr.proposal).toEqual(recipe.ocr.proposal);
    expect(stored.recipe.title).toBe("Edited Soup");
    await expect(
      imageService.blobContract.read(priorImage.blobName)
    ).resolves.toBeNull();
  });

  it("leaves the old draft document and image intact when OCR replacement fails", async () => {
    const repository = new InMemoryRecipeRepository();
    const contract = new InMemoryBlobContractFake();
    const imageService = new InMemoryRecipeImageService(contract);
    const draft = await createExistingDraft(repository, imageService);
    const priorImage = draft.recipe.image;
    if (priorImage === undefined) {
      throw new Error("Expected an initial draft image.");
    }
    const priorNames = contract.names();
    const ocrService = new FakeRecipeProposalService([
      failedProposal("PARSER_TIMEOUT")
    ]);

    const response = await request(
      createLocalAuthTestApp({
        user: owner,
        imageService,
        proposalService: ocrService,
        recipeRepository: repository
      })
    )
      .put(`/api/drafts/${draft.recipe.id}/image`)
      .set("If-Match", draft.etag)
      .field("version", String(draft.recipe.version))
      .attach("image", createPng(96, 64), {
        contentType: "image/png",
        filename: "replacement.png"
      });
    const current = await repository.getDraft(owner, draft.recipe.id);

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      error: { code: "PROPOSAL_FAILED" }
    });
    expect(current.recipe).toEqual(draft.recipe);
    expect(current.etag).toBe(draft.etag);
    expect(contract.names()).toEqual(priorNames);
    expect(await contract.read(priorImage.blobName)).not.toBeNull();
  });

  it("does not expose another owner's draft to replacement OCR", async () => {
    const repository = new InMemoryRecipeRepository();
    const imageService = new InMemoryRecipeImageService();
    const draft = await createExistingDraft(repository, imageService);
    const ocrService = new FakeRecipeProposalService([
      successfulProposal("unused")
    ]);

    const response = await request(
      createLocalAuthTestApp({
        user: member,
        imageService,
        proposalService: ocrService,
        recipeRepository: repository
      })
    )
      .put(`/api/drafts/${draft.recipe.id}/image`)
      .set("If-Match", draft.etag)
      .field("version", String(draft.recipe.version))
      .attach("image", createPng(96, 64), {
        contentType: "image/png",
        filename: "replacement.png"
      });

    expect(response.status).toBe(404);
    expect(ocrService.inputs).toHaveLength(0);
    expect(imageService.blobContract.names()).toHaveLength(1);
  });

  it("replaces published images without mutating text or requesting OCR", async () => {
    const repository = new InMemoryRecipeRepository();
    const imageService = new InMemoryRecipeImageService();
    const draft = await createExistingDraft(repository, imageService);
    const published = await repository.publishDraft(
      owner,
      draft.recipe.id,
      {
        ...editableContent(),
        title: "Published Soup",
        ingredients: ["Two carrots"],
        instructions: ["Simmer gently."],
        version: draft.recipe.version
      },
      draft.etag
    );
    const ocrService = new FakeRecipeProposalService([
      successfulProposal("unused")
    ]);

    const response = await request(
      createLocalAuthTestApp({
        user: owner,
        imageService,
        proposalService: ocrService,
        recipeRepository: repository
      })
    )
      .put(`/api/recipes/${published.recipe.id}/image`)
      .set("If-Match", published.etag)
      .field("version", String(published.recipe.version))
      .attach("image", createPng(96, 64), {
        contentType: "image/png",
        filename: "replacement.png"
      });

    expect(response.status).toBe(200);
    const recipe = publishedRecipeClientSchema.parse(
      recipeFromResponse(response.body)
    );
    expect(recipe).toMatchObject({
      title: "Published Soup",
      description: "A carefully edited description.",
      ingredients: ["Two carrots"],
      instructions: ["Simmer gently."],
      image: { width: 96 }
    });
    expect(ocrService.inputs).toHaveLength(0);
  });
});
