import { randomUUID } from "node:crypto";
import { idempotencyKeySchema, tenantIdSchema } from "@ocrecipe/shared";
import type {
  AuthenticatedUser,
  DeleteRecipeInput,
  DeletedRecipeServer,
  DraftRecipeListItem,
  DraftRecipeServer,
  DraftRecipeUpdateInput,
  PublishedRecipeServer,
  PublishRecipeInput,
  RecipeUpdateInput,
  ServerRecipe
} from "@ocrecipe/shared";
import {
  buildDraftCreation,
  buildDraftImageUpdate,
  buildDraftPublication,
  buildDraftUpdate,
  buildDeletedImageCleanup,
  buildExpiredDraftTombstone,
  buildPublishedImageUpdate,
  buildPublishedUpdate,
  buildRecipeTombstone,
  buildSearchSyncFailure,
  buildSearchSyncSuccess,
  createPublishRequestFingerprint,
  parseActiveDraft,
  parseAuthenticatedUser,
  parseDeleteInput,
  parseDeletedImageCleanupStatus,
  parseDraftRecipeImageUpdateInput,
  parseDraftUpdateInput,
  parseEtag,
  parseOwnedDraft,
  parseOwnedDraftForPublication,
  parseOwnedMutableRecipe,
  parseOwnedPublished,
  parsePageOptions,
  parsePublishInput,
  parsePublishedForReader,
  parsePublishedUpdateInput,
  parseRecipeCleanupOwner,
  parseRecipeReadPrincipal,
  parseRecipeImageUpdateInput,
  parseRecipeId,
  parseServerRecipe,
  readRepositoryClock,
  RecipeRepositoryConflictError,
  RecipeRepositoryDataIntegrityError,
  RecipeRepositoryIdempotencyKeyReusedError,
  RecipeRepositoryNotFoundError,
  RecipeRepositoryValidationError,
  toDraftListItem,
  type CreateDraftInput,
  type DeletedImageCleanupStatus,
  type DraftRecipeImageUpdateInput,
  type RecipeCleanupOwner,
  type RecipeImageUpdateInput,
  type RecipeRepository,
  type RecipeRepositoryDependencies,
  type RecipeRepositoryPage,
  type RecipeReadPrincipal,
  type RecipeRepositoryPageOptions,
  type RecipeRepositoryPublishResult,
  type RecipeRepositorySnapshot,
  type PendingSearchSyncPageOptions,
  type SearchSyncFailureInput,
  type SearchSyncRecipe
} from "../repositories/recipe-repository.js";

interface StoredRecipe {
  readonly etag: string;
  readonly recipe: ServerRecipe;
}

interface StoredPublishIdempotencyResult {
  readonly draftId: string;
  readonly requestFingerprint: string;
  readonly result: Promise<
    RecipeRepositorySnapshot<PublishedRecipeServer>
  >;
}

interface PaginationCursor {
  readonly kind: "activeDrafts" | "expiredDrafts";
  readonly offset: number;
  readonly ownerObjectId: string;
  readonly tenantId: string;
  readonly version: 1;
}

interface CleanupPaginationCursor {
  readonly kind: "cleanupExpiredDrafts";
  readonly offset: number;
  readonly tenantId: string;
  readonly version: 1;
}

