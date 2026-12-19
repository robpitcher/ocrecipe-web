import { z } from "zod";
import { operationalDefaults } from "./config.js";
import {
  entraObjectIdSchema,
  tenantIdSchema,
  userDisplayNameSchema
} from "./identity.js";

export const recipeDraftRetentionDays = 30 as const;
export const recipeDraftRetentionMilliseconds =
  recipeDraftRetentionDays * 24 * 60 * 60 * 1_000;
export const maximumListPageSize = operationalDefaults.browsePageSizeMax;

export const recipeLifecycleStatusSchema = z.enum([
  "draft",
  "published",
  "deleted"
]);
export type RecipeLifecycleStatus = z.infer<
  typeof recipeLifecycleStatusSchema
>;

export const isoTimestampSchema = z.string().datetime({ offset: true });
export const recipeIdSchema = z.string().uuid();
export const recipeVersionSchema = z.number().int().min(1);

export const recipeTitleSchema = z.string().trim().max(200);
export const requiredRecipeTitleSchema = recipeTitleSchema.min(1);
export const recipeDescriptionSchema = z.string().trim().max(5_000);
export const recipeTextValueSchema = z.string().trim().max(2_000);
export const requiredRecipeTextValueSchema = recipeTextValueSchema.min(1);
export const recipeTaxonomyValueSchema = z.string().trim().min(1).max(100);

export const recipeTimingSchema = z
  .object({
    prepMinutes: z.number().int().min(1).max(10_080).optional(),
    cookMinutes: z.number().int().min(1).max(10_080).optional(),
    totalMinutes: z.number().int().min(1).max(10_080).optional()
  })
  .strict()
  .refine(
    (timing) => Object.values(timing).some((value) => value !== undefined),
    "At least one timing value must be provided."
  );
export type RecipeTiming = z.infer<typeof recipeTimingSchema>;

export const imageMimeTypes = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/bmp",
  "image/x-ms-bmp",
  "image/webp",
  "image/vnd.microsoft.icon",
  "image/x-icon",
  "image/tiff",
  "image/x-tiff",
  "image/mpo",
  "image/x-mpo"
] as const;

export const imageMimeTypeSchema = z.enum(imageMimeTypes);
export type ImageMimeType = z.infer<typeof imageMimeTypeSchema>;

export const imageMetadataSchema = z
  .object({
    id: z.string().uuid(),
    contentType: imageMimeTypeSchema,
    byteLength: z
      .number()
      .int()
      .min(1)
      .max(operationalDefaults.imageMaxBytes),
    width: z.number().int().min(51).max(16_000),
    height: z.number().int().min(51).max(16_000),
    uploadedAt: isoTimestampSchema
  })
  .strict();
export type ImageMetadata = z.infer<typeof imageMetadataSchema>;

export const serverImageMetadataSchema = imageMetadataSchema
  .extend({
    blobName: z
      .string()
      .min(1)
      .max(512)
      .regex(/^[A-Za-z0-9][A-Za-z0-9/_.=-]*$/),
    checksumSha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional()
  })
  .strict();
export type ServerImageMetadata = z.infer<
  typeof serverImageMetadataSchema
>;

export const recipeVisibilitySchema = z.enum(["public", "private"]);
export type RecipeVisibility = z.infer<typeof recipeVisibilitySchema>;

export const recipeEditableContentSchema = z
  .object({
    title: recipeTitleSchema,
    description: recipeDescriptionSchema.optional(),
    ingredients: z.array(recipeTextValueSchema).max(250),
    instructions: z.array(recipeTextValueSchema).max(250),
    categories: z.array(recipeTaxonomyValueSchema).max(20),
    tags: z.array(recipeTaxonomyValueSchema).max(50),
    timing: recipeTimingSchema.optional(),
    servings: z.number().int().min(1).max(10_000).optional(),
    notes: recipeTextValueSchema.optional(),
    source: recipeTextValueSchema.optional()
  })
  .strict();
