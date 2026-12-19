import { z } from "zod";
import { operationalDefaults } from "./config.js";
import {
  deletedRecipeClientSchema,
  draftRecipeListItemSchema,
  publishedRecipeClientSchema,
  recipeListItemClientSchema,
  recipeTaxonomyValueSchema,
  recipeVersionSchema,
  recipeVisibilitySchema,
  publishableRecipeContentSchema,
  recipeEditableContentSchema
} from "./recipe.js";

const pageQueryNumberSchema = (maximum: number) =>
  z
    .union([z.number(), z.string().regex(/^[0-9]+$/)])
    .transform((value) =>
      typeof value === "string" ? Number.parseInt(value, 10) : value
    )
    .pipe(z.number().int().min(1).max(maximum));

const hasNoControlCharacters = (value: string): boolean =>
  Array.from(value).every((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && codePoint >= 0x20 && codePoint !== 0x7f;
  });

export const paginationPageQuerySchema = pageQueryNumberSchema(1_000);
export const paginationPageSizeQuerySchema = pageQueryNumberSchema(
  operationalDefaults.browsePageSizeMax
);
export const paginationPageSchema = z.number().int().min(1).max(1_000);
export const paginationPageSizeSchema = z
  .number()
  .int()
  .min(1)
  .max(operationalDefaults.browsePageSizeMax);
export const paginationContinuationTokenSchema = z
  .string()
  .trim()
  .min(1)
  .max(2_048)
  .refine(hasNoControlCharacters, "Control characters are not allowed.");

export const recipeListSortSchema = z.enum([
  "relevance",
  "title-asc",
  "title-desc",
  "updated-desc"
]);
export type RecipeListSort = z.infer<typeof recipeListSortSchema>;

export const recipeListLetterSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]$/, "Letter must be one A-Z character.")
  .transform((letter) => letter.toUpperCase());

const listQueryBaseShape = {
  page: paginationPageQuerySchema.optional(),
  continuation: paginationContinuationTokenSchema.optional(),
  pageSize: paginationPageSizeQuerySchema.default(
    operationalDefaults.browsePageSize
  )
};

function hasExclusivePagination(
  query: {
    page?: number | undefined;
    continuation?: string | undefined;
  },
  context: z.RefinementCtx
): void {
  if (query.page !== undefined && query.continuation !== undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Page and continuation cannot be combined.",
      path: ["continuation"]
    });
  }
}

export const draftListQuerySchema = z
  .object(listQueryBaseShape)
  .strict()
  .superRefine(hasExclusivePagination);
export type DraftListQuery = z.infer<typeof draftListQuerySchema>;

export const recipeListQuerySchema = z
  .object({
    ...listQueryBaseShape,
    query: z.string().trim().max(200).optional(),
    category: recipeTaxonomyValueSchema.optional(),
    tag: recipeTaxonomyValueSchema.optional(),
    letter: recipeListLetterSchema.optional(),
    sort: recipeListSortSchema.default("relevance")
  })
  .strict()
  .superRefine(hasExclusivePagination);
export type RecipeListQuery = z.infer<typeof recipeListQuerySchema>;

export const featuredRecipeQuerySchema = z
  .object({
    count: pageQueryNumberSchema(12).default(6)
  })
  .strict();
export type FeaturedRecipeQuery = z.infer<typeof featuredRecipeQuerySchema>;

export const paginationMetadataSchema = z
  .object({
    page: paginationPageSchema.optional(),
    pageSize: paginationPageSizeSchema,
    itemCount: z
      .number()
      .int()
      .min(0)
      .max(operationalDefaults.browsePageSizeMax),
    totalCount: z.number().int().min(0).optional(),
    hasMore: z.boolean(),
    nextContinuationToken: paginationContinuationTokenSchema.optional()
  })
  .strict()
  .superRefine((pagination, context) => {
    if (pagination.itemCount > pagination.pageSize) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Item count cannot exceed page size.",
        path: ["itemCount"]
      });
    }

    if (
      pagination.totalCount !== undefined &&
      pagination.totalCount < pagination.itemCount
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Total count cannot be below the current item count.",
        path: ["totalCount"]
      });
    }

    if (
      pagination.page !== undefined &&
      pagination.nextContinuationToken !== undefined
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A page response cannot also contain a continuation token.",
        path: ["nextContinuationToken"]
      });
    }

    if (pagination.hasMore && pagination.page === undefined) {
      if (pagination.nextContinuationToken === undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Continuation responses with more items require a next token.",
          path: ["nextContinuationToken"]
        });
      }
    } else if (
      !pagination.hasMore &&
      pagination.nextContinuationToken !== undefined
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A terminal page cannot contain a next continuation token.",
        path: ["nextContinuationToken"]
      });
    }
  });
