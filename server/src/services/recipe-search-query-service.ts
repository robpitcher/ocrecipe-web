import { createHash } from "node:crypto";
import {
  featuredRecipeResponseSchema,
  recipeListResponseSchema,
  type AuthenticatedUser,
  type FeaturedRecipeQuery,
  type FeaturedRecipeResponse,
  type RecipeListQuery,
  type RecipeListResponse
} from "@ocrecipe/shared";
import { toPublishedRecipeListItemClient } from "../api/recipe-client.js";
import {
  RecipeSearchIndexOperationError,
  RecipeSearchQueryValidationError,
  type RecipeSearchCandidate,
  type RecipeSearchIndexQuery,
  type RecipeSearchIndexRepository,
  type RecipeSearchPage
} from "../repositories/recipe-search-index-repository.js";
import type { RecipeReadPrincipal } from "../repositories/recipe-repository.js";
import type {
  RecipeLifecycleValidator,
  ValidatedRecipeSearchResult
} from "./recipe-lifecycle-validator.js";

export const featuredRecipeCandidateLimit = 50;

export class RecipeSearchUnavailableError extends Error {
  readonly retryAfterSeconds: number;

  constructor(cause: unknown) {
    const retryAfterSeconds =
      cause instanceof RecipeSearchIndexOperationError &&
      cause.category === "THROTTLED"
        ? 30
        : 1;
    super("Recipe Search is temporarily unavailable.", { cause });
    this.name = "RecipeSearchUnavailableError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface RecipeSearchQueryServiceOptions {
  readonly now?: () => Date;
}

export interface RecipeSearchReadContext {
  readonly tenantId: string;
  readonly user?: AuthenticatedUser;
}

function dailyRecipeSeed(date: Date): string {
  if (!Number.isFinite(date.getTime())) {
    throw new RangeError("The featured recipe clock is invalid.");
  }
  return date.toISOString().slice(0, 10);
}

function seededRecipeKey(seed: string, id: string): string {
  return createHash("sha256")
    .update(seed, "utf8")
    .update("\0", "utf8")
    .update(id, "utf8")
    .digest("hex");
}

function readPrincipal(
  access: RecipeSearchReadContext
): RecipeReadPrincipal {
  return {
    tenantId: access.tenantId,
    ...(access.user === undefined ? {} : { objectId: access.user.objectId })
  };
}

export class RecipeSearchQueryService {
  readonly #index: RecipeSearchIndexRepository;
  readonly #lifecycleValidator: RecipeLifecycleValidator;
  readonly #now: () => Date;

  constructor(
    index: RecipeSearchIndexRepository,
    lifecycleValidator: RecipeLifecycleValidator,
    options: RecipeSearchQueryServiceOptions = {}
  ) {
    this.#index = index;
    this.#lifecycleValidator = lifecycleValidator;
    this.#now = options.now ?? (() => new Date());
  }

  async list(
    access: RecipeSearchReadContext,
    query: RecipeListQuery
  ): Promise<RecipeListResponse> {
    const reader = readPrincipal(access);
    const page = await this.#search({
      tenantId: reader.tenantId,
      ...(reader.objectId === undefined
        ? {}
        : { readerObjectId: reader.objectId }),
      pageSize: query.pageSize,
      sort: query.sort,
      includeFacets: true,
      ...(query.query === undefined ? {} : { query: query.query }),
      ...(query.category === undefined
        ? {}
        : { category: query.category }),
      ...(query.tag === undefined ? {} : { tag: query.tag }),
      ...(query.letter === undefined ? {} : { letter: query.letter }),
      ...(query.page === undefined ? {} : { page: query.page }),
      ...(query.continuation === undefined
        ? {}
        : { continuation: query.continuation })
    });
    const validated = await this.#lifecycleValidator.validatePublishedPage(
      reader,
      page.candidates
    );
    const includeScores =
      query.query !== undefined &&
      query.query.length > 0 &&
      query.sort === "relevance" &&
      query.letter === undefined;
    const items = validated.map(({ candidate, snapshot }) =>
      toPublishedRecipeListItemClient(
        access.user,
        snapshot.recipe,
        includeScores ? candidate.score : undefined
      )
    );
    if (
      query.page === undefined &&
      page.hasMore &&
      page.nextContinuationToken === undefined
    ) {
      throw new RecipeSearchUnavailableError(
        new RecipeSearchIndexOperationError("UNKNOWN")
      );
    }
    const hasUnvalidatedCandidates =
      validated.length !== page.candidates.length;

    return recipeListResponseSchema.parse({
      items,
      pagination: {
        ...(query.page === undefined ? {} : { page: query.page }),
        pageSize: page.pageSize,
        itemCount: items.length,
        hasMore: hasUnvalidatedCandidates ? false : page.hasMore,
        ...(!hasUnvalidatedCandidates &&
        query.page === undefined &&
        page.nextContinuationToken !== undefined
          ? {
              nextContinuationToken:
                page.nextContinuationToken
            }
          : {})
      }
    });
  }

  async featured(
    access: RecipeSearchReadContext,
    query: FeaturedRecipeQuery
  ): Promise<FeaturedRecipeResponse> {
    const reader = readPrincipal(access);
    const page = await this.#search({
      tenantId: reader.tenantId,
      ...(reader.objectId === undefined
        ? {}
        : { readerObjectId: reader.objectId }),
      pageSize: featuredRecipeCandidateLimit,
      sort: "updated-desc",
      includeFacets: false
    });
    const validated = await this.#lifecycleValidator.validatePublishedPage(
      reader,
      page.candidates
    );
    const seed = dailyRecipeSeed(this.#now());
    const selected = this.#selectFeatured(validated, seed, query.count);

    return featuredRecipeResponseSchema.parse({
      items: selected.map(({ snapshot }) =>
        toPublishedRecipeListItemClient(access.user, snapshot.recipe)
      )
    });
  }

  async #search(
    query: RecipeSearchIndexQuery
  ): Promise<RecipeSearchPage> {
    try {
      return await this.#index.searchPublished(query);
    } catch (error: unknown) {
      if (error instanceof RecipeSearchQueryValidationError) {
        throw error;
      }
      console.error(
        error instanceof RecipeSearchIndexOperationError
          ? `Recipe Search query failed with ${error.category}.`
          : "Recipe Search query failed with an unexpected error."
      );
      throw new RecipeSearchUnavailableError(error);
    }
  }

  #selectFeatured(
    results: readonly ValidatedRecipeSearchResult<RecipeSearchCandidate>[],
    seed: string,
    count: number
  ): readonly ValidatedRecipeSearchResult<RecipeSearchCandidate>[] {
    return [...results]
      .sort((left, right) => {
        const leftKey = seededRecipeKey(seed, left.candidate.id);
        const rightKey = seededRecipeKey(seed, right.candidate.id);
        return (
          leftKey.localeCompare(rightKey) ||
          left.candidate.id.localeCompare(right.candidate.id)
        );
      })
      .slice(0, count);
  }
}
