import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response
} from "express";
import multer from "multer";
import {
  deleteRecipeInputSchema,
  draftListQuerySchema,
  draftListResponseSchema,
  draftRecipeUpdateInputSchema,
  featuredRecipeQuerySchema,
  idempotencyKeySchema,
  ifMatchHeaderSchema,
  publishRecipeInputSchema,
  recipeIdSchema,
  recipeListQuerySchema,
  recipeVersionSchema,
  searchSyncStateSchema,
  recipeUpdateInputSchema,
  strictDraftRecipePatchInputSchema,
  strictPublishedRecipePatchInputSchema,
  type AuthenticatedUser,
  type DeletedRecipeServer,
  type DraftRecipePatchInput,
  type DraftRecipeServer,
  type PublishedRecipePatchInput,
  type PublishedRecipeServer,
  type RecipeEditableContent,
  type RuntimeConfig,
  type ServerImageMetadata
} from "@ocrecipe/shared";
import {
  getAuthenticatedUser,
  getOptionalAuthenticatedUser
} from "../auth.js";
import {
  noopRecipeSearchSyncPort,
  type RecipeImageService,
  type RecipeProposalService,
  type RecipeSearchSyncPort,
  type RecipeSearchSyncResult
} from "../app-dependencies.js";
import {
  RecipeRepositoryConflictError,
  RecipeRepositoryDataIntegrityError,
  RecipeRepositoryNotFoundError,
  RecipeRepositoryUnauthorizedError,
  type RecipeRepository,
  type RecipeRepositorySnapshot
} from "../repositories/recipe-repository.js";
import type { RecipeSearchIndexRepository } from "../repositories/recipe-search-index-repository.js";
import {
  getPublishIdempotencyStore,
  type PublishIdempotencyStore
} from "../services/publish-idempotency.js";
import { cleanupDeletedRecipeImage } from "../services/recipe-image-cleanup.js";
import { RecipeImageServiceUnavailableError } from "../services/recipe-image-service.js";
import { RecipeProposalReplacementFailedError } from "../services/recipe-image-proposal-service.js";
import { CosmosRecipeLifecycleValidator } from "../services/recipe-lifecycle-validator.js";
import { RecipeSearchQueryService } from "../services/recipe-search-query-service.js";
import {
  ApiError,
  fieldValidationError,
  validationError
} from "./errors.js";
import {
  toDeletedRecipeClient,
  toDraftRecipeClient,
  toPublishedRecipeClient
} from "./recipe-client.js";

const maximumRecipeJsonBytes = 4 * 1024 * 1024;
const safeIfMatchPattern = /^(?:W\/)?"[\u0021\u0023-\u007e]{1,240}"$/;

export interface CreateRecipeRouterOptions {
  readonly config: RuntimeConfig;
  readonly expectedTenantId?: string;
  readonly allowOptionalAuthentication: RequestHandler;
  readonly imageService?: RecipeImageService;
  readonly proposalService?: RecipeProposalService;
  readonly requireAuthentication: RequestHandler;
  readonly recipeRepository?: RecipeRepository;
  readonly searchIndexRepository?: RecipeSearchIndexRepository;
  readonly publishIdempotencyStore?: PublishIdempotencyStore;
  readonly searchSyncPort?: RecipeSearchSyncPort;
}

function requireRepository(
  repository: RecipeRepository | undefined
): RecipeRepository {
  if (repository === undefined) {
    throw new ApiError({
      code: "SERVICE_UNAVAILABLE",
      message: "Recipe storage is not configured.",
      status: 503
    });
  }

  return repository;
}

