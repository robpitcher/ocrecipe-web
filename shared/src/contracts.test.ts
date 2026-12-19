import { describe, expect, it } from "vitest";
import {
  authenticatedUserSchema,
  clientAuthenticatedUserSchema
} from "./identity.js";
import {
  canonicalIdempotencyHeadersSchema,
  deleteRecipeInputSchema,
  draftRecipePatchInputSchema,
  featuredRecipeResponseSchema,
  idempotencyHeadersSchema,
  paginationMetadataSchema,
  publishRecipeInputSchema,
  recipeListQuerySchema,
  recipeListResponseSchema,
  recipePatchInputSchema,
  safeErrorEnvelopeSchema,
  strictDraftRecipePatchInputSchema,
  strictPublishedRecipePatchInputSchema,
  strictRecipePatchInputSchema,
  stripRecipeUpdateInputSchema
} from "./api.js";
import {
  clientRecipeSchema,
  deletedRecipeServerSchema,
  draftOcrSchema,
  draftRecipeServerSchema,
  imageMetadataSchema,
  publishedRecipeServerSchema,
  recipeContentFromModelProposal,
  recipeDraftRetentionMilliseconds,
  recipeModelProposalSchema,
  searchSyncStateSchema,
  serverImageMetadataSchema
} from "./recipe.js";

const ownerObjectId = "11111111-1111-4111-8111-111111111111";
const tenantId = "22222222-2222-4222-8222-222222222222";
const recipeId = "33333333-3333-4333-8333-333333333333";
const imageId = "44444444-4444-4444-8444-444444444444";
const requestId = "55555555-5555-4555-8555-555555555555";
const createdAt = "2026-01-01T00:00:00.000Z";
const updatedAt = "2026-01-02T00:00:00.000Z";
const publishedAt = "2026-01-02T00:00:00.000Z";
const deletedAt = "2026-01-03T00:00:00.000Z";
const draftExpiresAt = new Date(
  Date.parse(updatedAt) + recipeDraftRetentionMilliseconds
).toISOString();

const clientImage = {
  id: imageId,
  contentType: "image/jpeg",
  byteLength: 12_345,
  width: 800,
  height: 600,
  uploadedAt: createdAt
} as const;

const serverImage = {
  ...clientImage,
  blobName: `recipes/${tenantId}/${recipeId}/${imageId}`,
  checksumSha256: "a".repeat(64)
};

const recipeContent = {
  title: "Crisp vegetable toast",
  description: "A bright and quick lunch.",
  ingredients: ["2 slices bread", "1 cup vegetables"],
  instructions: ["Toast the bread.", "Add the vegetables."],
  categories: ["Lunch"],
  tags: ["quick", "vegetarian"],
  timing: {
    prepMinutes: 5,
    cookMinutes: 10,
    totalMinutes: 15
  },
  servings: 2,
  notes: "Serve immediately.",
  source: "Family notebook"
};

const validDraft = {
  id: recipeId,
  tenantId,
  ownerObjectId,
  ownerDisplayName: "Recipe Creator",
  createdAt,
  updatedAt,
  updatedByObjectId: ownerObjectId,
  updatedByDisplayName: "Recipe Creator",
  version: 1,
  status: "draft",
  ...recipeContent,
  image: serverImage,
  ocr: {
    metadata: {
      provider: "azure-ai-vision",
      status: "succeeded",
      requestedAt: createdAt,
      completedAt: createdAt,
      modelVersion: "4.0"
    },
    raw: {
      text: "Ingredients\nBread\nInstructions\nToast.",
      language: "en",
      lines: [
        {
          text: "Ingredients",
          confidence: 0.99,
          words: [{ text: "Ingredients", confidence: 0.99 }]
        }
      ]
    }
  },
  searchSync: {
    status: "notRequired",
    indexedVersion: null,
    targetVersion: null,
    attemptCount: 0,
    nextAttemptAt: null,
    lastAttemptAt: null,
    lastErrorCategory: null
  },
  draftRetentionDays: 30,
  expiresAt: draftExpiresAt
} as const;

const validPublished = {
  id: recipeId,
  tenantId,
  ownerObjectId,
  ownerDisplayName: "Recipe Creator",
  createdAt,
  updatedAt,
  updatedByObjectId: ownerObjectId,
  updatedByDisplayName: "Recipe Creator",
  version: 2,
  status: "published",
  visibility: "private",
  ...recipeContent,
  publishedAt,
  image: serverImage,
  searchSync: {
    status: "synced",
    indexedVersion: 2,
    targetVersion: 2,
    attemptCount: 1,
    nextAttemptAt: null,
    lastAttemptAt: publishedAt,
    lastErrorCategory: null
  }
} as const;

