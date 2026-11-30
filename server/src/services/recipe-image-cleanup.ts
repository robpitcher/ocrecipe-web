import type {
  DeletedRecipeServer,
  DraftRecipeServer,
  ServerImageMetadata
} from "@ocrecipe/shared";
import type { RecipeImageService } from "../app-dependencies.js";
import type {
  RecipeRepository,
  RecipeRepositorySnapshot
} from "../repositories/recipe-repository.js";

const defaultCleanupIntervalMilliseconds = 15 * 60 * 1_000;
const defaultCleanupBatchSize = 100;

export interface DeletedImageCleanupResult {
  readonly snapshot: RecipeRepositorySnapshot<DeletedRecipeServer>;
  readonly status: "failed" | "notRequired" | "pending" | "succeeded";
}

export interface RunExpiredDraftCleanupOptions {
  readonly batchSize?: number;
  readonly imageService?: RecipeImageService;
  readonly recipeRepository: RecipeRepository;
  readonly tenantId: string;
}

export interface ExpiredDraftCleanupBatchResult {
  readonly failed: number;
  readonly processed: number;
  readonly scanned: number;
}

export interface StartExpiredDraftCleanupOptions
  extends RunExpiredDraftCleanupOptions {
  readonly intervalMilliseconds?: number;
}

export async function cleanupDeletedRecipeImage(options: {
  readonly image?: ServerImageMetadata;
  readonly imageService?: RecipeImageService;
  readonly recipeRepository: RecipeRepository;
  readonly snapshot: RecipeRepositorySnapshot<DeletedRecipeServer>;
}): Promise<DeletedImageCleanupResult> {
  if (options.image === undefined) {
    return { snapshot: options.snapshot, status: "notRequired" };
  }
  if (options.imageService === undefined) {
    return { snapshot: options.snapshot, status: "pending" };
  }

  let cleanupSucceeded = false;
  try {
    await options.imageService.remove(options.image.blobName);
    cleanupSucceeded = true;
  } catch {
    cleanupSucceeded = false;
  }

  const owner = {
    tenantId: options.snapshot.recipe.tenantId,
    ownerObjectId: options.snapshot.recipe.ownerObjectId
  };
  try {
    const snapshot =
      await options.recipeRepository.updateDeletedImageCleanup(
        owner,
        options.snapshot.recipe.id,
        cleanupSucceeded ? "succeeded" : "failed",
        options.snapshot.etag
      );
    return {
      snapshot,
      status: cleanupSucceeded ? "succeeded" : "failed"
    };
  } catch {
    return {
      snapshot: options.snapshot,
      status: cleanupSucceeded ? "succeeded" : "failed"
    };
  }
}

async function tombstoneExpiredDraft(options: {
  readonly expired: RecipeRepositorySnapshot<DraftRecipeServer>;
  readonly imageService?: RecipeImageService;
  readonly recipeRepository: RecipeRepository;
  readonly tenantId: string;
}): Promise<DeletedImageCleanupResult> {
  const snapshot = await options.recipeRepository.tombstoneExpiredDraft(
    options.tenantId,
    options.expired.recipe.id,
    options.expired.etag
  );
  return cleanupDeletedRecipeImage({
    recipeRepository: options.recipeRepository,
    snapshot,
    ...(options.imageService === undefined
      ? {}
      : { imageService: options.imageService }),
    ...(options.expired.recipe.image === undefined
      ? {}
      : { image: options.expired.recipe.image })
  });
}

export async function runExpiredDraftCleanupBatch(
  options: RunExpiredDraftCleanupOptions
): Promise<ExpiredDraftCleanupBatchResult> {
  const pageSize = Math.min(
    Math.max(Math.trunc(options.batchSize ?? defaultCleanupBatchSize), 1),
    defaultCleanupBatchSize
  );
  const page =
    await options.recipeRepository.listExpiredDraftsForCleanup(
      options.tenantId,
      { pageSize }
    );
  let failed = 0;
  let processed = 0;

  for (const expired of page.items) {
    try {
      const result = await tombstoneExpiredDraft({
        expired,
        recipeRepository: options.recipeRepository,
        tenantId: options.tenantId,
        ...(options.imageService === undefined
          ? {}
          : { imageService: options.imageService })
      });
      processed += 1;
      if (result.status === "failed") {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
  }

  return {
    scanned: page.items.length,
    processed,
    failed
  };
}

export function startExpiredDraftCleanup(
  options: StartExpiredDraftCleanupOptions
): () => void {
  const intervalMilliseconds = Math.max(
    options.intervalMilliseconds ?? defaultCleanupIntervalMilliseconds,
    1
  );
  let active: Promise<void> | undefined;
  let stopped = false;

  const trigger = () => {
    if (stopped || active !== undefined) {
      return;
    }
    active = runExpiredDraftCleanupBatch(options)
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => {
        active = undefined;
      });
  };

  trigger();
  const timer = setInterval(trigger, intervalMilliseconds);
  timer.unref();

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