export type RecipeEditableContent = z.infer<
  typeof recipeEditableContentSchema
>;

export const ocrReviewFieldSchema = z.enum([
  "title",
  "description",
  "ingredients",
  "instructions",
  "categories",
  "tags",
  "timing",
  "servings",
  "notes",
  "source"
]);
export type OcrReviewField = z.infer<typeof ocrReviewFieldSchema>;

export const recipeModelProposalSchema = z
  .object({
    title: recipeTitleSchema,
    description: recipeDescriptionSchema.nullable(),
    ingredients: z.array(recipeTextValueSchema).max(250),
    instructions: z.array(recipeTextValueSchema).max(250),
    categories: z.array(recipeTaxonomyValueSchema).max(20),
    tags: z.array(recipeTaxonomyValueSchema).max(50),
    timing: z
      .object({
        prepMinutes: z
          .number()
          .int()
          .min(1)
          .max(10_080)
          .nullable(),
        cookMinutes: z
          .number()
          .int()
          .min(1)
          .max(10_080)
          .nullable(),
        totalMinutes: z
          .number()
          .int()
          .min(1)
          .max(10_080)
          .nullable()
      })
      .strict()
      .nullable(),
    servings: z
      .number()
      .int()
      .min(1)
      .max(10_000)
      .nullable(),
    notes: recipeTextValueSchema.nullable(),
    source: recipeTextValueSchema.nullable(),
    reviewFields: z.array(ocrReviewFieldSchema).max(10)
  })
  .strict();
export type RecipeModelProposal = z.infer<
  typeof recipeModelProposalSchema
>;

export function recipeContentFromModelProposal(
  input: unknown
): {
  readonly proposal: RecipeEditableContent;
  readonly reviewFields: readonly OcrReviewField[];
} {
  const modelProposal = recipeModelProposalSchema.parse(input);
  const hasTimingValue =
    modelProposal.timing !== null &&
    Object.values(modelProposal.timing).some(
      (value) => value !== null
    );
  const proposal = recipeEditableContentSchema.parse({
    title: modelProposal.title,
    ...(modelProposal.description === null
      ? {}
      : { description: modelProposal.description }),
    ingredients: modelProposal.ingredients,
    instructions: modelProposal.instructions,
    categories: modelProposal.categories,
    tags: modelProposal.tags,
    ...(!hasTimingValue || modelProposal.timing === null
      ? {}
      : {
          timing: {
            ...(modelProposal.timing.prepMinutes === null
              ? {}
              : {
                  prepMinutes:
                    modelProposal.timing.prepMinutes
                }),
            ...(modelProposal.timing.cookMinutes === null
              ? {}
              : {
                  cookMinutes:
                    modelProposal.timing.cookMinutes
                }),
            ...(modelProposal.timing.totalMinutes === null
              ? {}
              : {
                  totalMinutes:
                    modelProposal.timing.totalMinutes
                })
          }
        }),
    ...(modelProposal.servings === null
      ? {}
      : { servings: modelProposal.servings }),
    ...(modelProposal.notes === null
      ? {}
      : { notes: modelProposal.notes }),
    ...(modelProposal.source === null
      ? {}
      : { source: modelProposal.source })
  });

  return {
    proposal,
    reviewFields: [...new Set(modelProposal.reviewFields)]
  };
}

export const recipeContentSchema = recipeEditableContentSchema
  .extend({
    image: imageMetadataSchema.optional()
  })
  .strict();
export type RecipeContent = z.infer<typeof recipeContentSchema>;

export const publishableRecipeContentSchema = recipeEditableContentSchema
  .extend({
    title: requiredRecipeTitleSchema,
    ingredients: z
      .array(requiredRecipeTextValueSchema)
      .min(1, "At least one ingredient is required.")
      .max(250),
    instructions: z
      .array(requiredRecipeTextValueSchema)
      .min(1, "At least one instruction is required.")
      .max(250),
    visibility: recipeVisibilitySchema
  })
  .strict();