const validDeleted = {
  id: recipeId,
  tenantId,
  ownerObjectId,
  ownerDisplayName: "Recipe Creator",
  createdAt,
  updatedAt: deletedAt,
  updatedByObjectId: ownerObjectId,
  updatedByDisplayName: "Recipe Creator",
  version: 3,
  status: "deleted",
  publishedAt,
  deletedAt,
  cleanup: {
    image: "succeeded",
    search: "succeeded"
  },
  searchSync: {
    status: "synced",
    indexedVersion: 3,
    targetVersion: 3,
    attemptCount: 1,
    nextAttemptAt: null,
    lastAttemptAt: deletedAt,
    lastErrorCategory: null
  }
} as const;

describe("authenticated identity contracts", () => {
  it("models the server-only Easy Auth identity separately from the client profile", () => {
    expect(
      authenticatedUserSchema.parse({
        objectId: ownerObjectId,
        tenantId,
        displayName: "Recipe Creator",
        principalName: "creator@example.com"
      })
    ).toEqual({
      objectId: ownerObjectId,
      tenantId,
      displayName: "Recipe Creator",
      principalName: "creator@example.com"
    });

    expect(
      clientAuthenticatedUserSchema.safeParse({
        objectId: ownerObjectId,
        tenantId,
        displayName: "Recipe Creator"
      }).success
    ).toBe(false);
  });
});

describe("publish and update input contracts", () => {
  const validPublishInput = {
    ...recipeContent,
    visibility: "private" as const,
    version: 1
  };

  it.each([
    ["title", { title: "   " }],
    ["ingredients", { ingredients: [] }],
    ["instructions", { instructions: [] }]
  ])("rejects a publish missing required %s", (_field, replacement) => {
    expect(
      publishRecipeInputSchema.safeParse({
        ...validPublishInput,
        ...replacement
      }).success
    ).toBe(false);
  });

  it("rejects forbidden ownership and audit fields on strict inputs", () => {
    expect(
      strictRecipePatchInputSchema.safeParse({
        title: "Updated title",
        ownerObjectId,
        updatedAt
      }).success
    ).toBe(false);

    expect(
      strictDraftRecipePatchInputSchema.safeParse({
        title: "Updated title",
        tenantId
      }).success
    ).toBe(false);

    expect(
      deleteRecipeInputSchema.safeParse({
        version: 2,
        ownerObjectId
      }).success
    ).toBe(false);
  });

  it("strips forbidden server fields before returning a usable client patch", () => {
    const parsed = recipePatchInputSchema.parse({
      title: "Updated title",
      ownerObjectId,
      tenantId,
      version: 99,
      updatedAt
    });

    expect(parsed).toEqual({ title: "Updated title" });
    expect(draftRecipePatchInputSchema.parse(parsed)).toEqual(parsed);

    const strippedUpdate = stripRecipeUpdateInputSchema.parse({
      ...validPublishInput,
      status: "published",
      ownerDisplayName: "Impersonated owner",
      searchSync: { status: "synced" }
    });

    expect(strippedUpdate).toEqual(validPublishInput);
  });

  it("does not change visibility when a published patch omits it", () => {
    expect(
      strictPublishedRecipePatchInputSchema.parse({
        title: "Updated title"
      })
    ).toEqual({ title: "Updated title" });
  });
});

