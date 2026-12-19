import { createHash, randomUUID } from "node:crypto";
import {
  authenticatedUserSchema,
  deleteRecipeInputSchema,
  draftOcrSchema,
  draftRecipeListItemSchema,
  draftRecipeServerSchema,
  draftRecipeUpdateInputSchema,
  entraObjectIdSchema,
  ifMatchHeaderSchema,
  maximumListPageSize,
  operationalDefaults,
  paginationContinuationTokenSchema,
  paginationPageSizeSchema,
  publishedRecipeServerSchema,
  publishRecipeInputSchema,
  recipeDraftRetentionMilliseconds,
  recipeEditableContentSchema,
  recipeIdSchema,
  recipeUpdateInputSchema,
  recipeVersionSchema,
  searchSyncErrorCategorySchema,
  serverImageMetadataSchema,
  serverRecipeSchema,
  tenantIdSchema,
  type AuthenticatedUser,
  type DeleteRecipeInput,
  type DeletedRecipeServer,
  type DraftOcr,
  type DraftRecipeListItem,
  type DraftRecipeServer,
  type DraftRecipeUpdateInput,
  type PublishedRecipeServer,
  type PublishRecipeInput,
  type RecipeEditableContent,
  type RecipeUpdateInput,
  type SearchSyncErrorCategory,
  type SearchSyncState,
  type ServerImageMetadata,
  type ServerRecipe
} from "@ocrecipe/shared";

export type RecipeRepositoryErrorCode =
  | "AUTHENTICATION_REQUIRED"
  | "CONFLICT"
  | "DATA_INTEGRITY"
  | "IDEMPOTENCY_KEY_REUSED"
  | "NOT_FOUND"
  | "SERVICE_UNAVAILABLE"
  | "UNAUTHORIZED"
  | "VALIDATION";

export class RecipeRepositoryError extends Error {
  readonly code: RecipeRepositoryErrorCode;

  constructor(code: RecipeRepositoryErrorCode, message: string) {
    super(message);
    this.name = "RecipeRepositoryError";
    this.code = code;
  }
}

export class RecipeRepositoryAuthenticationError extends RecipeRepositoryError {
  constructor() {
    super(
      "AUTHENTICATION_REQUIRED",
      "An authenticated tenant user is required."
    );
    this.name = "RecipeRepositoryAuthenticationError";
  }
}

export class RecipeRepositoryUnauthorizedError extends RecipeRepositoryError {
  constructor() {
    super("UNAUTHORIZED", "The recipe operation is not permitted.");
    this.name = "RecipeRepositoryUnauthorizedError";
  }
}

export class RecipeRepositoryNotFoundError extends RecipeRepositoryError {
  constructor() {
    super("NOT_FOUND", "The recipe was not found.");
    this.name = "RecipeRepositoryNotFoundError";
  }
}

export class RecipeRepositoryConflictError extends RecipeRepositoryError {
  readonly expectedVersion?: number;
  readonly currentVersion?: number;

  constructor(expectedVersion?: number, currentVersion?: number) {
    super("CONFLICT", "The recipe changed since it was read.");
    this.name = "RecipeRepositoryConflictError";
    if (expectedVersion !== undefined) {
      this.expectedVersion = expectedVersion;
    }
    if (currentVersion !== undefined) {
      this.currentVersion = currentVersion;
    }
  }
}

export class RecipeRepositoryIdempotencyKeyReusedError extends RecipeRepositoryError {
  constructor() {
    super(
      "IDEMPOTENCY_KEY_REUSED",
      "The idempotency key was already used for another request."
    );
    this.name = "RecipeRepositoryIdempotencyKeyReusedError";
  }
}

export class RecipeRepositoryValidationError extends RecipeRepositoryError {
  constructor() {
    super("VALIDATION", "The recipe repository input is invalid.");
    this.name = "RecipeRepositoryValidationError";
  }
}

export class RecipeRepositoryDataIntegrityError extends RecipeRepositoryError {
  constructor() {
    super("DATA_INTEGRITY", "Recipe data is unavailable.");
    this.name = "RecipeRepositoryDataIntegrityError";
  }
}

export class RecipeRepositoryServiceUnavailableError extends RecipeRepositoryError {
  readonly retryAfterSeconds?: number;