export type PublishableRecipeContent = z.infer<
  typeof publishableRecipeContentSchema
>;

export const ocrProviderSchema = z.enum([
  "azure-ai-vision",
  "azure-openai"
]);
export const ocrStatusSchema = z.enum(["pending", "succeeded", "failed"]);

const hasNoControlCharacters = (value: string): boolean =>
  Array.from(value).every((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && codePoint >= 0x20 && codePoint !== 0x7f;
  });

export const ocrServiceIdentifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine(hasNoControlCharacters, "Control characters are not allowed.");

export const ocrWordSchema = z
  .object({
    text: z.string().max(1_000),
    confidence: z.number().min(0).max(1).optional()
  })
  .strict();
export type OcrWord = z.infer<typeof ocrWordSchema>;

export const ocrLineSchema = z
  .object({
    text: z.string().max(5_000),
    confidence: z.number().min(0).max(1).optional(),
    words: z.array(ocrWordSchema).max(1_000).optional()
  })
  .strict();
export type OcrLine = z.infer<typeof ocrLineSchema>;

export const rawOcrSchema = z
  .object({
    text: z.string().max(200_000),
    language: z.string().trim().min(2).max(32).optional(),
    lines: z.array(ocrLineSchema).max(5_000)
  })
  .strict();
export type RawOcr = z.infer<typeof rawOcrSchema>;

export const ocrReviewWarningsSchema = z
  .object({
    fields: z
      .array(ocrReviewFieldSchema)
      .min(1)
      .max(10)
      .refine(
        (fields) => new Set(fields).size === fields.length,
        "Review fields cannot contain duplicates."
      )
  })
  .strict();
export type OcrReviewWarnings = z.infer<
  typeof ocrReviewWarningsSchema
>;

export const recipeProposalFallbackCodeSchema = z.enum([
  "PARSER_TIMEOUT",
  "PARSER_THROTTLED",
  "PARSER_REFUSED",
  "PARSER_CONTENT_FILTER",
  "PARSER_INVALID_RESPONSE",
  "PARSER_SERVICE_ERROR",
  "PARSER_INPUT_TOO_LARGE",
  "PARSER_IMAGE_UNSUPPORTED"
]);
export type RecipeProposalFallbackCode = z.infer<
  typeof recipeProposalFallbackCodeSchema
>;

export const legacyOcrFailureCodeSchema = z.enum([
  "OCR_TIMEOUT",
  "OCR_THROTTLED",
  "OCR_SERVICE_ERROR",
  "OCR_NO_TEXT"
]);

export const recipeProposalProvenanceSchema = z.discriminatedUnion(
  "status",
  [
    z
      .object({
        provider: z.literal("azure-openai"),
        status: z.literal("succeeded"),
        deployment: ocrServiceIdentifierSchema,
        modelVersion: z.string().trim().min(1).max(64).optional(),
        inputTokens: z
          .number()
          .int()
          .min(0)
          .max(1_100_000)
          .optional()
      })
      .strict(),
    z
      .object({
        provider: z.literal("azure-openai"),
        status: z.literal("fallback"),
        deployment: ocrServiceIdentifierSchema,
        modelVersion: z.string().trim().min(1).max(64).optional(),
        inputTokens: z
          .number()
          .int()
          .min(0)
          .max(1_100_000)
          .optional(),
        errorCode: recipeProposalFallbackCodeSchema
      })
      .strict()
  ]
);
export type RecipeProposalProvenance = z.infer<
  typeof recipeProposalProvenanceSchema
>;