describe("recipe lifecycle contracts", () => {
  it("accepts complete draft, published, and tombstoned server states", () => {
    expect(draftRecipeServerSchema.safeParse(validDraft).success).toBe(true);
    expect(publishedRecipeServerSchema.safeParse(validPublished).success).toBe(
      true
    );
    expect(deletedRecipeServerSchema.safeParse(validDeleted).success).toBe(
      true
    );
  });

  it("defaults legacy and omitted published visibility to private", () => {
    const legacyPublished = Object.fromEntries(
      Object.entries(validPublished).filter(
        ([property]) => property !== "visibility"
      )
    );
    const parsed = publishedRecipeServerSchema.parse(legacyPublished);

    expect(parsed.visibility).toBe("private");
    expect(
      publishRecipeInputSchema.parse({
        ...recipeContent,
        version: 1
      }).visibility
    ).toBe("private");
  });

  it("accepts explicit visibility and rejects unknown values", () => {
    expect(
      publishedRecipeServerSchema.parse({
        ...validPublished,
        visibility: "public"
      }).visibility
    ).toBe("public");
    expect(
      publishedRecipeServerSchema.safeParse({
        ...validPublished,
        visibility: "shared"
      }).success
    ).toBe(false);
  });

  it("requires an exact 30-day draft expiry after the latest edit", () => {
    expect(
      draftRecipeServerSchema.safeParse({
        ...validDraft,
        expiresAt: new Date(
          Date.parse(updatedAt) + 29 * 24 * 60 * 60 * 1_000
        ).toISOString()
      }).success
    ).toBe(false);

    expect(
      draftRecipeServerSchema.safeParse({
        ...validDraft,
        expiresAt: undefined
      }).success
    ).toBe(false);
  });

  it("keeps OCR raw data draft-only and content out of tombstones", () => {
    expect(
      publishedRecipeServerSchema.safeParse({
        ...validPublished,
        ocr: validDraft.ocr,
        expiresAt: draftExpiresAt
      }).success
    ).toBe(false);

    expect(
      deletedRecipeServerSchema.safeParse({
        ...validDeleted,
        title: recipeContent.title,
        ingredients: recipeContent.ingredients,
        ocr: validDraft.ocr
      }).success
    ).toBe(false);
  });

  it("models OCR proposals and review fields as completed OCR data", () => {
    expect(
      draftOcrSchema.safeParse({
        ...validDraft.ocr,
        proposal: recipeContent,
        reviewWarnings: {
          fields: ["title", "ingredients", "instructions"]
        }
      }).success
    ).toBe(true);
    expect(
      draftOcrSchema.safeParse({
        metadata: {
          provider: "azure-ai-vision",
          status: "failed",
          requestedAt: createdAt,
          completedAt: createdAt,
          errorCode: "OCR_NO_TEXT"
        },
        proposal: recipeContent
      }).success
    ).toBe(false);
  });

  it("models direct OpenAI proposals without raw OCR", () => {
    expect(
      draftOcrSchema.safeParse({
        metadata: {
          provider: "azure-openai",
          status: "succeeded",
          requestedAt: createdAt,
          completedAt: createdAt,
          modelVersion: "2026-09-22"
        },
        proposal: recipeContent,
        reviewWarnings: {
          fields: ["title", "ingredients"]
        },
        proposalProvenance: {
          provider: "azure-openai",
          status: "succeeded",
          deployment: "recipe-parser",
          modelVersion: "2026-09-22"
        }
      }).success
    ).toBe(true);

    expect(
      draftOcrSchema.safeParse({
        metadata: {
          provider: "azure-openai",
          status: "succeeded",
          requestedAt: createdAt,
          completedAt: createdAt
        },
        raw: validDraft.ocr.raw
      }).success
    ).toBe(false);

    expect(
      draftOcrSchema.safeParse({
        metadata: {
          provider: "azure-openai",
          status: "failed",
          requestedAt: createdAt,
          completedAt: createdAt,
          errorCode: "PARSER_TIMEOUT"
        }
      }).success
    ).toBe(true);

    expect(
      draftOcrSchema.safeParse({
        metadata: {
          provider: "azure-openai",
          status: "failed",
          requestedAt: createdAt,
          completedAt: createdAt,
          errorCode: "OCR_TIMEOUT"
        }
      }).success
    ).toBe(false);
  });

  it("validates model proposals and converts nullable fields", () => {
    const modelProposal = recipeModelProposalSchema.parse({
      title: "Adjacent Recipe Test",
      description: null,
      ingredients: ["2 carrots"],
      instructions: ["Slice the carrots."],
      categories: [],
      tags: [],
      timing: {
        prepMinutes: null,
        cookMinutes: 12,
        totalMinutes: null
      },
      servings: 2,
      notes: null,
      source: null,
      reviewFields: ["ingredients", "ingredients"]
    });

    expect(recipeContentFromModelProposal(modelProposal)).toEqual({
      proposal: {
        title: "Adjacent Recipe Test",
        ingredients: ["2 carrots"],
        instructions: ["Slice the carrots."],
        categories: [],
        tags: [],
        timing: { cookMinutes: 12 },
        servings: 2
      },
      reviewFields: ["ingredients"]
    });
    expect(
      recipeModelProposalSchema.safeParse({
        ...modelProposal,
        extra: "not allowed"
      }).success
    ).toBe(false);
    expect(
      recipeContentFromModelProposal({
        ...modelProposal,
        timing: {
          prepMinutes: null,
          cookMinutes: null,
          totalMinutes: null
        }
      }).proposal
    ).not.toHaveProperty("timing");
  });

  it("models model-parser success and fallback provenance", () => {
    expect(
      draftOcrSchema.safeParse({
        ...validDraft.ocr,
        proposal: recipeContent,
        proposalProvenance: {
          provider: "azure-openai",
          status: "succeeded",
          deployment: "recipe-parser",
          modelVersion: "2026-09-22"
        }
      }).success
    ).toBe(true);
    expect(
      draftOcrSchema.safeParse({
        ...validDraft.ocr,
        proposal: recipeContent,
        proposalProvenance: {
          provider: "azure-openai",
          status: "fallback",
          deployment: "recipe-parser",
          errorCode: "PARSER_TIMEOUT"
        }
      }).success
    ).toBe(true);
    expect(
      draftOcrSchema.safeParse({
        ...validDraft.ocr,
        proposalProvenance: {
          provider: "azure-openai",
          status: "fallback",
          deployment: "recipe-parser",
          errorCode: "PARSER_TIMEOUT"
        }
      }).success
    ).toBe(false);
  });

  it("rejects Search states inconsistent with the lifecycle and retry budget", () => {
    expect(
      publishedRecipeServerSchema.safeParse({
        ...validPublished,
        searchSync: {
          ...validPublished.searchSync,
          targetVersion: 99
        }
      }).success
    ).toBe(false);

    expect(
      searchSyncStateSchema.safeParse({
        status: "cleanupFailed",
        indexedVersion: 2,
        targetVersion: 3,
        attemptCount: 0,
        nextAttemptAt: null,
        lastAttemptAt: deletedAt,
        lastErrorCategory: "UNAVAILABLE"
      }).success
    ).toBe(false);
    expect(
      searchSyncStateSchema.safeParse({
        status: "cleanupFailed",
        indexedVersion: 2,
        targetVersion: 3,
        attemptCount: 9,
        nextAttemptAt: null,
        lastAttemptAt: deletedAt,
        lastErrorCategory: "UNAVAILABLE"
      }).success
    ).toBe(true);
  });

  it("does not expose tenant or owner object IDs through client recipes", () => {
    const clientDraft = {
      id: recipeId,
      ownerDisplayName: "Recipe Creator",
      isOwner: true,
      createdAt,
      updatedAt,
      version: 1,
      status: "draft",
      ...recipeContent,
      image: clientImage,
      ocr: validDraft.ocr,
      searchSync: { status: "notRequired" },
      draftRetentionDays: 30,
      expiresAt: draftExpiresAt
    };

    expect(clientRecipeSchema.safeParse(clientDraft).success).toBe(true);
    expect(
      clientRecipeSchema.safeParse({
        ...clientDraft,
        tenantId,
        ownerObjectId
      }).success
    ).toBe(false);
  });
});