function parseRecipeId(request: Request): string {
  const result = recipeIdSchema.safeParse(request.params.id);
  if (!result.success) {
    throw fieldValidationError(
      "id",
      "A valid recipe identifier is required."
    );
  }
  return result.data;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function splitMutationPatch(
  body: unknown
): { readonly patch: Record<string, unknown>; readonly version: number } {
  if (!isRecord(body)) {
    throw fieldValidationError(
      "request",
      "A JSON object is required."
    );
  }
  const { version: unparsedVersion, ...patch } = body;
  const version = recipeVersionSchema.safeParse(unparsedVersion);
  if (!version.success) {
    throw validationError(version.error.issues);
  }
  return { patch, version: version.data };
}

function parseDraftPatch(body: unknown): {
  readonly patch: DraftRecipePatchInput;
  readonly version: number;
} {
  const input = splitMutationPatch(body);
  const patch = strictDraftRecipePatchInputSchema.safeParse(input.patch);
  if (!patch.success) {
    throw validationError(patch.error.issues);
  }
  return { patch: patch.data, version: input.version };
}

function parsePublishedPatch(body: unknown): {
  readonly patch: PublishedRecipePatchInput;
  readonly version: number;
} {
  const input = splitMutationPatch(body);
  const patch =
    strictPublishedRecipePatchInputSchema.safeParse(input.patch);
  if (!patch.success) {
    throw validationError(patch.error.issues);
  }
  return { patch: patch.data, version: input.version };
}

function editableMutationContent(
  recipe: DraftRecipeServer | PublishedRecipeServer
) {
  return {
    title: recipe.title,
    ...(recipe.description === undefined
      ? {}
      : { description: recipe.description }),
    ingredients: [...recipe.ingredients],
    instructions: [...recipe.instructions],
    categories: [...recipe.categories],
    tags: [...recipe.tags],
    ...(recipe.timing === undefined
      ? {}
      : { timing: { ...recipe.timing } }),
    ...(recipe.servings === undefined
      ? {}
      : { servings: recipe.servings }),
    ...(recipe.notes === undefined ? {} : { notes: recipe.notes }),
    ...(recipe.source === undefined ? {} : { source: recipe.source }),
    ...(recipe.status === "published"
      ? { visibility: recipe.visibility }
      : {})
  };
}

function parseIfMatch(request: Request): string {
  const result = ifMatchHeaderSchema.safeParse(request.get("If-Match"));
  if (!result.success || !safeIfMatchPattern.test(result.data)) {
    throw fieldValidationError(
      "If-Match",
      'A quoted If-Match ETag is required.',
      "missing_or_invalid_if_match"
    );
  }
  return result.data;
}

function parseOptionalIfMatch(request: Request): string | undefined {
  const value = request.get("If-Match");
  return value === undefined ? undefined : parseIfMatch(request);
}

function createImageUploadMiddleware(maximumBytes: number) {
  const upload = multer({
    limits: {
      fieldNameSize: 64,
      fieldSize: 64,
      fields: 1,
      fileSize: maximumBytes,
      files: 1,
      headerPairs: 100,
      parts: 2
    },
    storage: multer.memoryStorage()
  }).single("image");

  return (request: Request, response: Response, next: NextFunction) => {
    if (request.is("multipart/form-data") !== "multipart/form-data") {
      next(
        new ApiError({
          code: "UNSUPPORTED_MEDIA_TYPE",
          message: "Use multipart/form-data with one image file.",
          status: 415
        })
      );
      return;
    }
    upload(request, response, (error: unknown) => {
      if (error === undefined) {
        next();
        return;
      }
      if (
        error instanceof multer.MulterError &&
        error.code === "LIMIT_FILE_SIZE"
      ) {
        next(
          new ApiError({
            code: "PAYLOAD_TOO_LARGE",
            message: "The recipe image is too large.",
            status: 413
          })
        );
        return;
      }
      if (error instanceof multer.MulterError) {
        next(
          new ApiError({
            code: "VALIDATION_ERROR",
            message: "The multipart image request is invalid.",
            status: 400
          })
        );
        return;
      }
      next(error);
    });
  };
}

function parseImageFile(request: Request): {
  readonly bytes: Uint8Array;
  readonly declaredContentType: string;
} {
  const file = request.file;
  if (
    file === undefined ||
    file.fieldname !== "image" ||
    file.buffer.length !== file.size ||
    file.buffer.length < 1
  ) {
    throw fieldValidationError(
      "image",
      "One non-empty image file is required."
    );
  }
  const declaredContentType = file.mimetype
    .split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  if (declaredContentType === undefined || declaredContentType.length === 0) {
    throw fieldValidationError(
      "image",
      "A valid image Content-Type is required."
    );
  }

  return {
    bytes: file.buffer,
    declaredContentType
  };
}

function parseNewImageUpload(request: Request): {
  readonly bytes: Uint8Array;
  readonly declaredContentType: string;
} {
  if (!isRecord(request.body) || Object.keys(request.body).length !== 0) {
    throw fieldValidationError(
      "image",
      "Only one multipart image file is allowed."
    );
  }
  return parseImageFile(request);
}

function parseImageUpload(request: Request): {
  readonly declaredContentType: string;
  readonly bytes: Uint8Array;
  readonly version: number;
} {
  const body: unknown = request.body;
  if (
    !isRecord(body) ||
    Object.keys(body).some((key) => key !== "version") ||
    typeof body.version !== "string" ||
    !/^[1-9][0-9]{0,15}$/u.test(body.version)
  ) {
    throw fieldValidationError(
      "version",
      "A numeric multipart version field is required."
    );
  }
  const version = recipeVersionSchema.safeParse(Number(body.version));
  if (!version.success) {
    throw validationError(version.error.issues);
  }

  return {
    ...parseImageFile(request),
    version: version.data
  };
}

function requireImageService(
  imageService: RecipeImageService | undefined
): RecipeImageService {
  if (imageService === undefined) {
    throw new ApiError({
      code: "SERVICE_UNAVAILABLE",
      message: "Recipe image storage is not configured.",
      status: 503
    });
  }
  return imageService;
}

function requireProposalService(
  proposalService: RecipeProposalService | undefined
): RecipeProposalService {
  if (proposalService === undefined) {
    throw new ApiError({
      code: "SERVICE_UNAVAILABLE",
      message: "Recipe proposal creation is not configured.",
      status: 503
    });
  }

  return proposalService;
}

function isPublicRecipeRead(request: Request): boolean {
  if (request.method !== "GET") {
    return false;
  }
  return (
    request.path === "/recipes" ||
    request.path === "/recipes/featured" ||
    /^\/recipes\/[^/]+(?:\/image)?$/u.test(request.path)
  );
}

function publicReadAccess(
  request: Request,
  expectedTenantId: string | undefined
): {
  readonly tenantId: string;
  readonly user?: AuthenticatedUser;
} {
  const user = getOptionalAuthenticatedUser(request);
  const tenantId = user?.tenantId ?? expectedTenantId;
  if (tenantId === undefined) {
    throw new ApiError({
      code: "SERVICE_UNAVAILABLE",
      message: "Recipe tenant configuration is unavailable.",
      status: 503
    });
  }
  return {
    tenantId,
    ...(user === undefined ? {} : { user })
  };
}

function requireSearchQueryService(
  service: RecipeSearchQueryService | undefined
): RecipeSearchQueryService {
  if (service === undefined) {
    throw new ApiError({
      code: "SEARCH_UNAVAILABLE",
      message: "Recipe Search is temporarily unavailable.",
      status: 503,
      retryAfterSeconds: 1,
      details: {
        retryAfterSeconds: 1
      }
    });
  }
  return service;
}

async function removeNewImageQuietly(
  imageService: RecipeImageService,
  image: ServerImageMetadata
): Promise<void> {
  try {
    await imageService.remove(image.blobName);
  } catch {
    // The repository has no reference to the uncommitted image.
  }
}

function requireImage(
  recipe: DraftRecipeServer | PublishedRecipeServer
): ServerImageMetadata {
  if (recipe.image === undefined) {
    throw new ApiError({
      code: "NOT_FOUND",
      message: "The requested resource was not found.",
      status: 404
    });
  }
  return recipe.image;
}

async function streamImage(
  response: Response,
  next: NextFunction,
  service: RecipeImageService,
  image: ServerImageMetadata,
  maximumBytes: number
): Promise<void> {
  const content = await service.read(image.blobName, maximumBytes);
  if (content === null) {
    throw new ApiError({
      code: "NOT_FOUND",
      message: "The requested resource was not found.",
      status: 404
    });
  }
  if (
    content.byteLength !== image.byteLength ||
    content.contentType !== image.contentType
  ) {
    content.stream.destroy();
    throw new RecipeImageServiceUnavailableError();
  }

  response.status(200);
  response.set("Cache-Control", "private, no-store, max-age=0");
  response.set("Content-Disposition", "inline");
  response.set("Content-Length", String(image.byteLength));
  response.set("Content-Type", image.contentType);
  response.set("Cross-Origin-Resource-Policy", "same-site");
  response.set("X-Content-Type-Options", "nosniff");
  let complete = false;
  content.stream.once("end", () => {
    complete = true;
  });
  content.stream.once("error", (error: Error) => {
    if (!response.headersSent) {
      next(error);
      return;
    }
    response.destroy(error);
  });
  response.once("close", () => {
    if (!complete) {
      content.stream.destroy();
    }
  });
  content.stream.pipe(response);
}

function parseIdempotencyKey(request: Request): string {
  const result = idempotencyKeySchema.safeParse(
    request.get("Idempotency-Key")
  );
  if (!result.success) {
    throw fieldValidationError(
      "Idempotency-Key",
      "A valid Idempotency-Key is required."
    );
  }
  return result.data;
}

const requireJsonBody: RequestHandler = (
  request,
  _response,
  next
) => {
  if (request.is("application/json") !== "application/json") {
    next(
      new ApiError({
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: "Use application/json for this request.",
        status: 415
      })
    );
    return;
  }
  next();
};

function setSnapshotHeaders(
  response: Response,
  snapshot: { readonly etag: string }
): void {
  const result = ifMatchHeaderSchema.safeParse(snapshot.etag);
  if (!result.success || !safeIfMatchPattern.test(result.data)) {
    throw new RecipeRepositoryDataIntegrityError();
  }
  response.set("ETag", result.data);
  response.set("Cache-Control", "private, no-store");
}

async function synchronizeSearch<
  TRecipe extends PublishedRecipeServer | DeletedRecipeServer
>(
  fallback: RecipeRepositorySnapshot<TRecipe>,
  operation: () => Promise<RecipeSearchSyncResult<TRecipe>> |
    RecipeSearchSyncResult<TRecipe>
): Promise<RecipeRepositorySnapshot<TRecipe>> {
  try {
    const result = await operation();
    return result.snapshot;
  } catch {
    return fallback;
  }
}

export function createRecipeRouter(options: CreateRecipeRouterOptions) {
  const router = express.Router();
  const repository = options.recipeRepository;
  const idempotencyStore =
    repository === undefined
      ? options.publishIdempotencyStore
      : (options.publishIdempotencyStore ??
        getPublishIdempotencyStore(repository));
  const searchSyncPort =
    options.searchSyncPort ?? noopRecipeSearchSyncPort;
  const searchQueryService =
    repository !== undefined &&
    options.searchIndexRepository !== undefined
      ? new RecipeSearchQueryService(
          options.searchIndexRepository,
          new CosmosRecipeLifecycleValidator(repository)
        )
      : undefined;
  const uploadImage = createImageUploadMiddleware(
    options.config.imageMaxBytes
  );

  router.use((request, response, next) => {
    const middleware = isPublicRecipeRead(request)
      ? options.allowOptionalAuthentication
      : options.requireAuthentication;
    middleware(request, response, next);
  });
  router.use(
    express.json({
      limit: maximumRecipeJsonBytes,
      strict: true
    })
  );

  router.post(
    "/drafts",
    uploadImage,
    async (request, response) => {
      const actor = getAuthenticatedUser(request);
      const recipeRepository = requireRepository(repository);
      const imageService = requireImageService(options.imageService);
      const proposalService = requireProposalService(
        options.proposalService
      );
      const upload = parseNewImageUpload(request);
      const image = await imageService.putNew(upload);
      const snapshot = await (async () => {
        try {
          const ocr = await proposalService.analyze(upload);
          const content: RecipeEditableContent =
            ocr.proposal === undefined
              ? {
                  title: "",
                  ingredients: [],
                  instructions: [],
                  categories: [],
                  tags: []
                }
              : structuredClone(ocr.proposal);
          return await recipeRepository.createDraft(actor, {
            content,
            image,
            ocr
          });
        } catch (error: unknown) {
          await removeNewImageQuietly(imageService, image);
          throw error;
        }
      })();

      setSnapshotHeaders(response, snapshot);
      response.set("Location", `/api/drafts/${snapshot.recipe.id}`);
      response.status(201).json({
        recipe: toDraftRecipeClient(actor, snapshot.recipe)
      });
    }
  );

  router.get("/drafts", async (request, response) => {
    const actor = getAuthenticatedUser(request);
    const recipeRepository = requireRepository(repository);
    const queryResult = draftListQuerySchema.safeParse(request.query);
    if (!queryResult.success) {
      throw validationError(queryResult.error.issues);
    }
    if (
      queryResult.data.page !== undefined &&
      queryResult.data.page > 1
    ) {
      throw fieldValidationError(
        "page",
        "Draft pagination after the first page must use continuation."
      );
    }
    if (queryResult.data.pageSize > options.config.browsePageSizeMax) {
      throw fieldValidationError(
        "pageSize",
        `Page size cannot exceed ${options.config.browsePageSizeMax}.`
      );
    }
    const pageSize =
      request.query.pageSize === undefined
        ? options.config.browsePageSize
        : queryResult.data.pageSize;
    const page = await recipeRepository.listDrafts(actor, {
      pageSize,
      ...(queryResult.data.continuation === undefined
        ? {}
        : { continuationToken: queryResult.data.continuation })
    });
    const body = draftListResponseSchema.parse({
      items: page.items,
      pagination: {
        pageSize: page.pageSize,
        itemCount: page.items.length,
        hasMore: page.hasMore,
        ...(page.nextContinuationToken === undefined
          ? {}
          : { nextContinuationToken: page.nextContinuationToken })
      }
    });

    response.set("Cache-Control", "private, no-store");
    response.status(200).json(body);
  });

  router.get("/drafts/:id", async (request, response) => {
    const actor = getAuthenticatedUser(request);
    const recipeRepository = requireRepository(repository);
    const snapshot = await recipeRepository.getDraft(
      actor,
      parseRecipeId(request)
    );

    setSnapshotHeaders(response, snapshot);
    response.status(200).json({
      recipe: toDraftRecipeClient(actor, snapshot.recipe)
    });
  });

  router.get(
    "/drafts/:id/image",
    async (request, response, next) => {
      const actor = getAuthenticatedUser(request);
      const recipeRepository = requireRepository(repository);
      const snapshot = await recipeRepository.getDraft(
        actor,
        parseRecipeId(request)
      );
      const image = requireImage(snapshot.recipe);
      const service = requireImageService(options.imageService);
      await streamImage(
        response,
        next,
        service,
        image,
        options.config.imageMaxBytes
      );
    }
  );

  router.put(
    "/drafts/:id/image",
    uploadImage,
    async (request, response) => {
      const actor = getAuthenticatedUser(request);
      const recipeRepository = requireRepository(repository);
      const id = parseRecipeId(request);
      const current = await recipeRepository.getDraft(actor, id);
      const service = requireImageService(options.imageService);
      const upload = parseImageUpload(request);
      const etag = parseIfMatch(request);
      const replacement = await service.replace({
        input: {
          bytes: upload.bytes,
          declaredContentType: upload.declaredContentType
        },
        ...(current.recipe.image === undefined
          ? {}
          : { previousImage: current.recipe.image }),
        commit: async (image) => {
          const ocr =
            options.proposalService === undefined
              ? undefined
              : await options.proposalService.analyze(upload);
          if (ocr?.metadata.status === "failed") {
            throw new RecipeProposalReplacementFailedError(
              ocr.metadata
            );
          }
          return recipeRepository.updateDraftImage(
            actor,
            id,
            {
              image,
              ...(ocr === undefined ? {} : { ocr }),
              version: upload.version
            },
            etag
          );
        }
      });

      setSnapshotHeaders(response, replacement.result);
      response.status(200).json({
        recipe: toDraftRecipeClient(actor, replacement.result.recipe)
      });
    }
  );

  router.patch(
    "/drafts/:id",
    requireJsonBody,
    async (request, response) => {
      const actor = getAuthenticatedUser(request);
      const recipeRepository = requireRepository(repository);
      const id = parseRecipeId(request);
      const patch = parseDraftPatch(request.body);
      const current = await recipeRepository.getDraft(actor, id);
      const body = draftRecipeUpdateInputSchema.safeParse({
        ...editableMutationContent(current.recipe),
        ...patch.patch,
        version: patch.version
      });
      if (!body.success) {
        throw validationError(body.error.issues);
      }
      const snapshot = await recipeRepository.updateDraft(
        actor,
        id,
        body.data,
        parseIfMatch(request)
      );

      setSnapshotHeaders(response, snapshot);
      response.status(200).json({
        recipe: toDraftRecipeClient(actor, snapshot.recipe)
      });
    }
  );

  router.post(
    "/drafts/:id/publish",
    requireJsonBody,
    async (request, response) => {
      const actor = getAuthenticatedUser(request);
      const recipeRepository = requireRepository(repository);
      const body = publishRecipeInputSchema.safeParse(request.body);
      if (!body.success) {
        throw validationError(body.error.issues);
      }
      if (idempotencyStore === undefined) {
        throw new ApiError({
          code: "SERVICE_UNAVAILABLE",
          message: "Publish idempotency is not configured.",
          status: 503
        });
      }
      const id = parseRecipeId(request);
      const etag = parseOptionalIfMatch(request);
      const idempotencyKey = parseIdempotencyKey(request);
      const result = await idempotencyStore.execute({
        user: actor,
        id,
        input: body.data,
        etag,
        idempotencyKey,
        operation: async () => {
          try {
            const expectedEtag =
              etag ??
              (
                await recipeRepository.getDraft(actor, id)
              ).etag;
            return await recipeRepository.publishDraft(
              actor,
              id,
              body.data,
              expectedEtag
            );
          } catch (error: unknown) {
            if (!(error instanceof RecipeRepositoryNotFoundError)) {
              throw error;
            }

            try {
              const published = await recipeRepository.getPublished(
                actor,
                id
              );
              if (
                published.recipe.ownerObjectId === actor.objectId &&
                published.recipe.version > body.data.version
              ) {
                throw new RecipeRepositoryConflictError(
                  body.data.version,
                  published.recipe.version
                );
              }
            } catch (recheckError: unknown) {
              if (
                recheckError instanceof RecipeRepositoryConflictError
              ) {
                throw recheckError;
              }
            }
            throw error;
          }
        }
      });

      const committed = {
        recipe: result.recipe,
        etag: result.etag
      };
      const snapshot = result.idempotentReplay
        ? await recipeRepository.getPublished(actor, id)
        : await synchronizeSearch(
            committed,
            () =>
              searchSyncPort.upsertPublished(actor, committed)
          );
      setSnapshotHeaders(response, snapshot);
      response.set("Location", `/api/recipes/${result.recipe.id}`);
      response.status(200).json({
        recipe: toPublishedRecipeClient(actor, snapshot.recipe),
        idempotentReplay: result.idempotentReplay
      });
    }
  );

  router.delete(
    "/drafts/:id",
    requireJsonBody,
    async (request, response) => {
      const actor = getAuthenticatedUser(request);
      const recipeRepository = requireRepository(repository);
      const body = deleteRecipeInputSchema.safeParse(request.body);
      if (!body.success) {
        throw validationError(body.error.issues);
      }
      const id = parseRecipeId(request);
      const current = await recipeRepository.getOwnedDraft(actor, id);
      const tombstone = await recipeRepository.tombstoneRecipe(
        actor,
        id,
        body.data,
        parseIfMatch(request)
      );
      const cleanup = await cleanupDeletedRecipeImage({
        recipeRepository,
        snapshot: tombstone,
        ...(options.imageService === undefined
          ? {}
          : { imageService: options.imageService }),
        ...(current.recipe.image === undefined
          ? {}
          : { image: current.recipe.image })
      });
      const snapshot = cleanup.snapshot;

      if (snapshot.recipe.searchSync.status !== "notRequired") {
        const synchronized = await synchronizeSearch(
          snapshot,
          () => searchSyncPort.deletePublished(actor, snapshot)
        );
        setSnapshotHeaders(response, synchronized);
        response.status(200).json({
          recipe: toDeletedRecipeClient(
            actor,
            synchronized.recipe
          )
        });
        return;
      }
      setSnapshotHeaders(response, snapshot);
      response.status(200).json({
        recipe: toDeletedRecipeClient(actor, snapshot.recipe)
      });
    }
  );

  router.get("/recipes", async (request, response) => {
    const queryResult = recipeListQuerySchema.safeParse(request.query);
    if (!queryResult.success) {
      throw validationError(queryResult.error.issues);
    }
    const pageSize =
      request.query.pageSize === undefined
        ? options.config.browsePageSize
        : queryResult.data.pageSize;
    if (pageSize > options.config.browsePageSizeMax) {
      throw fieldValidationError(
        "pageSize",
        `Page size cannot exceed ${options.config.browsePageSizeMax}.`
      );
    }
    const access = publicReadAccess(request, options.expectedTenantId);
    const service = requireSearchQueryService(searchQueryService);
    const body = await service.list(access, {
      ...queryResult.data,
      pageSize
    });

    response.set("Cache-Control", "private, no-store");
    response.status(200).json(body);
  });

  router.get("/recipes/featured", async (request, response) => {
    const queryResult = featuredRecipeQuerySchema.safeParse(
      request.query
    );
    if (!queryResult.success) {
      throw validationError(queryResult.error.issues);
    }
    const access = publicReadAccess(request, options.expectedTenantId);
    const service = requireSearchQueryService(searchQueryService);
    const body = await service.featured(access, queryResult.data);

    response.set("Cache-Control", "private, no-store");
    response.status(200).json(body);
  });

  router.get("/recipes/:id", async (request, response) => {
    const access = publicReadAccess(request, options.expectedTenantId);
    const recipeRepository = requireRepository(repository);
    const snapshot = await recipeRepository.getPublished(
      {
        tenantId: access.tenantId,
        ...(access.user === undefined
          ? {}
          : { objectId: access.user.objectId })
      },
      parseRecipeId(request)
    );

    setSnapshotHeaders(response, snapshot);
    response.status(200).json({
      recipe: toPublishedRecipeClient(access.user, snapshot.recipe)
    });
  });

  router.get(
    "/recipes/:id/status",
    async (request, response) => {
      const actor = getAuthenticatedUser(request);
      const recipeRepository = requireRepository(repository);
      const snapshot =
        await recipeRepository.getOwnedRecipeSearchStatus(
          actor,
          parseRecipeId(request)
        );

      setSnapshotHeaders(response, snapshot);
      response.status(200).json({
        searchSync: searchSyncStateSchema.parse(
          snapshot.recipe.searchSync
        ),
        recipe:
          snapshot.recipe.status === "published"
            ? toPublishedRecipeClient(actor, snapshot.recipe)
            : toDeletedRecipeClient(actor, snapshot.recipe)
      });
    }
  );

  router.get(
    "/recipes/:id/image",
    async (request, response, next) => {
      const access = publicReadAccess(request, options.expectedTenantId);
      const recipeRepository = requireRepository(repository);
      const snapshot = await recipeRepository.getPublished(
        {
          tenantId: access.tenantId,
          ...(access.user === undefined
            ? {}
            : { objectId: access.user.objectId })
        },
        parseRecipeId(request)
      );
      const image = requireImage(snapshot.recipe);
      const service = requireImageService(options.imageService);
      await streamImage(
        response,
        next,
        service,
        image,
        options.config.imageMaxBytes
      );
    }
  );

  router.put(
    "/recipes/:id/image",
    uploadImage,
    async (request, response) => {
      const actor = getAuthenticatedUser(request);
      const recipeRepository = requireRepository(repository);
      const id = parseRecipeId(request);
      const current = await recipeRepository.getPublished(actor, id);
      if (current.recipe.ownerObjectId !== actor.objectId) {
        throw new RecipeRepositoryUnauthorizedError();
      }
      const service = requireImageService(options.imageService);
      const upload = parseImageUpload(request);
      const etag = parseIfMatch(request);
      const replacement = await service.replace({
        input: {
          bytes: upload.bytes,
          declaredContentType: upload.declaredContentType
        },
        ...(current.recipe.image === undefined
          ? {}
          : { previousImage: current.recipe.image }),
        commit: (image) =>
          recipeRepository.updatePublishedImage(
            actor,
            id,
            {
              image,
              version: upload.version
            },
            etag
          )
      });

      const synchronized = await synchronizeSearch(
        replacement.result,
        () =>
          searchSyncPort.upsertPublished(
            actor,
            replacement.result
          )
      );
      setSnapshotHeaders(response, synchronized);
      response.status(200).json({
        recipe: toPublishedRecipeClient(
          actor,
          synchronized.recipe
        )
      });
    }
  );

  router.patch(
    "/recipes/:id",
    requireJsonBody,
    async (request, response) => {
      const actor = getAuthenticatedUser(request);
      const recipeRepository = requireRepository(repository);
      const id = parseRecipeId(request);
      const patch = parsePublishedPatch(request.body);
      const current = await recipeRepository.getPublished(actor, id);
      const body = recipeUpdateInputSchema.safeParse({
        ...editableMutationContent(current.recipe),
        ...patch.patch,
        version: patch.version
      });
      if (!body.success) {
        throw validationError(body.error.issues);
      }
      const snapshot = await recipeRepository.updatePublished(
        actor,
        id,
        body.data,
        parseIfMatch(request)
      );

      const synchronized = await synchronizeSearch(
        snapshot,
        () => searchSyncPort.upsertPublished(actor, snapshot)
      );
      setSnapshotHeaders(response, synchronized);
      response.status(200).json({
        recipe: toPublishedRecipeClient(actor, synchronized.recipe)
      });
    }
  );

  router.delete(
    "/recipes/:id",
    requireJsonBody,
    async (request, response) => {
      const actor = getAuthenticatedUser(request);
      const recipeRepository = requireRepository(repository);
      const body = deleteRecipeInputSchema.safeParse(request.body);
      if (!body.success) {
        throw validationError(body.error.issues);
      }
      const id = parseRecipeId(request);
      const current = await recipeRepository.getPublished(actor, id);
      const tombstone = await recipeRepository.tombstoneRecipe(
        actor,
        id,
        body.data,
        parseIfMatch(request)
      );
      const cleanup = await cleanupDeletedRecipeImage({
        recipeRepository,
        snapshot: tombstone,
        ...(options.imageService === undefined
          ? {}
          : { imageService: options.imageService }),
        ...(current.recipe.image === undefined
          ? {}
          : { image: current.recipe.image })
      });
      const snapshot = cleanup.snapshot;

      const synchronized = await synchronizeSearch(
        snapshot,
        () => searchSyncPort.deletePublished(actor, snapshot)
      );
      setSnapshotHeaders(response, synchronized);
      response.status(200).json({
        recipe: toDeletedRecipeClient(actor, synchronized.recipe)
      });
    }
  );

  return router;
}