export type PaginationMetadata = z.infer<typeof paginationMetadataSchema>;

export const recipeFacetValueSchema = z
  .object({
    value: recipeTaxonomyValueSchema,
    count: z.number().int().min(0)
  })
  .strict();
export type RecipeFacetValue = z.infer<typeof recipeFacetValueSchema>;

export const recipeFacetsSchema = z
  .object({
    categories: z.array(recipeFacetValueSchema).max(100),
    tags: z.array(recipeFacetValueSchema).max(100)
  })
  .strict();
export type RecipeFacets = z.infer<typeof recipeFacetsSchema>;

export const recipeListResponseSchema = z
  .object({
    items: z
      .array(recipeListItemClientSchema)
      .max(operationalDefaults.browsePageSizeMax),
    facets: recipeFacetsSchema.optional(),
    pagination: paginationMetadataSchema
  })
  .strict()
  .superRefine((response, context) => {
    if (response.items.length !== response.pagination.itemCount) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Pagination item count must match the returned items.",
        path: ["pagination", "itemCount"]
      });
    }
  });
export type RecipeListResponse = z.infer<typeof recipeListResponseSchema>;

export const featuredRecipeResponseSchema = z
  .object({
    items: z.array(recipeListItemClientSchema).max(12)
  })
  .strict();
export type FeaturedRecipeResponse = z.infer<
  typeof featuredRecipeResponseSchema
>;

export const draftListResponseSchema = z
  .object({
    items: z
      .array(draftRecipeListItemSchema)
      .max(operationalDefaults.browsePageSizeMax),
    pagination: paginationMetadataSchema
  })
  .strict()
  .superRefine((response, context) => {
    if (response.items.length !== response.pagination.itemCount) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Pagination item count must match the returned items.",
        path: ["pagination", "itemCount"]
      });
    }
  });
export type DraftListResponse = z.infer<typeof draftListResponseSchema>;

const requirePatchContent = (
  patch: object,
  context: z.RefinementCtx
): void => {
  if (Object.keys(patch).length === 0) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "At least one editable field is required."
    });
  }
};

export const draftRecipePatchInputSchema = recipeEditableContentSchema
  .partial()
  .strip()
  .superRefine(requirePatchContent);
export type DraftRecipePatchInput = z.infer<
  typeof draftRecipePatchInputSchema
>;

export const strictDraftRecipePatchInputSchema =
  recipeEditableContentSchema
    .partial()
    .strict()
    .superRefine(requirePatchContent);
export type StrictDraftRecipePatchInput = z.infer<
  typeof strictDraftRecipePatchInputSchema
>;

export const publishedRecipePatchInputSchema =
  publishableRecipeContentSchema
    .partial()
    .strip()
    .superRefine(requirePatchContent);
export type PublishedRecipePatchInput = z.infer<
  typeof publishedRecipePatchInputSchema
>;

export const strictPublishedRecipePatchInputSchema =
  publishableRecipeContentSchema
    .partial()
    .strict()
    .superRefine(requirePatchContent);
export type StrictPublishedRecipePatchInput = z.infer<
  typeof strictPublishedRecipePatchInputSchema
>;

export const recipePatchInputSchema = draftRecipePatchInputSchema;
export const strictRecipePatchInputSchema =
  strictDraftRecipePatchInputSchema;
export type RecipePatchInput = DraftRecipePatchInput;
export type StrictRecipePatchInput = StrictDraftRecipePatchInput;