describe("image contracts", () => {
  it("keeps the private Blob name server-only and enforces image bounds", () => {
    expect(imageMetadataSchema.safeParse(clientImage).success).toBe(true);
    expect(serverImageMetadataSchema.safeParse(serverImage).success).toBe(
      true
    );
    expect(
      imageMetadataSchema.safeParse({
        ...clientImage,
        blobName: serverImage.blobName
      }).success
    ).toBe(false);
  });

  it.each([50, 16_001])("rejects unsupported dimension %s", (width) => {
    expect(
      imageMetadataSchema.safeParse({
        ...clientImage,
        width
      }).success
    ).toBe(false);
  });
});

describe("pagination, list, and query contracts", () => {
  const listItem = {
    id: recipeId,
    title: recipeContent.title,
    description: recipeContent.description,
    categories: recipeContent.categories,
    tags: recipeContent.tags,
    timing: recipeContent.timing,
    servings: recipeContent.servings,
    ownerDisplayName: "Recipe Creator",
    isOwner: true,
    visibility: "private",
    image: clientImage,
    firstLetter: "C",
    publishedAt,
    updatedAt,
    version: 2,
    searchSync: { status: "synced" }
  } as const;

  it("coerces bounded query pagination and normalizes A-Z filters", () => {
    expect(
      recipeListQuerySchema.parse({
        query: "toast",
        category: "Lunch",
        letter: "c",
        page: "2",
        pageSize: "24"
      })
    ).toEqual({
      query: "toast",
      category: "Lunch",
      letter: "C",
      page: 2,
      pageSize: 24,
      sort: "relevance"
    });
  });

  it.each([
    [{ page: 0 }],
    [{ page: 1.5 }],
    [{ pageSize: 101 }],
    [{ page: 1, continuation: "opaque-token" }],
    [{ page: true }],
    [{ continuation: "line\nbreak" }]
  ])("rejects malformed pagination query %j", (query) => {
    expect(recipeListQuerySchema.safeParse(query).success).toBe(false);
  });

  it("accepts internally consistent pagination", () => {
    expect(
      recipeListResponseSchema.safeParse({
        items: [listItem],
        facets: {
          categories: [{ value: "Lunch", count: 1 }],
          tags: [{ value: "quick", count: 1 }]
        },
        pagination: {
          page: 1,
          pageSize: 24,
          itemCount: 1,
          totalCount: 1,
          hasMore: false
        }
      }).success
    ).toBe(true);
  });

  it("bounds featured recipe responses", () => {
    expect(
      featuredRecipeResponseSchema.safeParse({
        items: [listItem]
      }).success
    ).toBe(true);
    expect(
      featuredRecipeResponseSchema.safeParse({
        items: Array.from({ length: 13 }, () => listItem)
      }).success
    ).toBe(false);
  });

  it.each([
    {
      page: 0,
      pageSize: 24,
      itemCount: 0,
      totalCount: 0,
      hasMore: false
    },
    {
      pageSize: 24,
      itemCount: 25,
      totalCount: 25,
      hasMore: false
    },
    {
      pageSize: 24,
      itemCount: 0,
      totalCount: 0,
      hasMore: true
    },
    {
      page: 1,
      pageSize: 24,
      itemCount: 0,
      totalCount: 0,
      hasMore: false,
      nextContinuationToken: "unexpected-token"
    },
    {
      page: "1",
      pageSize: 24,
      itemCount: 0,
      totalCount: 0,
      hasMore: false
    }
  ])("rejects malformed pagination metadata %j", (pagination) => {
    expect(paginationMetadataSchema.safeParse(pagination).success).toBe(
      false
    );
  });

  it("rejects pagination counts that disagree with returned items", () => {
    expect(
      recipeListResponseSchema.safeParse({
        items: [listItem],
        pagination: {
          page: 1,
          pageSize: 24,
          itemCount: 0,
          totalCount: 1,
          hasMore: false
        }
      }).success
    ).toBe(false);
  });
});

