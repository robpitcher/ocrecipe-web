import type {
  RecipeSearchSyncOutcome,
  RecipeSearchSyncPort,
  RecipeSearchSyncResult
} from "../app-dependencies.js";
import {
  categorizeRecipeSearchError,
  type RecipeSearchIndexWriteRepository
} from "../repositories/recipe-search-index-repository.js";
import {
  parseAuthenticatedUser,
  type RecipeCleanupOwner,
  type RecipeRepository,
  type RecipeRepositorySnapshot,
  type SearchSyncRecipe
} from "../repositories/recipe-repository.js";
import type {
  AuthenticatedUser,
  DeletedRecipeServer,
  PublishedRecipeServer,
  SearchSyncErrorCategory
} from "@ocrecipe/shared";

const defaultWorkerBatchSize = 5;
const defaultWorkerIntervalMs = 15_000;
const retryBaseMilliseconds = 2_000;
const retryMaximumMilliseconds = 2 * 60_000;

function validClock(now: () => Date): Date {
  const value = now();
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error("Search synchronization clock is invalid.");
  }
  return value;
}

function pendingOutcome(
  recipe: SearchSyncRecipe
): RecipeSearchSyncOutcome {
  if (recipe.searchSync.status === "synced") {
    return "synced";
  }
  if (recipe.searchSync.status === "cleanupFailed") {
    return "saved-but-search-cleanup-failed";
  }
  return recipe.status === "deleted"
    ? "saved-but-cleanup-pending"
    : "saved-but-indexing-pending";
}

function ownerFromRecipe(recipe: SearchSyncRecipe): RecipeCleanupOwner {
  return {
    ownerObjectId: recipe.ownerObjectId,
    tenantId: recipe.tenantId
  };
}

export interface RecipeSearchSyncServiceOptions {
  readonly maxAttempts: number;
  readonly windowMinutes: number;
  readonly now?: () => Date;
}

export interface RecipeSearchSyncBatchResult {
  readonly attempted: number;
  readonly failed: number;
  readonly pending: number;
  readonly skipped: number;
  readonly synced: number;
}

export class RecipeSearchSyncService implements RecipeSearchSyncPort {
  readonly #index: RecipeSearchIndexWriteRepository;
  readonly #repository: RecipeRepository;
  readonly #maxAttempts: number;
  readonly #windowMinutes: number;
  readonly #now: () => Date;
  readonly #recipeLocks = new Map<string, Promise<void>>();

  constructor(
    repository: RecipeRepository,
    index: RecipeSearchIndexWriteRepository,
    options: RecipeSearchSyncServiceOptions
  ) {
    if (
      !Number.isInteger(options.maxAttempts) ||
      options.maxAttempts < 1 ||
      options.maxAttempts > 10 ||
      !Number.isInteger(options.windowMinutes) ||
      options.windowMinutes < 1 ||
      options.windowMinutes > 30
    ) {
      throw new Error("Search synchronization configuration is invalid.");
    }
    this.#repository = repository;
    this.#index = index;
    this.#maxAttempts = options.maxAttempts;
    this.#windowMinutes = options.windowMinutes;
    this.#now = options.now ?? (() => new Date());
  }