export const draftRecipeUpdateInputSchema = recipeEditableContentSchema
  .extend({
    version: recipeVersionSchema
  })
  .strict();
export type DraftRecipeUpdateInput = z.infer<
  typeof draftRecipeUpdateInputSchema
>;

export const recipeUpdateInputSchema = publishableRecipeContentSchema
  .extend({
    version: recipeVersionSchema
  })
  .strict();
export type RecipeUpdateInput = z.input<typeof recipeUpdateInputSchema>;

export const stripRecipeUpdateInputSchema = publishableRecipeContentSchema
  .extend({
    version: recipeVersionSchema
  })
  .strip();
export type StrippedRecipeUpdateInput = z.infer<
  typeof stripRecipeUpdateInputSchema
>;

export const publishRecipeInputSchema =
  recipeUpdateInputSchema.extend({
    visibility: recipeVisibilitySchema.default("private")
  });
export type PublishRecipeInput = z.input<
  typeof publishRecipeInputSchema
>;

export const deleteRecipeInputSchema = z
  .object({
    version: recipeVersionSchema
  })
  .strict();
export type DeleteRecipeInput = z.infer<typeof deleteRecipeInputSchema>;

export const apiErrorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "IDEMPOTENCY_KEY_REUSED",
  "UNSUPPORTED_MEDIA_TYPE",
  "PAYLOAD_TOO_LARGE",
  "PROPOSAL_THROTTLED",
  "PROPOSAL_FAILED",
  "SEARCH_UNAVAILABLE",
  "SERVICE_UNAVAILABLE",
  "INTERNAL_ERROR"
]);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const safeErrorMessageSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(hasNoControlCharacters, "Control characters are not allowed.");

export const apiErrorFieldIssueSchema = z
  .object({
    path: z.string().trim().min(1).max(256),
    code: z.string().trim().min(1).max(128),
    message: safeErrorMessageSchema
  })
  .strict();
export type ApiErrorFieldIssue = z.infer<typeof apiErrorFieldIssueSchema>;

export const safeErrorDetailsSchema = z
  .object({
    fields: z.array(apiErrorFieldIssueSchema).max(100).optional(),
    retryAfterSeconds: z.number().int().min(0).max(86_400).optional(),
    expectedVersion: recipeVersionSchema.optional(),
    currentVersion: recipeVersionSchema.optional(),
    indexedVersion: recipeVersionSchema.optional(),
    targetVersion: recipeVersionSchema.optional()
  })
  .strict();
export type SafeErrorDetails = z.infer<typeof safeErrorDetailsSchema>;

export const safeErrorEnvelopeSchema = z
  .object({
    error: z
      .object({
        code: apiErrorCodeSchema,
        message: safeErrorMessageSchema,
        details: safeErrorDetailsSchema.optional()
      })
      .strict(),
    requestId: z.string().uuid()
  })
  .strict();
export type SafeErrorEnvelope = z.infer<typeof safeErrorEnvelopeSchema>;

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(16)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);

export const ifMatchHeaderSchema = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine(hasNoControlCharacters, "Control characters are not allowed.");

export const idempotencyHeadersSchema = z
  .object({
    "idempotency-key": idempotencyKeySchema,
    "if-match": ifMatchHeaderSchema.optional()
  })
  .strip();
export type IdempotencyHeaders = z.infer<typeof idempotencyHeadersSchema>;

export const canonicalIdempotencyHeadersSchema = z
  .object({
    "Idempotency-Key": idempotencyKeySchema,
    "If-Match": ifMatchHeaderSchema.optional()
  })
  .strip();
export type CanonicalIdempotencyHeaders = z.infer<
  typeof canonicalIdempotencyHeadersSchema
>;

export const publishRecipeResponseSchema = z
  .object({
    recipe: publishedRecipeClientSchema,
    idempotentReplay: z.boolean()
  })
  .strict();
export type PublishRecipeResponse = z.infer<
  typeof publishRecipeResponseSchema
>;

export const deleteRecipeResponseSchema = z
  .object({
    recipe: deletedRecipeClientSchema
  })
  .strict();
export type DeleteRecipeResponse = z.infer<
  typeof deleteRecipeResponseSchema
>;