interface SearchSyncPaginationCursor {
  readonly kind: "pendingSearchSync";
  readonly offset: number;
  readonly tenantId: string;
  readonly version: 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function encodeCursor(cursor: PaginationCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function encodeCleanupCursor(cursor: CleanupPaginationCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function encodeSearchSyncCursor(cursor: SearchSyncPaginationCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function parseJsonUnknown(value: string): unknown {
  const parsed: unknown = JSON.parse(value);
  return parsed;
}

function decodeCursor(
  token: string,
  kind: PaginationCursor["kind"],
  user: AuthenticatedUser
): number {
  let decoded: unknown;

  try {
    decoded = parseJsonUnknown(
      Buffer.from(token, "base64url").toString("utf8")
    );
  } catch {
    throw new RecipeRepositoryValidationError();
  }

  if (
    !isRecord(decoded) ||
    decoded.version !== 1 ||
    decoded.kind !== kind ||
    decoded.tenantId !== user.tenantId ||
    decoded.ownerObjectId !== user.objectId ||
    typeof decoded.offset !== "number" ||
    !Number.isSafeInteger(decoded.offset) ||
    decoded.offset < 0
  ) {
    throw new RecipeRepositoryValidationError();
  }

  return decoded.offset;
}

function decodeCleanupCursor(token: string, tenantId: string): number {
  let decoded: unknown;
  try {
    decoded = parseJsonUnknown(
      Buffer.from(token, "base64url").toString("utf8")
    );
  } catch {
    throw new RecipeRepositoryValidationError();
  }
  if (
    !isRecord(decoded) ||
    decoded.version !== 1 ||
    decoded.kind !== "cleanupExpiredDrafts" ||
    decoded.tenantId !== tenantId ||
    typeof decoded.offset !== "number" ||
    !Number.isSafeInteger(decoded.offset) ||
    decoded.offset < 0
  ) {
    throw new RecipeRepositoryValidationError();
  }
  return decoded.offset;
}

function decodeSearchSyncCursor(token: string, tenantId: string): number {
  let decoded: unknown;
  try {
    decoded = parseJsonUnknown(
      Buffer.from(token, "base64url").toString("utf8")
    );
  } catch {
    throw new RecipeRepositoryValidationError();
  }
  if (
    !isRecord(decoded) ||
    decoded.version !== 1 ||
    decoded.kind !== "pendingSearchSync" ||
    decoded.tenantId !== tenantId ||
    typeof decoded.offset !== "number" ||
    !Number.isSafeInteger(decoded.offset) ||
    decoded.offset < 0
  ) {
    throw new RecipeRepositoryValidationError();
  }
  return decoded.offset;
}

function cloneRecipe<TRecipe extends ServerRecipe>(
  recipe: TRecipe
): TRecipe {
  return structuredClone(recipe);
}

export class InMemoryRecipeRepository implements RecipeRepository {
  readonly #items = new Map<string, StoredRecipe>();
  readonly #publishResults = new Map<
    string,
    StoredPublishIdempotencyResult
  >();
  readonly #now: () => Date;
  readonly #newId: () => string;

  constructor(dependencies: RecipeRepositoryDependencies = {}) {
    this.#now = dependencies.now ?? (() => new Date());
    this.#newId = dependencies.newId ?? randomUUID;
  }

  async createDraft(
    user: AuthenticatedUser,
    input: CreateDraftInput
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>> {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const recipe = buildDraftCreation(
      actor,
      input,
      this.#newId(),
      readRepositoryClock(this.#now)
    );
    const snapshot = {
      recipe,
      etag: this.#newEtag()
    };
    const key = this.#key(actor.tenantId, recipe.id);
    if (this.#items.has(key)) {
      throw new RecipeRepositoryConflictError();
    }
    this.#items.set(key, snapshot);

    return this.#cloneSnapshot(snapshot);
  }

  async getDraft(
    user: AuthenticatedUser,
    id: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>> {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const snapshot = this.#read(actor.tenantId, parseRecipeId(id));
    const recipe = parseActiveDraft(
      actor,
      snapshot.recipe,
      readRepositoryClock(this.#now)
    );

    return { recipe: cloneRecipe(recipe), etag: snapshot.etag };
  }

  async getOwnedDraft(
    user: AuthenticatedUser,
    id: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>> {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const snapshot = this.#read(actor.tenantId, parseRecipeId(id));
    const recipe = parseOwnedDraft(actor, snapshot.recipe);
    return { recipe: cloneRecipe(recipe), etag: snapshot.etag };
  }

  async listDrafts(
    user: AuthenticatedUser,
    options?: RecipeRepositoryPageOptions
  ): Promise<RecipeRepositoryPage<DraftRecipeListItem>> {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const page = parsePageOptions(options);
    const now = readRepositoryClock(this.#now).getTime();
    const candidates = [...this.#items.values()]
      .filter(
        (snapshot) =>
          snapshot.recipe.tenantId === actor.tenantId &&
          snapshot.recipe.status === "draft" &&
          snapshot.recipe.ownerObjectId === actor.objectId &&
          Date.parse(snapshot.recipe.expiresAt) > now
      )
      .map((snapshot) => snapshot.recipe)
      .filter(
        (recipe): recipe is DraftRecipeServer =>
          recipe.status === "draft"
      )
      .sort(
        (left, right) =>
          right.updatedAt.localeCompare(left.updatedAt) ||
          left.id.localeCompare(right.id)
      );

    return this.#paginateDrafts(
      candidates,
      "activeDrafts",
      actor,
      page.pageSize,
      page.continuationToken
    );
  }

  async getPublished(
    reader: RecipeReadPrincipal,
    id: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>> {
    await Promise.resolve();
    const principal = parseRecipeReadPrincipal(reader);
    const snapshot = this.#read(principal.tenantId, parseRecipeId(id));
    const recipe = parsePublishedForReader(principal, snapshot.recipe);

    return { recipe: cloneRecipe(recipe), etag: snapshot.etag };
  }

  async updateDraft(
    user: AuthenticatedUser,
    id: string,
    input: DraftRecipeUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>> {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const parsedInput = parseDraftUpdateInput(input);
    const expectedEtag = parseEtag(etag);
    const snapshot = this.#read(actor.tenantId, parseRecipeId(id));
    const now = readRepositoryClock(this.#now);
    const draft = parseOwnedDraft(actor, snapshot.recipe, now);
    const replacement = buildDraftUpdate(
      actor,
      { recipe: draft, etag: snapshot.etag },
      parsedInput,
      expectedEtag,
      now
    );

    return this.#replace(snapshot, replacement);
  }

  async updateDraftImage(
    user: AuthenticatedUser,
    id: string,
    input: DraftRecipeImageUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>> {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const parsedInput = parseDraftRecipeImageUpdateInput(input);
    const expectedEtag = parseEtag(etag);
    const snapshot = this.#read(actor.tenantId, parseRecipeId(id));
    const now = readRepositoryClock(this.#now);
    const draft = parseOwnedDraft(actor, snapshot.recipe, now);
    const replacement = buildDraftImageUpdate(
      actor,
      { recipe: draft, etag: snapshot.etag },
      parsedInput,
      expectedEtag,
      now
    );
    return this.#replace(snapshot, replacement);
  }

  async publishDraft(
    user: AuthenticatedUser,
    id: string,
    input: PublishRecipeInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>> {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const parsedInput = parsePublishInput(input);
    const expectedEtag = parseEtag(etag);
    const snapshot = this.#read(actor.tenantId, parseRecipeId(id));
    const now = readRepositoryClock(this.#now);
    const draft = parseOwnedDraftForPublication(
      actor,
      snapshot.recipe,
      parsedInput.version,
      now
    );
    const replacement = buildDraftPublication(
      actor,
      { recipe: draft, etag: snapshot.etag },
      parsedInput,
      expectedEtag,
      now
    );

    return this.#replace(snapshot, replacement);
  }

  async publishDraftWithIdempotency(
    user: AuthenticatedUser,
    id: string,
    input: PublishRecipeInput,
    etag: string | undefined,
    idempotencyKey: string
  ): Promise<RecipeRepositoryPublishResult> {
    const actor = parseAuthenticatedUser(user);
    const recipeId = parseRecipeId(id);
    const parsedInput = parsePublishInput(input);
    const keyResult = idempotencyKeySchema.safeParse(idempotencyKey);
    if (!keyResult.success) {
      throw new RecipeRepositoryValidationError();
    }
    const key = `${actor.tenantId}\0${actor.objectId}\0${keyResult.data}`;
    const requestFingerprint =
      createPublishRequestFingerprint(parsedInput);
    const existing = this.#publishResults.get(key);
    if (existing !== undefined) {
      if (
        existing.draftId !== recipeId ||
        existing.requestFingerprint !== requestFingerprint
      ) {
        throw new RecipeRepositoryIdempotencyKeyReusedError();
      }
      return {
        ...this.#cloneSnapshot(await existing.result),
        idempotentReplay: true
      };
    }

    const snapshot = this.#read(actor.tenantId, recipeId);
    parseOwnedDraftForPublication(
      actor,
      snapshot.recipe,
      parsedInput.version,
      readRepositoryClock(this.#now)
    );
    const expectedEtag =
      etag === undefined ? snapshot.etag : parseEtag(etag);
    const result = this.publishDraft(
      actor,
      recipeId,
      parsedInput,
      expectedEtag
    );
    const entry = {
      draftId: recipeId,
      requestFingerprint,
      result
    };
    this.#publishResults.set(key, entry);
    try {
      return {
        ...this.#cloneSnapshot(await result),
        idempotentReplay: false
      };
    } catch (error: unknown) {
      if (this.#publishResults.get(key) === entry) {
        this.#publishResults.delete(key);
      }
      throw error;
    }
  }

  async updatePublished(
    user: AuthenticatedUser,
    id: string,
    input: RecipeUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>> {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const parsedInput = parsePublishedUpdateInput(input);
    const expectedEtag = parseEtag(etag);
    const snapshot = this.#read(actor.tenantId, parseRecipeId(id));
    const published = parseOwnedPublished(actor, snapshot.recipe);
    const replacement = buildPublishedUpdate(
      actor,
      { recipe: published, etag: snapshot.etag },
      parsedInput,
      expectedEtag,
      readRepositoryClock(this.#now)
    );

    return this.#replace(snapshot, replacement);
  }

  async updatePublishedImage(
    user: AuthenticatedUser,
    id: string,
    input: RecipeImageUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>> {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const parsedInput = parseRecipeImageUpdateInput(input);
    const expectedEtag = parseEtag(etag);
    const snapshot = this.#read(actor.tenantId, parseRecipeId(id));
    const published = parseOwnedPublished(actor, snapshot.recipe);
    const replacement = buildPublishedImageUpdate(
      actor,
      { recipe: published, etag: snapshot.etag },
      parsedInput,
      expectedEtag,
      readRepositoryClock(this.#now)
    );
    return this.#replace(snapshot, replacement);
  }

  async tombstoneRecipe(
    user: AuthenticatedUser,
    id: string,
    input: DeleteRecipeInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DeletedRecipeServer>> {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const parsedInput = parseDeleteInput(input);
    const expectedEtag = parseEtag(etag);
    const snapshot = this.#read(actor.tenantId, parseRecipeId(id));
    const recipe = parseOwnedMutableRecipe(actor, snapshot.recipe);
    const replacement = buildRecipeTombstone(
      actor,
      { recipe, etag: snapshot.etag },
      parsedInput,
      expectedEtag,
      readRepositoryClock(this.#now)
    );

    return this.#replace(snapshot, replacement);
  }

  async getOwnedRecipeSearchStatus(
    user: AuthenticatedUser,
    id: string
  ): Promise<RecipeRepositorySnapshot<SearchSyncRecipe>> {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const snapshot = this.#read(actor.tenantId, parseRecipeId(id));
    if (
      snapshot.recipe.status === "draft" ||
      snapshot.recipe.ownerObjectId !== actor.objectId
    ) {
      throw new RecipeRepositoryNotFoundError();
    }
    return {
      recipe: cloneRecipe(snapshot.recipe),
      etag: snapshot.etag
    };
  }

  async getSearchSyncSnapshot(
    tenantId: string,
    id: string
  ): Promise<RecipeRepositorySnapshot<SearchSyncRecipe>> {
    await Promise.resolve();
    const parsedTenantId = tenantIdSchema.safeParse(tenantId);
    if (!parsedTenantId.success) {
      throw new RecipeRepositoryValidationError();
    }
    const snapshot = this.#read(
      parsedTenantId.data,
      parseRecipeId(id)
    );
    if (snapshot.recipe.status === "draft") {
      throw new RecipeRepositoryNotFoundError();
    }
    return {
      recipe: cloneRecipe(snapshot.recipe),
      etag: snapshot.etag
    };
  }

  async listPendingSearchSync(
    tenantId: string,
    options: PendingSearchSyncPageOptions
  ): Promise<
    RecipeRepositoryPage<RecipeRepositorySnapshot<SearchSyncRecipe>>
  > {
    await Promise.resolve();
    const parsedTenantId = tenantIdSchema.safeParse(tenantId);
    if (
      !parsedTenantId.success ||
      !(options.asOf instanceof Date) ||
      Number.isNaN(options.asOf.getTime()) ||
      !Number.isInteger(options.maxAttempts) ||
      options.maxAttempts < 1 ||
      options.maxAttempts > 10
    ) {
      throw new RecipeRepositoryValidationError();
    }
    const page = parsePageOptions(options);
    const asOf = options.asOf.getTime();
    const candidates = [...this.#items.values()]
      .filter((snapshot) => {
        const recipe = snapshot.recipe;
        return (
          recipe.tenantId === parsedTenantId.data &&
          recipe.status !== "draft" &&
          recipe.searchSync.status === "pending" &&
          recipe.searchSync.nextAttemptAt !== null &&
          Date.parse(recipe.searchSync.nextAttemptAt) <= asOf
        );
      })
      .sort(
        (left, right) =>
          (
            left.recipe.status === "draft"
              ? ""
              : left.recipe.searchSync.nextAttemptAt ?? ""
          ).localeCompare(
            right.recipe.status === "draft"
              ? ""
              : right.recipe.searchSync.nextAttemptAt ?? ""
          ) || left.recipe.id.localeCompare(right.recipe.id)
      );
    const offset =
      page.continuationToken === undefined
        ? 0
        : decodeSearchSyncCursor(
            page.continuationToken,
            parsedTenantId.data
          );
    if (offset > candidates.length) {
      throw new RecipeRepositoryValidationError();
    }
    const pageItems = candidates.slice(
      offset,
      offset + page.pageSize
    );
    const items = pageItems.map((snapshot) => {
      if (snapshot.recipe.status === "draft") {
        throw new RecipeRepositoryDataIntegrityError();
      }
      return {
        recipe: cloneRecipe(snapshot.recipe),
        etag: snapshot.etag
      };
    });
    const hasMore = offset + items.length < candidates.length;
    const nextContinuationToken = hasMore
      ? encodeSearchSyncCursor({
          version: 1,
          kind: "pendingSearchSync",
          tenantId: parsedTenantId.data,
          offset: offset + items.length
        })
      : undefined;

    return {
      items,
      pageSize: page.pageSize,
      hasMore,
      ...(nextContinuationToken === undefined
        ? {}
        : { nextContinuationToken })
    };
  }

  async markSearchSyncSucceeded(
    owner: RecipeCleanupOwner,
    id: string,
    targetVersion: number,
    etag: string,
    attemptedAt: Date
  ): Promise<RecipeRepositorySnapshot<SearchSyncRecipe>> {
    await Promise.resolve();
    const parsedOwner = parseRecipeCleanupOwner(owner);
    const snapshot = this.#read(parsedOwner.tenantId, parseRecipeId(id));
    if (snapshot.recipe.status === "draft") {
      throw new RecipeRepositoryNotFoundError();
    }
    const replacement = buildSearchSyncSuccess(
      parsedOwner,
      { recipe: snapshot.recipe, etag: snapshot.etag },
      targetVersion,
      etag,
      attemptedAt
    );
    return this.#replace(snapshot, replacement);
  }

  async markSearchSyncFailed(
    owner: RecipeCleanupOwner,
    id: string,
    targetVersion: number,
    etag: string,
    input: SearchSyncFailureInput
  ): Promise<RecipeRepositorySnapshot<SearchSyncRecipe>> {
    await Promise.resolve();
    const parsedOwner = parseRecipeCleanupOwner(owner);
    const snapshot = this.#read(parsedOwner.tenantId, parseRecipeId(id));
    if (snapshot.recipe.status === "draft") {
      throw new RecipeRepositoryNotFoundError();
    }
    const replacement = buildSearchSyncFailure(
      parsedOwner,
      { recipe: snapshot.recipe, etag: snapshot.etag },
      targetVersion,
      etag,
      input
    );
    return this.#replace(snapshot, replacement);
  }

  async listExpiredDrafts(
    user: AuthenticatedUser,
    options?: RecipeRepositoryPageOptions
  ): Promise<
    RecipeRepositoryPage<RecipeRepositorySnapshot<DraftRecipeServer>>
  > {
    await Promise.resolve();
    const actor = parseAuthenticatedUser(user);
    const page = parsePageOptions(options);
    const now = readRepositoryClock(this.#now).getTime();
    const candidates = [...this.#items.values()]
      .filter(
        (snapshot) =>
          snapshot.recipe.tenantId === actor.tenantId &&
          snapshot.recipe.status === "draft" &&
          snapshot.recipe.ownerObjectId === actor.objectId &&
          Date.parse(snapshot.recipe.expiresAt) <= now
      )
      .map((snapshot) => snapshot)
      .sort(
        (left, right) =>
          left.recipe.status === "draft" &&
          right.recipe.status === "draft"
            ? left.recipe.expiresAt.localeCompare(
                right.recipe.expiresAt
              ) || left.recipe.id.localeCompare(right.recipe.id)
            : 0
      );
    const offset =
      page.continuationToken === undefined
        ? 0
        : decodeCursor(page.continuationToken, "expiredDrafts", actor);
    if (offset > candidates.length) {
      throw new RecipeRepositoryValidationError();
    }
    const pageItems = candidates.slice(offset, offset + page.pageSize);
    const items = pageItems.map((snapshot) =>
      this.#cloneDraftSnapshot(snapshot, actor)
    );
    const hasMore = offset + items.length < candidates.length;
    const nextContinuationToken = hasMore
      ? encodeCursor({
          version: 1,
          kind: "expiredDrafts",
          tenantId: actor.tenantId,
          ownerObjectId: actor.objectId,
          offset: offset + items.length
        })
      : undefined;

    return {
      items,
      pageSize: page.pageSize,
      hasMore,
      ...(nextContinuationToken === undefined
        ? {}
        : { nextContinuationToken })
    };
  }

  async listExpiredDraftsForCleanup(
    tenantId: string,
    options?: RecipeRepositoryPageOptions
  ): Promise<
    RecipeRepositoryPage<RecipeRepositorySnapshot<DraftRecipeServer>>
  > {
    await Promise.resolve();
    const parsedTenantId = tenantIdSchema.safeParse(tenantId);
    if (!parsedTenantId.success) {
      throw new RecipeRepositoryValidationError();
    }
    const page = parsePageOptions(options);
    const now = readRepositoryClock(this.#now).getTime();
    const candidates = [...this.#items.values()]
      .filter(
        (snapshot) =>
          snapshot.recipe.tenantId === parsedTenantId.data &&
          snapshot.recipe.status === "draft" &&
          Date.parse(snapshot.recipe.expiresAt) <= now
      )
      .sort(
        (left, right) =>
          left.recipe.status === "draft" &&
          right.recipe.status === "draft"
            ? left.recipe.expiresAt.localeCompare(
                right.recipe.expiresAt
              ) || left.recipe.id.localeCompare(right.recipe.id)
            : 0
      );
    const offset =
      page.continuationToken === undefined
        ? 0
        : decodeCleanupCursor(page.continuationToken, parsedTenantId.data);
    if (offset > candidates.length) {
      throw new RecipeRepositoryValidationError();
    }
    const pageItems = candidates.slice(offset, offset + page.pageSize);
    const items = pageItems.map((snapshot) =>
      this.#cloneCleanupDraftSnapshot(snapshot)
    );
    const hasMore = offset + items.length < candidates.length;
    const nextContinuationToken = hasMore
      ? encodeCleanupCursor({
          version: 1,
          kind: "cleanupExpiredDrafts",
          tenantId: parsedTenantId.data,
          offset: offset + items.length
        })
      : undefined;
    return {
      items,
      pageSize: page.pageSize,
      hasMore,
      ...(nextContinuationToken === undefined
        ? {}
        : { nextContinuationToken })
    };
  }

  async tombstoneExpiredDraft(
    tenantId: string,
    id: string,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DeletedRecipeServer>> {
    await Promise.resolve();
    const parsedTenantId = tenantIdSchema.safeParse(tenantId);
    if (!parsedTenantId.success) {
      throw new RecipeRepositoryValidationError();
    }
    const snapshot = this.#read(
      parsedTenantId.data,
      parseRecipeId(id)
    );
    if (snapshot.recipe.status !== "draft") {
      throw new RecipeRepositoryNotFoundError();
    }
    const replacement = buildExpiredDraftTombstone(
      { recipe: snapshot.recipe, etag: snapshot.etag },
      etag,
      readRepositoryClock(this.#now)
    );
    return this.#replace(snapshot, replacement);
  }

  async updateDeletedImageCleanup(
    owner: RecipeCleanupOwner,
    id: string,
    status: DeletedImageCleanupStatus,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DeletedRecipeServer>> {
    await Promise.resolve();
    const parsedOwner = parseRecipeCleanupOwner(owner);
    const snapshot = this.#read(
      parsedOwner.tenantId,
      parseRecipeId(id)
    );
    if (snapshot.recipe.status !== "deleted") {
      throw new RecipeRepositoryNotFoundError();
    }
    const replacement = buildDeletedImageCleanup(
      parsedOwner,
      { recipe: snapshot.recipe, etag: snapshot.etag },
      parseDeletedImageCleanupStatus(status),
      etag
    );
    return this.#replace(snapshot, replacement);
  }

  #paginateDrafts(
    candidates: readonly DraftRecipeServer[],
    kind: "activeDrafts",
    user: AuthenticatedUser,
    pageSize: number,
    continuationToken: string | undefined
  ): RecipeRepositoryPage<DraftRecipeListItem> {
    const offset =
      continuationToken === undefined
        ? 0
        : decodeCursor(continuationToken, kind, user);
    if (offset > candidates.length) {
      throw new RecipeRepositoryValidationError();
    }
    const items = candidates
      .slice(offset, offset + pageSize)
      .map((recipe) => toDraftListItem(cloneRecipe(recipe)));
    const hasMore = offset + items.length < candidates.length;
    const nextContinuationToken = hasMore
      ? encodeCursor({
          version: 1,
          kind,
          tenantId: user.tenantId,
          ownerObjectId: user.objectId,
          offset: offset + items.length
        })
      : undefined;

    return {
      items,
      pageSize,
      hasMore,
      ...(nextContinuationToken === undefined
        ? {}
        : { nextContinuationToken })
    };
  }

  #read(tenantId: string, id: string): StoredRecipe {
    const snapshot = this.#items.get(this.#key(tenantId, id));
    if (snapshot === undefined) {
      throw new RecipeRepositoryNotFoundError();
    }

    return {
      recipe: parseServerRecipe(snapshot.recipe),
      etag: snapshot.etag
    };
  }

  #replace<TRecipe extends ServerRecipe>(
    previous: StoredRecipe,
    replacement: TRecipe
  ): RecipeRepositorySnapshot<TRecipe> {
    const current = this.#items.get(
      this.#key(replacement.tenantId, replacement.id)
    );

    if (
      current === undefined ||
      current.recipe.id !== previous.recipe.id ||
      current.etag !== previous.etag
    ) {
      throw new RecipeRepositoryConflictError(
        replacement.version - 1,
        current?.recipe.version
      );
    }

    const snapshot = {
      recipe: parseServerRecipe(replacement),
      etag: this.#newEtag()
    };
    this.#items.set(this.#key(replacement.tenantId, replacement.id), snapshot);
    const parsed = parseServerRecipe(snapshot.recipe);
    if (
      parsed.id !== replacement.id ||
      parsed.status !== replacement.status
    ) {
      throw new RecipeRepositoryDataIntegrityError();
    }

    return this.#cloneSnapshot({
      recipe: replacement,
      etag: snapshot.etag
    });
  }

  #cloneDraftSnapshot(
    snapshot: StoredRecipe,
    user: AuthenticatedUser
  ): RecipeRepositorySnapshot<DraftRecipeServer> {
    const draft = parseOwnedDraft(user, snapshot.recipe);
    return { recipe: cloneRecipe(draft), etag: snapshot.etag };
  }

  #cloneCleanupDraftSnapshot(
    snapshot: StoredRecipe
  ): RecipeRepositorySnapshot<DraftRecipeServer> {
    const parsed = parseServerRecipe(snapshot.recipe);
    if (parsed.status !== "draft") {
      throw new RecipeRepositoryDataIntegrityError();
    }
    return { recipe: cloneRecipe(parsed), etag: snapshot.etag };
  }

  #cloneSnapshot<TRecipe extends ServerRecipe>(
    snapshot: RecipeRepositorySnapshot<TRecipe>
  ): RecipeRepositorySnapshot<TRecipe> {
    return {
      recipe: cloneRecipe(snapshot.recipe),
      etag: snapshot.etag
    };
  }

  #newEtag(): string {
    return `"${randomUUID()}"`;
  }

  #key(tenantId: string, id: string): string {
    return `${tenantId}/${id}`;
  }
}