  async upsertPublished(
    user: AuthenticatedUser,
    snapshot: RecipeRepositorySnapshot<PublishedRecipeServer>
  ): Promise<RecipeSearchSyncResult<PublishedRecipeServer>> {
    let actor: AuthenticatedUser;
    try {
      actor = parseAuthenticatedUser(user);
    } catch {
      return fallbackResult(snapshot);
    }
    if (
      snapshot.recipe.tenantId !== actor.tenantId ||
      snapshot.recipe.ownerObjectId !== actor.objectId
    ) {
      return fallbackResult(snapshot);
    }
    return await this.#serializeRecipe(
      snapshot.recipe.id,
      async () =>
        await this.#reconcileExpectedPublished(snapshot)
    );
  }

  async deletePublished(
    user: AuthenticatedUser,
    snapshot: RecipeRepositorySnapshot<DeletedRecipeServer>
  ): Promise<RecipeSearchSyncResult<DeletedRecipeServer>> {
    let actor: AuthenticatedUser;
    try {
      actor = parseAuthenticatedUser(user);
    } catch {
      return fallbackResult(snapshot);
    }
    if (
      snapshot.recipe.tenantId !== actor.tenantId ||
      snapshot.recipe.ownerObjectId !== actor.objectId
    ) {
      return fallbackResult(snapshot);
    }
    return await this.#serializeRecipe(
      snapshot.recipe.id,
      async () =>
        await this.#reconcileExpectedDeleted(snapshot)
    );
  }

  async reconcileSnapshot(
    snapshot: RecipeRepositorySnapshot<SearchSyncRecipe>
  ): Promise<RecipeSearchSyncResult<SearchSyncRecipe>> {
    return await this.#serializeRecipe(
      snapshot.recipe.id,
      async () =>
        snapshot.recipe.status === "published"
          ? await this.#reconcileExpectedPublished(
              snapshot as RecipeRepositorySnapshot<PublishedRecipeServer>
            )
          : await this.#reconcileExpectedDeleted(
              snapshot as RecipeRepositorySnapshot<DeletedRecipeServer>
            )
    );
  }

  async reconcilePending(
    tenantId: string,
    pageSize = defaultWorkerBatchSize
  ): Promise<RecipeSearchSyncBatchResult> {
    const boundedPageSize =
      Number.isInteger(pageSize) && pageSize > 0
        ? Math.min(pageSize, defaultWorkerBatchSize)
        : defaultWorkerBatchSize;
    const asOf = validClock(this.#now);
    const page = await this.#repository.listPendingSearchSync(
      tenantId,
      {
        asOf,
        maxAttempts: this.#maxAttempts,
        pageSize: boundedPageSize
      }
    );
    let failed = 0;
    let pending = 0;
    let skipped = 0;
    let synced = 0;

    for (const snapshot of page.items) {
      const result = await this.reconcileSnapshot(snapshot);
      if (result.outcome === "synced") {
        synced += 1;
      } else if (
        result.outcome === "saved-but-search-cleanup-failed"
      ) {
        failed += 1;
      } else if (
        result.snapshot.recipe.searchSync.status === "pending"
      ) {
        pending += 1;
      } else {
        skipped += 1;
      }
    }

    return {
      attempted: page.items.length,
      failed,
      pending,
      skipped,
      synced
    };
  }

  async #reconcileExpectedPublished(
    expected: RecipeRepositorySnapshot<PublishedRecipeServer>
  ): Promise<RecipeSearchSyncResult<PublishedRecipeServer>> {
    const refreshed =
      await this.#refreshExpected(expected, "published");
    if (refreshed === null) {
      return fallbackResult(expected);
    }
    if (
      refreshed.recipe.searchSync.status !== "pending"
    ) {
      return resultFromSnapshot(refreshed);
    }

    const attemptedAt = validClock(this.#now);
    if (this.#budgetExpired(refreshed, attemptedAt)) {
      return await this.#recordFailure(
        refreshed,
        "UNAVAILABLE",
        attemptedAt,
        true,
        refreshed.recipe.searchSync.attemptCount <
          this.#maxAttempts
      );
    }

    try {
      await this.#index.mergeOrUpload(refreshed.recipe);
    } catch (error: unknown) {
      return await this.#recordFailure(
        refreshed,
        categorizeRecipeSearchError(error),
        validClock(this.#now)
      );
    }

    try {
      const completed =
        await this.#repository.markSearchSyncSucceeded(
          ownerFromRecipe(refreshed.recipe),
          refreshed.recipe.id,
          refreshed.recipe.searchSync.targetVersion ??
            refreshed.recipe.version,
          refreshed.etag,
          attemptedAt
        );
      if (completed.recipe.status !== "published") {
        return fallbackResult(expected);
      }
      return resultFromSnapshot({
        recipe: completed.recipe,
        etag: completed.etag
      });
    } catch {
      return fallbackResult(expected);
    }
  }

  async #reconcileExpectedDeleted(
    expected: RecipeRepositorySnapshot<DeletedRecipeServer>
  ): Promise<RecipeSearchSyncResult<DeletedRecipeServer>> {
    const refreshed =
      await this.#refreshExpected(expected, "deleted");
    if (refreshed === null) {
      return fallbackResult(expected);
    }
    if (
      refreshed.recipe.searchSync.status !== "pending"
    ) {
      return resultFromSnapshot(refreshed);
    }

    const attemptedAt = validClock(this.#now);
    if (this.#budgetExpired(refreshed, attemptedAt)) {
      return await this.#recordFailure(
        refreshed,
        "UNAVAILABLE",
        attemptedAt,
        true,
        refreshed.recipe.searchSync.attemptCount <
          this.#maxAttempts
      );
    }

    try {
      await this.#index.delete(refreshed.recipe.id);
    } catch (error: unknown) {
      return await this.#recordFailure(
        refreshed,
        categorizeRecipeSearchError(error),
        validClock(this.#now)
      );
    }

    try {
      const completed =
        await this.#repository.markSearchSyncSucceeded(
          ownerFromRecipe(refreshed.recipe),
          refreshed.recipe.id,
          refreshed.recipe.searchSync.targetVersion ??
            refreshed.recipe.version,
          refreshed.etag,
          attemptedAt
        );
      if (completed.recipe.status !== "deleted") {
        return fallbackResult(expected);
      }
      return resultFromSnapshot({
        recipe: completed.recipe,
        etag: completed.etag
      });
    } catch {
      return fallbackResult(expected);
    }
  }

  async #refreshExpected<TStatus extends "published" | "deleted">(
    expected: RecipeRepositorySnapshot<
      TStatus extends "published"
        ? PublishedRecipeServer
        : DeletedRecipeServer
    >,
    status: TStatus
  ): Promise<
    RecipeRepositorySnapshot<
      TStatus extends "published"
        ? PublishedRecipeServer
        : DeletedRecipeServer
    > | null
  > {
    let refreshed: RecipeRepositorySnapshot<SearchSyncRecipe>;
    try {
      refreshed =
        await this.#repository.getSearchSyncSnapshot(
          expected.recipe.tenantId,
          expected.recipe.id
        );
    } catch {
      return null;
    }
    if (
      refreshed.recipe.status !== status ||
      refreshed.recipe.version !== expected.recipe.version ||
      refreshed.recipe.searchSync.targetVersion !==
        expected.recipe.searchSync.targetVersion
    ) {
      return null;
    }
    return refreshed as RecipeRepositorySnapshot<
      TStatus extends "published"
        ? PublishedRecipeServer
        : DeletedRecipeServer
    >;
  }

  async #recordFailure<
    TRecipe extends PublishedRecipeServer | DeletedRecipeServer
  >(
    snapshot: RecipeRepositorySnapshot<TRecipe>,
    errorCategory: SearchSyncErrorCategory,
    attemptedAt: Date,
    forceTerminal = false,
    countAttempt = true
  ): Promise<RecipeSearchSyncResult<TRecipe>> {
    const nextAttemptCount =
      snapshot.recipe.searchSync.attemptCount +
      (countAttempt ? 1 : 0);
    const deadline =
      Date.parse(snapshot.recipe.updatedAt) +
      this.#windowMinutes * 60_000;
    const terminal =
      forceTerminal ||
      nextAttemptCount >= this.#maxAttempts ||
      attemptedAt.getTime() >= deadline;
    const nextAttemptAt = terminal
      ? null
      : new Date(
          Math.min(
            attemptedAt.getTime() +
              Math.min(
                retryBaseMilliseconds *
                  2 ** Math.max(0, nextAttemptCount - 1),
                retryMaximumMilliseconds
              ),
            deadline
          )
        );

    try {
      const failed =
        await this.#repository.markSearchSyncFailed(
          ownerFromRecipe(snapshot.recipe),
          snapshot.recipe.id,
          snapshot.recipe.searchSync.targetVersion ??
            snapshot.recipe.version,
          snapshot.etag,
          {
            attemptedAt,
            countAttempt,
            errorCategory,
            nextAttemptAt,
            terminal
          }
        );
      if (failed.recipe.status !== snapshot.recipe.status) {
        return fallbackResult(snapshot);
      }
      return resultFromSnapshot({
        recipe: failed.recipe as TRecipe,
        etag: failed.etag
      });
    } catch {
      return fallbackResult(snapshot);
    }
  }

  #budgetExpired(
    snapshot: RecipeRepositorySnapshot<SearchSyncRecipe>,
    now: Date
  ): boolean {
    return (
      snapshot.recipe.searchSync.attemptCount >=
        this.#maxAttempts ||
      now.getTime() >=
        Date.parse(snapshot.recipe.updatedAt) +
          this.#windowMinutes * 60_000
    );
  }

  async #serializeRecipe<T>(
    id: string,
    operation: () => Promise<T>
  ): Promise<T> {
    const previous =
      this.#recipeLocks.get(id) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const current = new Promise<void>((resolve) => {
      release = () => resolve();
    });
    const tail = previous
      .catch(() => undefined)
      .then(() => current);
    this.#recipeLocks.set(id, tail);
    await previous.catch(() => undefined);
    try {
      return await operation();
    } finally {
      release();
      if (this.#recipeLocks.get(id) === tail) {
        this.#recipeLocks.delete(id);
      }
    }
  }
}