export const ocrMetadataSchema = z.discriminatedUnion("status", [
  z
    .object({
      provider: ocrProviderSchema,
      status: z.literal("pending"),
      requestedAt: isoTimestampSchema
    })
    .strict(),
  z
    .object({
      provider: ocrProviderSchema,
      status: z.literal("succeeded"),
      requestedAt: isoTimestampSchema,
      completedAt: isoTimestampSchema,
      modelVersion: z.string().trim().min(1).max(64).optional(),
      requestId: ocrServiceIdentifierSchema.optional(),
      correlationId: ocrServiceIdentifierSchema.optional()
    })
    .strict(),
  z
    .object({
      provider: ocrProviderSchema,
      status: z.literal("failed"),
      requestedAt: isoTimestampSchema,
      completedAt: isoTimestampSchema,
      errorCode: z.union([
        legacyOcrFailureCodeSchema,
        recipeProposalFallbackCodeSchema
      ]),
      requestId: ocrServiceIdentifierSchema.optional(),
      correlationId: ocrServiceIdentifierSchema.optional()
    })
    .strict()
]);
export type OcrMetadata = z.infer<typeof ocrMetadataSchema>;

export const draftOcrSchema = z
  .object({
    metadata: ocrMetadataSchema,
    raw: rawOcrSchema.optional(),
    proposal: recipeEditableContentSchema.optional(),
    reviewWarnings: ocrReviewWarningsSchema.optional(),
    proposalProvenance:
      recipeProposalProvenanceSchema.optional()
  })
  .strict()
  .superRefine((ocr, context) => {
    if (
      ocr.metadata.status === "succeeded" &&
      ocr.metadata.provider === "azure-ai-vision" &&
      ocr.raw === undefined
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Successful legacy OCR must include raw OCR content.",
        path: ["raw"]
      });
    }

    if (
      ocr.metadata.status === "succeeded" &&
      ocr.metadata.provider === "azure-openai"
    ) {
      if (ocr.raw !== undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Successful OpenAI proposals do not include raw OCR.",
          path: ["raw"]
        });
      }
      if (ocr.proposal === undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Successful OpenAI proposals require recipe content.",
          path: ["proposal"]
        });
      }
      if (ocr.proposalProvenance?.status !== "succeeded") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Successful OpenAI proposals require successful provenance.",
          path: ["proposalProvenance"]
        });
      }
    }

    if (ocr.metadata.status === "failed") {
      if (
        ocr.metadata.provider === "azure-ai-vision" &&
        !legacyOcrFailureCodeSchema.safeParse(
          ocr.metadata.errorCode
        ).success
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Legacy OCR requires a legacy failure code.",
          path: ["metadata", "errorCode"]
        });
      }
      if (
        ocr.metadata.provider === "azure-openai" &&
        !recipeProposalFallbackCodeSchema.safeParse(
          ocr.metadata.errorCode
        ).success
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "OpenAI proposals require a parser failure code.",
          path: ["metadata", "errorCode"]
        });
      }
    }

    if (ocr.metadata.status !== "succeeded" && ocr.raw !== undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Raw OCR is valid only for completed OCR.",
        path: ["raw"]
      });
    }

    if (
      ocr.metadata.status !== "succeeded" &&
      ocr.proposal !== undefined
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "OCR proposals are valid only for completed OCR.",
        path: ["proposal"]
      });
    }

    if (
      ocr.metadata.status !== "succeeded" &&
      ocr.reviewWarnings !== undefined
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "OCR review warnings are valid only for completed OCR.",
        path: ["reviewWarnings"]
      });
    }

    if (
      ocr.proposal === undefined &&
      ocr.reviewWarnings !== undefined
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "OCR review warnings require a proposal.",
        path: ["reviewWarnings"]
      });
    }

    if (
      ocr.proposal === undefined &&
      ocr.proposalProvenance !== undefined
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Proposal provenance requires a proposal.",
        path: ["proposalProvenance"]
      });
    }

    if (
      ocr.metadata.status !== "succeeded" &&
      ocr.proposalProvenance !== undefined
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Proposal provenance is valid only for completed OCR.",
        path: ["proposalProvenance"]
      });
    }

    if (
      ocr.metadata.status !== "pending" &&
      Date.parse(ocr.metadata.completedAt) <
        Date.parse(ocr.metadata.requestedAt)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "OCR cannot complete before it was requested.",
        path: ["metadata", "completedAt"]
      });
    }
  });
