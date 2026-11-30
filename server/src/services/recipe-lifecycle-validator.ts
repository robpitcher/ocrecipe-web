import type {
  PublishedRecipeServer
} from "@ocrecipe/shared";
import {
  assertBoundedResultCount,
  RecipeRepositoryNotFoundError,
  type RecipeRepository,
  type RecipeReadPrincipal,
  type RecipeRepositorySnapshot
} from "../repositories/recipe-repository.js";

export interface RecipeSearchResultCandidate {
  readonly id: string;
  readonly tenantId: string;
  readonly updatedAt: string;
  readonly version?: number;
}

export interface ValidatedRecipeSearchResult<
  TCandidate extends RecipeSearchResultCandidate
> {
  readonly candidate: TCandidate;
  readonly snapshot: RecipeRepositorySnapshot<PublishedRecipeServer>;
}

export interface RecipeLifecycleValidator {
  validatePublishedPage<
    TCandidate extends RecipeSearchResultCandidate
  >(
    reader: RecipeReadPrincipal,
    candidates: readonly TCandidate[]
  ): Promise<readonly ValidatedRecipeSearchResult<TCandidate>[]>;
}

export class CosmosRecipeLifecycleValidator
  implements RecipeLifecycleValidator
{
  readonly #repository: RecipeRepository;

  constructor(repository: RecipeRepository) {
    this.#repository = repository;
  }

  async validatePublishedPage<
    TCandidate extends RecipeSearchResultCandidate
  >(
    reader: RecipeReadPrincipal,
    candidates: readonly TCandidate[]
  ): Promise<readonly ValidatedRecipeSearchResult<TCandidate>[]> {
    assertBoundedResultCount(candidates.length);
    const uniqueCandidates: TCandidate[] = [];
    const seen = new Set<string>();
    for (const candidate of candidates) {
      if (
        seen.has(candidate.id) ||
        candidate.tenantId !== reader.tenantId
      ) {
        continue;
      }
      seen.add(candidate.id);
      uniqueCandidates.push(candidate);
    }

    const results = new Array<
      ValidatedRecipeSearchResult<TCandidate> | undefined
    >(uniqueCandidates.length);
    let cursor = 0;
    const validate = async (
      candidate: TCandidate,
      index: number
    ): Promise<void> => {
      let snapshot: RecipeRepositorySnapshot<PublishedRecipeServer>;
      try {
        snapshot = await this.#repository.getPublished(
          reader,
          candidate.id
        );
      } catch (error: unknown) {
        if (error instanceof RecipeRepositoryNotFoundError) {
          return;
        }
        throw error;
      }
      if (
        snapshot.recipe.searchSync.status !== "synced" ||
        snapshot.recipe.searchSync.indexedVersion !==
          snapshot.recipe.version ||
        candidate.updatedAt !== snapshot.recipe.updatedAt ||
        (candidate.version !== undefined &&
          candidate.version !== snapshot.recipe.version)
      ) {
        return;
      }
      results[index] = { candidate, snapshot };
    };
    const worker = async () => {
      while (cursor < uniqueCandidates.length) {
        const index = cursor;
        cursor += 1;
        const candidate = uniqueCandidates[index];
        if (candidate !== undefined) {
          await validate(candidate, index);
        }
      }
    };
    const workers = Array.from(
      { length: Math.min(8, uniqueCandidates.length) },
      () => worker()
    );
    await Promise.all(workers);
    return results.filter(
      (
        result
      ): result is ValidatedRecipeSearchResult<TCandidate> =>
        result !== undefined
    );
  }
}