function fallbackResult<
  TRecipe extends PublishedRecipeServer | DeletedRecipeServer
>(
  snapshot: RecipeRepositorySnapshot<TRecipe>
): RecipeSearchSyncResult<TRecipe> {
  return {
    outcome: pendingOutcome(snapshot.recipe),
    snapshot
  };
}

function resultFromSnapshot<
  TRecipe extends PublishedRecipeServer | DeletedRecipeServer
>(
  snapshot: RecipeRepositorySnapshot<TRecipe>
): RecipeSearchSyncResult<TRecipe> {
  return {
    outcome: pendingOutcome(snapshot.recipe),
    snapshot
  };
}

export interface StartRecipeSearchSyncWorkerOptions {
  readonly batchSize?: number;
  readonly intervalMs?: number;
  readonly service: RecipeSearchSyncService;
  readonly tenantId: string;
}

export function startRecipeSearchSyncWorker(
  options: StartRecipeSearchSyncWorkerOptions
): () => void {
  let active = false;
  let stopped = false;
  const intervalMs =
    options.intervalMs !== undefined &&
    Number.isInteger(options.intervalMs) &&
    options.intervalMs > 0
      ? options.intervalMs
      : defaultWorkerIntervalMs;
  const run = () => {
    if (active || stopped) {
      return;
    }
    active = true;
    void options.service
      .reconcilePending(options.tenantId, options.batchSize)
      .catch(() => {
        console.error("Recipe Search synchronization batch failed.");
      })
      .finally(() => {
        active = false;
      });
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