export type DraftOcr = z.infer<typeof draftOcrSchema>;

export const searchSyncStatusSchema = z.enum([
  "notRequired",
  "pending",
  "synced",
  "cleanupFailed"
]);
export type SearchSyncStatus = z.infer<typeof searchSyncStatusSchema>;

export const searchSyncErrorCategorySchema = z.enum([
  "THROTTLED",
  "AUTHORIZATION",
  "UNAVAILABLE",
  "INVALID_DOCUMENT",
  "UNKNOWN"
]);
export type SearchSyncErrorCategory = z.infer<
  typeof searchSyncErrorCategorySchema
>;

export const searchSyncStateSchema = z
  .object({
    status: searchSyncStatusSchema,
    indexedVersion: recipeVersionSchema.nullable(),
    targetVersion: recipeVersionSchema.nullable(),
    attemptCount: z.number().int().min(0).max(10),
    nextAttemptAt: isoTimestampSchema.nullable(),
    lastAttemptAt: isoTimestampSchema.nullable(),
    lastErrorCategory: searchSyncErrorCategorySchema.nullable()
  })
  .strict()
  .superRefine((state, context) => {
    if (state.status === "notRequired") {
      if (
        state.indexedVersion !== null ||
        state.targetVersion !== null ||
        state.attemptCount !== 0 ||
        state.nextAttemptAt !== null ||
        state.lastAttemptAt !== null ||
        state.lastErrorCategory !== null
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "A not-required Search state cannot contain sync activity."
        });
      }
      return;
    }

    if (state.targetVersion === null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "An active Search state requires a target version.",
        path: ["targetVersion"]
      });
    }

    if (state.status === "pending" && state.nextAttemptAt === null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Pending Search work requires a next-attempt timestamp.",
        path: ["nextAttemptAt"]
      });
    }

    if (state.status !== "pending" && state.nextAttemptAt !== null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Completed Search states cannot schedule another attempt.",
        path: ["nextAttemptAt"]
      });
    }

    if (
      state.status === "synced" &&
      (state.indexedVersion === null ||
        state.indexedVersion !== state.targetVersion)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A synced Search state must index its target version.",
        path: ["indexedVersion"]
      });
    }

    if (
      state.status === "cleanupFailed" &&
      (state.attemptCount === 0 || state.lastErrorCategory === null)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Terminal cleanup failure requires an attempted reconciliation and an error category."
      });
    }
  });
export type SearchSyncState = z.infer<typeof searchSyncStateSchema>;

export const clientSearchSyncStateSchema = z
  .object({
    status: searchSyncStatusSchema
  })
  .strict();
export type ClientSearchSyncState = z.infer<
  typeof clientSearchSyncStateSchema
>;

export const recipeCleanupPartStatusSchema = z.enum([
  "pending",
  "succeeded",
  "failed",
  "notRequired"
]);
export type RecipeCleanupPartStatus = z.infer<
  typeof recipeCleanupPartStatusSchema
>;

export const recipeCleanupStateSchema = z
  .object({
    image: recipeCleanupPartStatusSchema,
    search: recipeCleanupPartStatusSchema
  })
  .strict()
  .refine((cleanup) => cleanup.image !== "notRequired", {
    message: "OCR-created recipes always have an image cleanup decision.",
    path: ["image"]
  });
export type RecipeCleanupState = z.infer<typeof recipeCleanupStateSchema>;

export const serverOwnedRecipeFieldsSchema = z
  .object({
    id: recipeIdSchema,
    tenantId: tenantIdSchema,
    ownerObjectId: entraObjectIdSchema,
    ownerDisplayName: userDisplayNameSchema,
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    updatedByObjectId: entraObjectIdSchema,
    updatedByDisplayName: userDisplayNameSchema,
    version: recipeVersionSchema
  })
  .strict();
export type ServerOwnedRecipeFields = z.infer<
  typeof serverOwnedRecipeFieldsSchema