  constructor(retryAfterSeconds?: number) {
    super(
      "SERVICE_UNAVAILABLE",
      "Recipe storage is temporarily unavailable."
    );
    this.name = "RecipeRepositoryServiceUnavailableError";
    if (retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

export interface CreateDraftInput {
  readonly content: RecipeEditableContent;
  readonly image?: ServerImageMetadata;
  readonly ocr: DraftOcr;
}

export interface RecipeImageUpdateInput {
  readonly image: ServerImageMetadata;
  readonly version: number;
}

export interface DraftRecipeImageUpdateInput
  extends RecipeImageUpdateInput {
  readonly ocr?: DraftOcr;
}

export interface RecipeCleanupOwner {
  readonly ownerObjectId: string;
  readonly tenantId: string;
}

export interface RecipeReadPrincipal {
  readonly objectId?: string;
  readonly tenantId: string;
}

export type DeletedImageCleanupStatus = "failed" | "succeeded";

export interface RecipeRepositorySnapshot<TRecipe extends ServerRecipe> {
  readonly etag: string;
  readonly recipe: TRecipe;
}

export interface RecipeRepositoryPublishResult
  extends RecipeRepositorySnapshot<PublishedRecipeServer> {
  readonly idempotentReplay: boolean;
}

export interface RecipeRepositoryPage<TItem> {
  readonly items: readonly TItem[];
  readonly pageSize: number;
  readonly hasMore: boolean;
  readonly nextContinuationToken?: string;
}

export interface RecipeRepositoryPageOptions {
  readonly continuationToken?: string;
  readonly pageSize?: number;
}

export type SearchSyncRecipe =
  | PublishedRecipeServer
  | DeletedRecipeServer;

export interface PendingSearchSyncPageOptions
  extends RecipeRepositoryPageOptions {
  readonly asOf: Date;
  readonly maxAttempts: number;
}

export interface SearchSyncFailureInput {
  readonly attemptedAt: Date;
  readonly errorCategory: SearchSyncErrorCategory;
  readonly nextAttemptAt: Date | null;
  readonly terminal: boolean;
  readonly countAttempt?: boolean;
}

export interface RecipeRepository {
  createDraft(
    user: AuthenticatedUser,
    input: CreateDraftInput
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>>;

  getDraft(
    user: AuthenticatedUser,
    id: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>>;

  getOwnedDraft(
    user: AuthenticatedUser,
    id: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>>;

  listDrafts(
    user: AuthenticatedUser,
    options?: RecipeRepositoryPageOptions
  ): Promise<RecipeRepositoryPage<DraftRecipeListItem>>;

  getPublished(
    reader: RecipeReadPrincipal,
    id: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>>;

  updateDraft(
    user: AuthenticatedUser,
    id: string,
    input: DraftRecipeUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>>;

  updateDraftImage(
    user: AuthenticatedUser,
    id: string,
    input: DraftRecipeImageUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>>;

  publishDraft(
    user: AuthenticatedUser,
    id: string,
    input: PublishRecipeInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>>;

  publishDraftWithIdempotency?(
    user: AuthenticatedUser,
    id: string,
    input: PublishRecipeInput,
    etag: string | undefined,
    idempotencyKey: string
  ): Promise<RecipeRepositoryPublishResult>;

  updatePublished(
    user: AuthenticatedUser,
    id: string,
    input: RecipeUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>>;

  updatePublishedImage(
    user: AuthenticatedUser,
    id: string,
    input: RecipeImageUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>>;

  tombstoneRecipe(
    user: AuthenticatedUser,
    id: string,
    input: DeleteRecipeInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DeletedRecipeServer>>;

  getOwnedRecipeSearchStatus(
    user: AuthenticatedUser,
    id: string
  ): Promise<RecipeRepositorySnapshot<SearchSyncRecipe>>;

  getSearchSyncSnapshot(
    tenantId: string,
    id: string
  ): Promise<RecipeRepositorySnapshot<SearchSyncRecipe>>;

  listPendingSearchSync(
    tenantId: string,
    options: PendingSearchSyncPageOptions
  ): Promise<
    RecipeRepositoryPage<RecipeRepositorySnapshot<SearchSyncRecipe>>
  >;

  markSearchSyncSucceeded(
    owner: RecipeCleanupOwner,
    id: string,
    targetVersion: number,
    etag: string,
    attemptedAt: Date
  ): Promise<RecipeRepositorySnapshot<SearchSyncRecipe>>;

  markSearchSyncFailed(
    owner: RecipeCleanupOwner,
    id: string,
    targetVersion: number,
    etag: string,
    input: SearchSyncFailureInput
  ): Promise<RecipeRepositorySnapshot<SearchSyncRecipe>>;

  listExpiredDrafts(
    user: AuthenticatedUser,
    options?: RecipeRepositoryPageOptions
  ): Promise<
    RecipeRepositoryPage<RecipeRepositorySnapshot<DraftRecipeServer>>
  >;

  listExpiredDraftsForCleanup(
    tenantId: string,
    options?: RecipeRepositoryPageOptions
  ): Promise<
    RecipeRepositoryPage<RecipeRepositorySnapshot<DraftRecipeServer>>
  >;

  tombstoneExpiredDraft(
    tenantId: string,
    id: string,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DeletedRecipeServer>>;

  updateDeletedImageCleanup(
    owner: RecipeCleanupOwner,
    id: string,
    status: DeletedImageCleanupStatus,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DeletedRecipeServer>>;
}

export interface RecipeRepositoryDependencies {
  readonly now?: () => Date;
  readonly newId?: () => string;
}

const notRequiredSearchSync: SearchSyncState = Object.freeze({
  status: "notRequired",
  indexedVersion: null,
  targetVersion: null,
  attemptCount: 0,
  nextAttemptAt: null,
  lastAttemptAt: null,
  lastErrorCategory: null
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSchema<T>(
  parser: { parse: (value: unknown) => T },
  value: unknown
): T {
  try {
    return parser.parse(value);
  } catch {
    throw new RecipeRepositoryValidationError();
  }
}

export function parseAuthenticatedUser(
  user: AuthenticatedUser
): AuthenticatedUser {
  const result = authenticatedUserSchema.safeParse(user);

  if (!result.success) {
    throw new RecipeRepositoryAuthenticationError();
  }

  return result.data;
}

export function parseRecipeReadPrincipal(
  reader: RecipeReadPrincipal
): RecipeReadPrincipal {
  if (!isRecord(reader)) {
    throw new RecipeRepositoryAuthenticationError();
  }
  const tenantId = parseSchema(tenantIdSchema, reader.tenantId);
  const objectId =
    reader.objectId === undefined
      ? undefined
      : parseSchema(entraObjectIdSchema, reader.objectId);

  return {
    tenantId,
    ...(objectId === undefined ? {} : { objectId })
  };
}

export function parseRecipeId(id: string): string {
  return parseSchema(recipeIdSchema, id);
}

export function parseEtag(etag: string): string {
  return parseSchema(ifMatchHeaderSchema, etag);
}

export function parsePageOptions(
  options: RecipeRepositoryPageOptions | undefined
): Required<Pick<RecipeRepositoryPageOptions, "pageSize">> &
  Pick<RecipeRepositoryPageOptions, "continuationToken"> {
  const pageSize = parseSchema(
    paginationPageSizeSchema,
    options?.pageSize ?? operationalDefaults.browsePageSize
  );
  const continuationToken =
    options?.continuationToken === undefined
      ? undefined
      : parseSchema(
          paginationContinuationTokenSchema,
          options.continuationToken
        );

  return {
    pageSize,
    ...(continuationToken === undefined ? {} : { continuationToken })
  };
}

export function parseCreateDraftInput(
  input: CreateDraftInput
): CreateDraftInput {
  if (
    !isRecord(input) ||
    Object.keys(input).some(
      (key) => key !== "content" && key !== "image" && key !== "ocr"
    )
  ) {
    throw new RecipeRepositoryValidationError();
  }

  const content = parseSchema(recipeEditableContentSchema, input.content);
  const image =
    input.image === undefined
      ? undefined
      : parseSchema(serverImageMetadataSchema, input.image);
  const ocr = parseSchema(draftOcrSchema, input.ocr);

  return {
    content,
    ocr,
    ...(image === undefined ? {} : { image })
  };
}

export function parseDraftUpdateInput(
  input: DraftRecipeUpdateInput
): DraftRecipeUpdateInput {
  return parseSchema(draftRecipeUpdateInputSchema, input);
}

export function parseRecipeImageUpdateInput(
  input: RecipeImageUpdateInput
): RecipeImageUpdateInput {
  if (
    !isRecord(input) ||
    Object.keys(input).some(
      (key) => key !== "image" && key !== "version"
    )
  ) {
    throw new RecipeRepositoryValidationError();
  }
  return {
    image: parseSchema(serverImageMetadataSchema, input.image),
    version: parseSchema(recipeVersionSchema, input.version)
  };
}

export function parseDraftRecipeImageUpdateInput(
  input: DraftRecipeImageUpdateInput
): DraftRecipeImageUpdateInput {
  if (
    !isRecord(input) ||
    Object.keys(input).some(
      (key) => key !== "image" && key !== "ocr" && key !== "version"
    )
  ) {
    throw new RecipeRepositoryValidationError();
  }
  return {
    image: parseSchema(serverImageMetadataSchema, input.image),
    version: parseSchema(recipeVersionSchema, input.version),
    ...(input.ocr === undefined
      ? {}
      : { ocr: parseSchema(draftOcrSchema, input.ocr) })
  };
}

export function parseRecipeCleanupOwner(
  owner: RecipeCleanupOwner
): RecipeCleanupOwner {
  if (
    !isRecord(owner) ||
    Object.keys(owner).some(
      (key) => key !== "ownerObjectId" && key !== "tenantId"
    )
  ) {
    throw new RecipeRepositoryValidationError();
  }
  return {
    ownerObjectId: parseSchema(entraObjectIdSchema, owner.ownerObjectId),
    tenantId: parseSchema(tenantIdSchema, owner.tenantId)
  };
}

export function parseDeletedImageCleanupStatus(
  status: DeletedImageCleanupStatus
): DeletedImageCleanupStatus {
  if (status !== "failed" && status !== "succeeded") {
    throw new RecipeRepositoryValidationError();
  }
  return status;
}

export function parsePublishInput(
  input: PublishRecipeInput
): PublishRecipeInput {
  return parseSchema(publishRecipeInputSchema, input);
}

export function createPublishRequestFingerprint(
  input: PublishRecipeInput
): string {
  const parsed = parsePublishInput(input);
  return createHash("sha256")
    .update(JSON.stringify(parsed), "utf8")
    .digest("hex");
}

export function parsePublishedUpdateInput(
  input: RecipeUpdateInput
): RecipeUpdateInput {
  return parseSchema(recipeUpdateInputSchema, input);
}

export function parseDeleteInput(
  input: DeleteRecipeInput
): DeleteRecipeInput {
  return parseSchema(deleteRecipeInputSchema, input);
}

export function parseDraftListItem(
  value: unknown
): DraftRecipeListItem {
  try {
    return draftRecipeListItemSchema.parse(value);
  } catch {
    throw new RecipeRepositoryDataIntegrityError();
  }
}

export function parseServerRecipe(
  value: unknown
): ServerRecipe {
  try {
    return serverRecipeSchema.parse(value);
  } catch {
    throw new RecipeRepositoryDataIntegrityError();
  }
}

function parseDraftRecipe(value: unknown): DraftRecipeServer {
  try {
    return draftRecipeServerSchema.parse(value);
  } catch {
    throw new RecipeRepositoryDataIntegrityError();
  }
}

function parsePublishedRecipe(value: unknown): PublishedRecipeServer {
  try {
    return publishedRecipeServerSchema.parse(value);
  } catch {
    throw new RecipeRepositoryDataIntegrityError();
  }
}

export function readRepositoryClock(now: () => Date): Date {
  const result = now();
  if (!(result instanceof Date) || Number.isNaN(result.getTime())) {
    throw new RecipeRepositoryDataIntegrityError();
  }

  return result;
}

export function createRepositoryId(newId: () => string): string {
  return parseRecipeId(newId());
}

export const defaultRepositoryDependencies = Object.freeze({
  now: () => new Date(),
  newId: randomUUID
});

function timestamp(date: Date): string {
  return date.toISOString();
}

function addDraftRetention(date: Date): string {
  return timestamp(
    new Date(date.getTime() + recipeDraftRetentionMilliseconds)
  );
}

function ensureMutationTenant(
  user: AuthenticatedUser,
  recipe: ServerRecipe
): void {
  if (recipe.tenantId !== user.tenantId) {
    throw new RecipeRepositoryDataIntegrityError();
  }
}

function ensureOwner(
  user: AuthenticatedUser,
  recipe: ServerRecipe
): void {
  ensureMutationTenant(user, recipe);

  if (recipe.ownerObjectId !== user.objectId) {
    throw new RecipeRepositoryUnauthorizedError();
  }
}

function ensureDraftIsActive(recipe: DraftRecipeServer, now: Date): void {
  if (Date.parse(recipe.expiresAt) <= now.getTime()) {
    throw new RecipeRepositoryNotFoundError();
  }
}

function assertWritePrecondition<TRecipe extends ServerRecipe>(
  snapshot: RecipeRepositorySnapshot<TRecipe>,
  expectedVersion: number,
  expectedEtag: string
): void {
  if (
    snapshot.recipe.version !== expectedVersion ||
    snapshot.etag !== expectedEtag
  ) {
    throw new RecipeRepositoryConflictError(
      expectedVersion,
      snapshot.recipe.version
    );
  }
}

function pendingSearchSync(
  previous: SearchSyncState | undefined,
  targetVersion: number,
  now: Date
): SearchSyncState {
  return {
    status: "pending",
    indexedVersion: previous?.indexedVersion ?? null,
    targetVersion,
    attemptCount: 0,
    nextAttemptAt: timestamp(now),
    lastAttemptAt: null,
    lastErrorCategory: null
  };
}

function createServerOwnedFields(
  recipe: ServerRecipe,
  user: Pick<AuthenticatedUser, "displayName" | "objectId">,
  updatedAt: Date,
  version: number
) {
  return {
    id: recipe.id,
    tenantId: recipe.tenantId,
    ownerObjectId: recipe.ownerObjectId,
    ownerDisplayName: recipe.ownerDisplayName,
    createdAt: recipe.createdAt,
    updatedAt: timestamp(updatedAt),
    updatedByObjectId: user.objectId,
    updatedByDisplayName: user.displayName,
    version
  };
}

function withoutRecipeVersion<TInput extends { readonly version: number }>(
  input: TInput
): Omit<TInput, "version"> {
  const { version, ...content } = input;
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new RecipeRepositoryValidationError();
  }
  return content;
}

export function buildDraftCreation(
  user: AuthenticatedUser,
  input: CreateDraftInput,
  id: string,
  now: Date
): DraftRecipeServer {
  const actor = parseAuthenticatedUser(user);
  const parsedInput = parseCreateDraftInput(input);
  const recipeId = parseRecipeId(id);
  const updatedAt = timestamp(now);

  return parseDraftRecipe({
    id: recipeId,
    tenantId: actor.tenantId,
    ownerObjectId: actor.objectId,
    ownerDisplayName: actor.displayName,
    createdAt: updatedAt,
    updatedAt,
    updatedByObjectId: actor.objectId,
    updatedByDisplayName: actor.displayName,
    version: 1,
    status: "draft",
    ...parsedInput.content,
    ...(parsedInput.image === undefined ? {} : { image: parsedInput.image }),
    ocr: parsedInput.ocr,
    searchSync: notRequiredSearchSync,
    draftRetentionDays: 30,
    expiresAt: addDraftRetention(now)
  });
}

export function buildDraftUpdate(
  user: AuthenticatedUser,
  snapshot: RecipeRepositorySnapshot<DraftRecipeServer>,
  input: DraftRecipeUpdateInput,
  etag: string,
  now: Date
): DraftRecipeServer {
  const actor = parseAuthenticatedUser(user);
  const parsedInput = parseDraftUpdateInput(input);
  const expectedEtag = parseEtag(etag);
  ensureOwner(actor, snapshot.recipe);
  ensureDraftIsActive(snapshot.recipe, now);
  assertWritePrecondition(snapshot, parsedInput.version, expectedEtag);
  const version = snapshot.recipe.version + 1;
  const content = withoutRecipeVersion(parsedInput);

  return parseDraftRecipe({
    ...createServerOwnedFields(snapshot.recipe, actor, now, version),
    status: "draft",
    ...content,
    ...(snapshot.recipe.image === undefined
      ? {}
      : { image: snapshot.recipe.image }),
    ocr: snapshot.recipe.ocr,
    searchSync: notRequiredSearchSync,
    draftRetentionDays: 30,
    expiresAt: addDraftRetention(now)
  });
}

export function buildDraftImageUpdate(
  user: AuthenticatedUser,
  snapshot: RecipeRepositorySnapshot<DraftRecipeServer>,
  input: DraftRecipeImageUpdateInput,
  etag: string,
  now: Date
): DraftRecipeServer {
  const actor = parseAuthenticatedUser(user);
  const parsedInput = parseDraftRecipeImageUpdateInput(input);
  const expectedEtag = parseEtag(etag);
  ensureOwner(actor, snapshot.recipe);
  ensureDraftIsActive(snapshot.recipe, now);
  assertWritePrecondition(snapshot, parsedInput.version, expectedEtag);
  const version = snapshot.recipe.version + 1;

  return parseDraftRecipe({
    ...snapshot.recipe,
    ...createServerOwnedFields(snapshot.recipe, actor, now, version),
    image: parsedInput.image,
    ...(parsedInput.ocr === undefined ? {} : { ocr: parsedInput.ocr }),
    expiresAt: addDraftRetention(now)
  });
}

export function buildDraftPublication(
  user: AuthenticatedUser,
  snapshot: RecipeRepositorySnapshot<DraftRecipeServer>,
  input: PublishRecipeInput,
  etag: string,
  now: Date
): PublishedRecipeServer {
  const actor = parseAuthenticatedUser(user);
  const parsedInput = parsePublishInput(input);
  const expectedEtag = parseEtag(etag);
  ensureOwner(actor, snapshot.recipe);
  ensureDraftIsActive(snapshot.recipe, now);
  assertWritePrecondition(snapshot, parsedInput.version, expectedEtag);
  const version = snapshot.recipe.version + 1;
  const content = withoutRecipeVersion(parsedInput);

  return parsePublishedRecipe({
    ...createServerOwnedFields(snapshot.recipe, actor, now, version),
    status: "published",
    ...content,
    ...(snapshot.recipe.image === undefined
      ? {}
      : { image: snapshot.recipe.image }),
    publishedAt: timestamp(now),
    searchSync: pendingSearchSync(undefined, version, now)
  });
}

export function buildPublishedUpdate(
  user: AuthenticatedUser,
  snapshot: RecipeRepositorySnapshot<PublishedRecipeServer>,
  input: RecipeUpdateInput,
  etag: string,
  now: Date
): PublishedRecipeServer {
  const actor = parseAuthenticatedUser(user);
  const parsedInput = parsePublishedUpdateInput(input);
  const expectedEtag = parseEtag(etag);
  ensureOwner(actor, snapshot.recipe);
  assertWritePrecondition(snapshot, parsedInput.version, expectedEtag);
  const version = snapshot.recipe.version + 1;
  const content = withoutRecipeVersion(parsedInput);

  return parsePublishedRecipe({
    ...createServerOwnedFields(snapshot.recipe, actor, now, version),
    status: "published",
    ...content,
    ...(snapshot.recipe.image === undefined
      ? {}
      : { image: snapshot.recipe.image }),
    publishedAt: snapshot.recipe.publishedAt,
    searchSync: pendingSearchSync(
      snapshot.recipe.searchSync,
      version,
      now
    )
  });
}

export function buildPublishedImageUpdate(
  user: AuthenticatedUser,
  snapshot: RecipeRepositorySnapshot<PublishedRecipeServer>,
  input: RecipeImageUpdateInput,
  etag: string,
  now: Date
): PublishedRecipeServer {
  const actor = parseAuthenticatedUser(user);
  const parsedInput = parseRecipeImageUpdateInput(input);
  const expectedEtag = parseEtag(etag);
  ensureOwner(actor, snapshot.recipe);
  assertWritePrecondition(snapshot, parsedInput.version, expectedEtag);
  const version = snapshot.recipe.version + 1;

  return parsePublishedRecipe({
    ...snapshot.recipe,
    ...createServerOwnedFields(snapshot.recipe, actor, now, version),
    image: parsedInput.image,
    searchSync: pendingSearchSync(
      snapshot.recipe.searchSync,
      version,
      now
    )
  });
}

export function buildRecipeTombstone(
  user: AuthenticatedUser,
  snapshot: RecipeRepositorySnapshot<DraftRecipeServer | PublishedRecipeServer>,
  input: DeleteRecipeInput,
  etag: string,
  now: Date
): DeletedRecipeServer {
  const actor = parseAuthenticatedUser(user);
  const parsedInput = parseDeleteInput(input);
  const expectedEtag = parseEtag(etag);
  ensureOwner(actor, snapshot.recipe);
  assertWritePrecondition(snapshot, parsedInput.version, expectedEtag);
  const version = snapshot.recipe.version + 1;
  const deletedAt = timestamp(now);
  const wasPublished = snapshot.recipe.status === "published";
  const recipe = {
    ...createServerOwnedFields(snapshot.recipe, actor, now, version),
    status: "deleted" as const,
    ...(wasPublished
      ? { publishedAt: snapshot.recipe.publishedAt }
      : {}),
    deletedAt,
    cleanup: {
      image: snapshot.recipe.image === undefined ? "succeeded" : "pending",
      search: wasPublished ? "pending" : "notRequired"
    },
    searchSync: wasPublished
      ? pendingSearchSync(snapshot.recipe.searchSync, version, now)
      : notRequiredSearchSync
  };

  const parsed = parseServerRecipe(recipe);
  if (parsed.status !== "deleted") {
    throw new RecipeRepositoryDataIntegrityError();
  }
  return parsed;
}

export function buildExpiredDraftTombstone(
  snapshot: RecipeRepositorySnapshot<DraftRecipeServer>,
  etag: string,
  now: Date
): DeletedRecipeServer {
  const expectedEtag = parseEtag(etag);
  if (snapshot.etag !== expectedEtag) {
    throw new RecipeRepositoryConflictError(
      snapshot.recipe.version,
      snapshot.recipe.version
    );
  }
  const draft = parseDraftRecipe(snapshot.recipe);
  if (Date.parse(draft.expiresAt) > now.getTime()) {
    throw new RecipeRepositoryConflictError(
      snapshot.recipe.version,
      snapshot.recipe.version
    );
  }
  const version = draft.version + 1;
  const deletedAt = timestamp(now);
  const parsed = parseServerRecipe({
    ...createServerOwnedFields(
      draft,
      {
        objectId: draft.ownerObjectId,
        displayName: draft.ownerDisplayName
      },
      now,
      version
    ),
    status: "deleted",
    deletedAt,
    cleanup: {
      image: draft.image === undefined ? "succeeded" : "pending",
      search: "notRequired"
    },
    searchSync: notRequiredSearchSync
  });
  if (parsed.status !== "deleted") {
    throw new RecipeRepositoryDataIntegrityError();
  }
  return parsed;
}

export function buildDeletedImageCleanup(
  owner: RecipeCleanupOwner,
  snapshot: RecipeRepositorySnapshot<DeletedRecipeServer>,
  status: DeletedImageCleanupStatus,
  etag: string
): DeletedRecipeServer {
  const actor = parseRecipeCleanupOwner(owner);
  const parsedStatus = parseDeletedImageCleanupStatus(status);
  const expectedEtag = parseEtag(etag);
  if (
    snapshot.recipe.tenantId !== actor.tenantId ||
    snapshot.recipe.ownerObjectId !== actor.ownerObjectId
  ) {
    throw new RecipeRepositoryUnauthorizedError();
  }
  if (snapshot.etag !== expectedEtag) {
    throw new RecipeRepositoryConflictError(
      snapshot.recipe.version,
      snapshot.recipe.version
    );
  }
  const parsed = parseServerRecipe({
    ...snapshot.recipe,
    cleanup: {
      ...snapshot.recipe.cleanup,
      image: parsedStatus
    }
  });
  if (parsed.status !== "deleted") {
    throw new RecipeRepositoryDataIntegrityError();
  }
  return parsed;
}

function parseSearchSyncRecipe(value: unknown): SearchSyncRecipe {
  const recipe = parseServerRecipe(value);
  if (recipe.status === "draft") {
    throw new RecipeRepositoryDataIntegrityError();
  }
  return recipe;
}

function assertSearchSyncWritePrecondition(
  owner: RecipeCleanupOwner,
  snapshot: RecipeRepositorySnapshot<SearchSyncRecipe>,
  targetVersion: number,
  etag: string
): void {
  const actor = parseRecipeCleanupOwner(owner);
  const expectedTargetVersion = parseSchema(
    recipeVersionSchema,
    targetVersion
  );
  const expectedEtag = parseEtag(etag);

  if (
    snapshot.recipe.tenantId !== actor.tenantId ||
    snapshot.recipe.ownerObjectId !== actor.ownerObjectId
  ) {
    throw new RecipeRepositoryUnauthorizedError();
  }
  if (
    snapshot.etag !== expectedEtag ||
    snapshot.recipe.version !== expectedTargetVersion ||
    snapshot.recipe.searchSync.targetVersion !== expectedTargetVersion ||
    snapshot.recipe.searchSync.status !== "pending"
  ) {
    throw new RecipeRepositoryConflictError(
      expectedTargetVersion,
      snapshot.recipe.version
    );
  }
}

function parseSearchSyncAttemptTime(value: Date): string {
  return timestamp(readRepositoryClock(() => value));
}

export function buildSearchSyncSuccess(
  owner: RecipeCleanupOwner,
  snapshot: RecipeRepositorySnapshot<SearchSyncRecipe>,
  targetVersion: number,
  etag: string,
  attemptedAt: Date
): SearchSyncRecipe {
  assertSearchSyncWritePrecondition(
    owner,
    snapshot,
    targetVersion,
    etag
  );
  const attemptCount = snapshot.recipe.searchSync.attemptCount + 1;
  if (attemptCount > 10) {
    throw new RecipeRepositoryValidationError();
  }

  const searchSync: SearchSyncState = {
    ...snapshot.recipe.searchSync,
    status: "synced",
    indexedVersion: targetVersion,
    targetVersion,
    attemptCount,
    nextAttemptAt: null,
    lastAttemptAt: parseSearchSyncAttemptTime(attemptedAt),
    lastErrorCategory: null
  };

  return parseSearchSyncRecipe({
    ...snapshot.recipe,
    searchSync,
    ...(snapshot.recipe.status === "deleted"
      ? {
          cleanup: {
            ...snapshot.recipe.cleanup,
            search: "succeeded"
          }
        }
      : {})
  });
}

export function buildSearchSyncFailure(
  owner: RecipeCleanupOwner,
  snapshot: RecipeRepositorySnapshot<SearchSyncRecipe>,
  targetVersion: number,
  etag: string,
  input: SearchSyncFailureInput
): SearchSyncRecipe {
  assertSearchSyncWritePrecondition(
    owner,
    snapshot,
    targetVersion,
    etag
  );
  const errorCategory = searchSyncErrorCategorySchema.safeParse(
    input.errorCategory
  );
  if (!errorCategory.success || typeof input.terminal !== "boolean") {
    throw new RecipeRepositoryValidationError();
  }
  const attemptCount =
    snapshot.recipe.searchSync.attemptCount +
    (input.countAttempt === false ? 0 : 1);
  if (attemptCount > 10) {
    throw new RecipeRepositoryValidationError();
  }
  const attemptedAt = parseSearchSyncAttemptTime(input.attemptedAt);
  const nextAttemptAt =
    input.nextAttemptAt === null
      ? null
      : parseSearchSyncAttemptTime(input.nextAttemptAt);
  if (
    (input.terminal && nextAttemptAt !== null) ||
    (!input.terminal &&
      (nextAttemptAt === null ||
        Date.parse(nextAttemptAt) <= Date.parse(attemptedAt)))
  ) {
    throw new RecipeRepositoryValidationError();
  }

  const searchSync: SearchSyncState = {
    ...snapshot.recipe.searchSync,
    status: input.terminal ? "cleanupFailed" : "pending",
    targetVersion,
    attemptCount,
    nextAttemptAt,
    lastAttemptAt: attemptedAt,
    lastErrorCategory: errorCategory.data
  };

  return parseSearchSyncRecipe({
    ...snapshot.recipe,
    searchSync,
    ...(snapshot.recipe.status === "deleted"
      ? {
          cleanup: {
            ...snapshot.recipe.cleanup,
            search: input.terminal ? "failed" : "pending"
          }
        }
      : {})
  });
}

export function parseActiveDraft(
  user: AuthenticatedUser,
  recipe: ServerRecipe,
  now: Date
): DraftRecipeServer {
  const actor = parseAuthenticatedUser(user);
  if (recipe.tenantId !== actor.tenantId || recipe.status !== "draft") {
    throw new RecipeRepositoryNotFoundError();
  }
  if (recipe.ownerObjectId !== actor.objectId) {
    throw new RecipeRepositoryNotFoundError();
  }

  const draft = parseDraftRecipe(recipe);
  ensureDraftIsActive(draft, now);
  return draft;
}

export function parseOwnedDraft(
  user: AuthenticatedUser,
  recipe: ServerRecipe,
  now?: Date
): DraftRecipeServer {
  const actor = parseAuthenticatedUser(user);
  if (recipe.tenantId !== actor.tenantId || recipe.status !== "draft") {
    throw new RecipeRepositoryNotFoundError();
  }
  if (recipe.ownerObjectId !== actor.objectId) {
    throw new RecipeRepositoryUnauthorizedError();
  }

  const draft = parseDraftRecipe(recipe);
  if (now !== undefined) {
    ensureDraftIsActive(draft, now);
  }
  return draft;
}

export function parseOwnedDraftForPublication(
  user: AuthenticatedUser,
  recipe: ServerRecipe,
  expectedVersion: number,
  now: Date
): DraftRecipeServer {
  try {
    return parseOwnedDraft(user, recipe, now);
  } catch (error: unknown) {
    if (
      error instanceof RecipeRepositoryNotFoundError &&
      recipe.status === "published" &&
      recipe.tenantId === user.tenantId &&
      recipe.ownerObjectId === user.objectId &&
      recipe.version > expectedVersion
    ) {
      throw new RecipeRepositoryConflictError(
        expectedVersion,
        recipe.version
      );
    }
    throw error;
  }
}

export function parsePublishedForReader(
  reader: RecipeReadPrincipal,
  recipe: ServerRecipe
): PublishedRecipeServer {
  const principal = parseRecipeReadPrincipal(reader);
  if (
    recipe.tenantId !== principal.tenantId ||
    recipe.status !== "published"
  ) {
    throw new RecipeRepositoryNotFoundError();
  }

  const published = parsePublishedRecipe(recipe);
  if (
    published.visibility !== "public" &&
    published.ownerObjectId !== principal.objectId
  ) {
    throw new RecipeRepositoryNotFoundError();
  }
  return published;
}

export function parseOwnedPublished(
  user: AuthenticatedUser,
  recipe: ServerRecipe
): PublishedRecipeServer {
  const published = parsePublishedForReader(user, recipe);
  ensureOwner(parseAuthenticatedUser(user), published);
  return published;
}

export function parseOwnedMutableRecipe(
  user: AuthenticatedUser,
  recipe: ServerRecipe
): DraftRecipeServer | PublishedRecipeServer {
  const actor = parseAuthenticatedUser(user);
  if (recipe.tenantId !== actor.tenantId) {
    throw new RecipeRepositoryNotFoundError();
  }
  if (recipe.status === "deleted") {
    throw new RecipeRepositoryNotFoundError();
  }
  if (recipe.ownerObjectId !== actor.objectId) {
    throw new RecipeRepositoryUnauthorizedError();
  }

  return recipe.status === "draft"
    ? parseDraftRecipe(recipe)
    : parsePublishedRecipe(recipe);
}

export function toDraftListItem(
  recipe: DraftRecipeServer
): DraftRecipeListItem {
  return {
    id: recipe.id,
    title: recipe.title,
    ownerDisplayName: recipe.ownerDisplayName,
    isOwner: true,
    ...(recipe.image === undefined
      ? {}
      : {
          image: {
            id: recipe.image.id,
            contentType: recipe.image.contentType,
            byteLength: recipe.image.byteLength,
            width: recipe.image.width,
            height: recipe.image.height,
            uploadedAt: recipe.image.uploadedAt
          }
        }),
    version: recipe.version,
    updatedAt: recipe.updatedAt,
    expiresAt: recipe.expiresAt,
    draftRetentionDays: recipe.draftRetentionDays
  };
}

export function assertBoundedResultCount(count: number): void {
  if (
    !Number.isInteger(count) ||
    count < 0 ||
    count > maximumListPageSize
  ) {
    throw new RecipeRepositoryDataIntegrityError();
  }
}