describe("error and idempotency contracts", () => {
  it("accepts the stable safe error envelope and omits unknown details", () => {
    expect(
      safeErrorEnvelopeSchema.parse({
        error: {
          code: "VALIDATION_ERROR",
          message: "Correct the highlighted fields.",
          details: {
            fields: [
              {
                path: "ingredients",
                code: "required",
                message: "Add at least one ingredient."
              }
            ]
          }
        },
        requestId
      })
    ).toMatchObject({
      error: {
        code: "VALIDATION_ERROR"
      },
      requestId
    });
  });

  it.each([
    {
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request.",
        details: []
      },
      requestId
    },
    {
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request.",
        details: { stack: "sensitive stack trace" }
      },
      requestId
    },
    {
      error: {
        code: "UNDECLARED_CODE",
        message: "Invalid request."
      },
      requestId
    },
    {
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid\nrequest."
      },
      requestId
    },
    {
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request."
      }
    }
  ])("rejects malformed or unsafe error envelope %j", (envelope) => {
    expect(safeErrorEnvelopeSchema.safeParse(envelope).success).toBe(false);
  });

  it("validates normalized and canonical idempotency headers", () => {
    expect(
      idempotencyHeadersSchema.parse({
        "idempotency-key": "publish-2026-01-01-000001",
        "if-match": 'W/"2"',
        authorization: "Bearer must-not-survive"
      })
    ).toEqual({
      "idempotency-key": "publish-2026-01-01-000001",
      "if-match": 'W/"2"'
    });

    expect(
      canonicalIdempotencyHeadersSchema.safeParse({
        "Idempotency-Key": "publish-2026-01-01-000001"
      }).success
    ).toBe(true);
  });

  it.each([
    { "idempotency-key": "short" },
    { "idempotency-key": "publish-2026-01-01\n000001" },
    { "idempotency-key": "publish-2026-01-01-000001\0" }
  ])("rejects malformed idempotency key %j", (headers) => {
    expect(idempotencyHeadersSchema.safeParse(headers).success).toBe(false);
  });
});