>;

export const draftExpiryMetadataSchema = z
  .object({
    draftRetentionDays: z.literal(recipeDraftRetentionDays),
    expiresAt: isoTimestampSchema
  })
  .strict();
export type DraftExpiryMetadata = z.infer<typeof draftExpiryMetadataSchema>;

export const draftRecipeServerSchema = serverOwnedRecipeFieldsSchema
  .extend(recipeEditableContentSchema.shape)
  .extend({
    status: z.literal("draft"),
    image: serverImageMetadataSchema.optional(),
    ocr: draftOcrSchema,
    searchSync: searchSyncStateSchema,
    draftRetentionDays: z.literal(recipeDraftRetentionDays),
    expiresAt: isoTimestampSchema
  })
  .strict()
  .superRefine((draft, context) => {
    if (draft.updatedByObjectId !== draft.ownerObjectId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Only the draft owner can update a draft.",
        path: ["updatedByObjectId"]
      });
    }

    const createdAt = Date.parse(draft.createdAt);
    const updatedAt = Date.parse(draft.updatedAt);
    const expiresAt = Date.parse(draft.expiresAt);

    if (updatedAt < createdAt) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A recipe cannot be updated before it was created.",
        path: ["updatedAt"]
      });
    }

    if (expiresAt - updatedAt !== recipeDraftRetentionMilliseconds) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Draft expiry must be exactly 30 days after the last edit.",
        path: ["expiresAt"]
      });
    }

    if (draft.searchSync.status !== "notRequired") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Drafts must not be synchronized to Search.",
        path: ["searchSync", "status"]
      });
    }
  });
export type DraftRecipeServer = z.infer<typeof draftRecipeServerSchema>;

export const publishedRecipeServerSchema = serverOwnedRecipeFieldsSchema
  .extend(publishableRecipeContentSchema.shape)
  .extend({
    status: z.literal("published"),
    visibility: recipeVisibilitySchema.default("private"),
    image: serverImageMetadataSchema.optional(),
    publishedAt: isoTimestampSchema,
    searchSync: searchSyncStateSchema
  })
  .strict()
  .superRefine((recipe, context) => {
    if (recipe.updatedByObjectId !== recipe.ownerObjectId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Only the recipe owner can update a recipe.",
        path: ["updatedByObjectId"]
      });
    }

    const createdAt = Date.parse(recipe.createdAt);
    const publishedAt = Date.parse(recipe.publishedAt);
    const updatedAt = Date.parse(recipe.updatedAt);

    if (publishedAt < createdAt || updatedAt < publishedAt) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Published recipes require createdAt <= publishedAt <= updatedAt.",
        path: ["publishedAt"]
      });
    }

    if (recipe.searchSync.status === "notRequired") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Published recipes require an observable Search sync state.",
        path: ["searchSync", "status"]
      });
    }

    if (recipe.searchSync.targetVersion !== recipe.version) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Search target version must match the recipe version.",
        path: ["searchSync", "targetVersion"]
      });
    }
  });
export type PublishedRecipeServer = z.infer<
  typeof publishedRecipeServerSchema
>;

export const deletedRecipeServerSchema = serverOwnedRecipeFieldsSchema
  .extend({
    status: z.literal("deleted"),
    publishedAt: isoTimestampSchema.optional(),
    deletedAt: isoTimestampSchema,
    cleanup: recipeCleanupStateSchema,
    searchSync: searchSyncStateSchema
  })
  .strict()
  .superRefine((recipe, context) => {
    if (recipe.updatedByObjectId !== recipe.ownerObjectId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Only the recipe owner can delete a recipe.",
        path: ["updatedByObjectId"]
      });
    }

    const createdAt = Date.parse(recipe.createdAt);
    const deletedAt = Date.parse(recipe.deletedAt);
    const updatedAt = Date.parse(recipe.updatedAt);

    if (deletedAt < createdAt || deletedAt !== updatedAt) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Deletion must occur after creation and be the latest audit update.",
        path: ["deletedAt"]
      });
    }

    if (
      recipe.publishedAt !== undefined &&
      Date.parse(recipe.publishedAt) > deletedAt
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A recipe cannot be published after it was deleted.",
        path: ["publishedAt"]
      });
    }

    const hadSearchProjection = recipe.publishedAt !== undefined;

    if (!hadSearchProjection) {
      if (
        recipe.cleanup.search !== "notRequired" ||
        recipe.searchSync.status !== "notRequired"
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "A deleted draft requires no Search cleanup.",
          path: ["cleanup", "search"]
        });
      }
    } else {
      if (
        recipe.cleanup.search === "notRequired" ||
        recipe.searchSync.status === "notRequired"
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "A deleted published recipe requires Search cleanup.",
          path: ["cleanup", "search"]
        });
      }

      if (recipe.searchSync.targetVersion !== recipe.version) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Search cleanup must target the deletion version.",
          path: ["searchSync", "targetVersion"]
        });
      }

      const expectedCleanupStatus =
        recipe.searchSync.status === "pending"
          ? "pending"
          : recipe.searchSync.status === "cleanupFailed"
            ? "failed"
            : "succeeded";

      if (recipe.cleanup.search !== expectedCleanupStatus) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Search cleanup and Search sync states must agree.",
          path: ["cleanup", "search"]
        });
      }
    }
  });
export type DeletedRecipeServer = z.infer<
  typeof deletedRecipeServerSchema
>;

export const serverRecipeSchema = z.union([
  draftRecipeServerSchema,
  publishedRecipeServerSchema,
  deletedRecipeServerSchema
]);
export type ServerRecipe = z.infer<typeof serverRecipeSchema>;

export const clientSearchSyncStateValueSchema = z.enum([
  "notRequired",
  "pending",
  "synced",
  "cleanupFailed"
]);

const clientRecipeBaseSchema = z.object({
  id: recipeIdSchema,
  ownerDisplayName: userDisplayNameSchema,
  isOwner: z.boolean(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  version: recipeVersionSchema
});

export const draftRecipeClientSchema = clientRecipeBaseSchema
  .extend(recipeEditableContentSchema.shape)
  .extend({
    status: z.literal("draft"),
    isOwner: z.literal(true),
    image: imageMetadataSchema.optional(),
    ocr: draftOcrSchema,
    searchSync: clientSearchSyncStateSchema,
    draftRetentionDays: z.literal(recipeDraftRetentionDays),
    expiresAt: isoTimestampSchema
  })
  .strict()
  .superRefine((draft, context) => {
    if (
      Date.parse(draft.expiresAt) - Date.parse(draft.updatedAt) !==
      recipeDraftRetentionMilliseconds
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Draft expiry must be exactly 30 days after the last edit.",
        path: ["expiresAt"]
      });
    }

    if (draft.searchSync.status !== "notRequired") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Drafts must not be synchronized to Search.",
        path: ["searchSync", "status"]
      });
    }
  });
export type DraftRecipeClient = z.infer<typeof draftRecipeClientSchema>;

export const publishedRecipeClientSchema = clientRecipeBaseSchema
  .extend(publishableRecipeContentSchema.shape)
  .extend({
    status: z.literal("published"),
    visibility: recipeVisibilitySchema,
    image: imageMetadataSchema.optional(),
    publishedAt: isoTimestampSchema,
    searchSync: clientSearchSyncStateSchema
  })
  .strict()
  .superRefine((recipe, context) => {
    if (
      Date.parse(recipe.publishedAt) < Date.parse(recipe.createdAt) ||
      Date.parse(recipe.updatedAt) < Date.parse(recipe.publishedAt)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Published recipes require createdAt <= publishedAt <= updatedAt.",
        path: ["publishedAt"]
      });
    }

    if (recipe.searchSync.status === "notRequired") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Published recipes require a client-visible sync state.",
        path: ["searchSync", "status"]
      });
    }
  });
export type PublishedRecipeClient = z.infer<
  typeof publishedRecipeClientSchema
>;

export const deletedRecipeClientSchema = clientRecipeBaseSchema
  .extend({
    status: z.literal("deleted"),
    publishedAt: isoTimestampSchema.optional(),
    deletedAt: isoTimestampSchema,
    cleanup: recipeCleanupStateSchema,
    searchSync: clientSearchSyncStateSchema
  })
  .strict()
  .superRefine((recipe, context) => {
    if (
      Date.parse(recipe.deletedAt) < Date.parse(recipe.createdAt) ||
      Date.parse(recipe.deletedAt) !== Date.parse(recipe.updatedAt)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Deletion must occur after creation and be the latest audit update.",
        path: ["deletedAt"]
      });
    }

    if (recipe.searchSync.status === "notRequired") {
      if (recipe.publishedAt !== undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Published recipes cannot skip Search deletion.",
          path: ["searchSync", "status"]
        });
      }
    } else if (recipe.publishedAt === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unpublished drafts cannot require Search deletion.",
        path: ["searchSync", "status"]
      });
    }
  });
export type DeletedRecipeClient = z.infer<
  typeof deletedRecipeClientSchema
>;

export const clientRecipeSchema = z.union([
  draftRecipeClientSchema,
  publishedRecipeClientSchema,
  deletedRecipeClientSchema
]);
export type ClientRecipe = z.infer<typeof clientRecipeSchema>;

export const draftRecipeListItemSchema = z
  .object({
    id: recipeIdSchema,
    title: recipeTitleSchema,
    ownerDisplayName: userDisplayNameSchema,
    isOwner: z.literal(true),
    image: imageMetadataSchema.optional(),
    version: recipeVersionSchema,
    updatedAt: isoTimestampSchema,
    expiresAt: isoTimestampSchema,
    draftRetentionDays: z.literal(recipeDraftRetentionDays)
  })
  .strict()
  .superRefine((draft, context) => {
    if (
      Date.parse(draft.expiresAt) - Date.parse(draft.updatedAt) !==
      recipeDraftRetentionMilliseconds
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Draft expiry must be exactly 30 days after the last edit.",
        path: ["expiresAt"]
      });
    }
  });
export type DraftRecipeListItem = z.infer<
  typeof draftRecipeListItemSchema
>;

export const recipeListItemClientSchema = z
  .object({
    id: recipeIdSchema,
    title: requiredRecipeTitleSchema,
    description: recipeDescriptionSchema.optional(),
    categories: z.array(recipeTaxonomyValueSchema).max(20),
    tags: z.array(recipeTaxonomyValueSchema).max(50),
    timing: recipeTimingSchema.optional(),
    servings: z.number().int().min(1).max(10_000).optional(),
    ownerDisplayName: userDisplayNameSchema,
    isOwner: z.boolean(),
    visibility: recipeVisibilitySchema,
    image: imageMetadataSchema.optional(),
    firstLetter: z.string().regex(/^[A-Z0-9]$/),
    publishedAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    version: recipeVersionSchema,
    searchScore: z.number().finite().nonnegative().optional(),
    searchSync: clientSearchSyncStateSchema
  })
  .strict()
  .refine(
    (recipe) =>
      recipe.searchSync.status === "pending" ||
      recipe.searchSync.status === "synced",
    {
      message: "List items require an active published Search state.",
      path: ["searchSync", "status"]
    }
  );
export type RecipeListItemClient = z.infer<
  typeof recipeListItemClientSchema
>;

export const serverOwnedRecipeFieldNames = [
  "id",
  "tenantId",
  "ownerObjectId",
  "ownerDisplayName",
  "createdAt",
  "updatedAt",
  "updatedByObjectId",
  "updatedByDisplayName",
  "publishedAt",
  "deletedAt",
  "version",
  "status",
  "draftRetentionDays",
  "expiresAt",
  "image",
  "ocr",
  "searchSync",
  "cleanup"
] as const;
