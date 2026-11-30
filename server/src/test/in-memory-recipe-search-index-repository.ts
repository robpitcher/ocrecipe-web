import type { PublishedRecipeServer } from "@ocrecipe/shared";
import {
  RecipeSearchIndexOperationError,
  RecipeSearchQueryValidationError,
  type RecipeSearchIndexQuery,
  type RecipeSearchIndexRepository,
  type RecipeSearchPage
} from "../repositories/recipe-search-index-repository.js";
import {
  toPublishedRecipeSearchProjection,
  type PublishedRecipeSearchProjection
} from "../repositories/recipe-search-projection.js";

interface SearchCursor {
  readonly fingerprint: string;
  readonly offset: number;
  readonly version: 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function encodeCursor(cursor: SearchCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeCursor(
  token: string,
  fingerprint: string
): number {
  let value: unknown;
  try {
    value = JSON.parse(
      Buffer.from(token, "base64url").toString("utf8")
    ) as unknown;
  } catch {
    throw new RecipeSearchQueryValidationError("continuation");
  }
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    value.fingerprint !== fingerprint ||
    typeof value.offset !== "number" ||
    !Number.isSafeInteger(value.offset) ||
    value.offset < 0
  ) {
    throw new RecipeSearchQueryValidationError("continuation");
  }
  return value.offset;
}

function queryFingerprint(query: RecipeSearchIndexQuery): string {
  return JSON.stringify({
    category: query.category ?? null,
    includeFacets: query.includeFacets,
    letter: query.letter ?? null,
    pageSize: query.pageSize,
    query: query.query ?? null,
    sort: query.sort,
    tag: query.tag ?? null,
    tenantId: query.tenantId,
    readerObjectId: query.readerObjectId ?? null
  });
}

function matchingTerms(document: PublishedRecipeSearchProjection): string {
  return [
    document.title,
    document.description ?? "",
    document.notes ?? "",
    ...document.ingredients,
    ...document.instructions,
    ...document.categories,
    ...document.tags
  ]
    .join(" ")
    .toLocaleLowerCase("en-US");
}

function searchScore(
  document: PublishedRecipeSearchProjection,
  query: string | undefined
): number {
  if (query === undefined || query.trim().length === 0) {
    return 1;
  }
  const terms = query
    .toLocaleLowerCase("en-US")
    .split(/\s+/u)
    .filter((term) => term.length > 0);
  const content = matchingTerms(document);
  return terms.reduce(
    (score, term) => score + (content.includes(term) ? 1 : 0),
    0
  );
}

function facetValues(
  values: readonly string[]
): readonly { readonly value: string; readonly count: number }[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort(
      (left, right) =>
        right.count - left.count ||
        left.value.localeCompare(right.value)
    )
    .slice(0, 100);
}

export class InMemoryRecipeSearchIndexRepository
  implements RecipeSearchIndexRepository
{
  readonly documents = new Map<
    string,
    PublishedRecipeSearchProjection
  >();
  readonly queries: RecipeSearchIndexQuery[] = [];
  unavailable = false;

  seed(recipe: PublishedRecipeServer): void {
    this.documents.set(
      recipe.id,
      toPublishedRecipeSearchProjection(recipe)
    );
  }

  seedProjection(projection: PublishedRecipeSearchProjection): void {
    this.documents.set(projection.id, structuredClone(projection));
  }

  async mergeOrUpload(recipe: PublishedRecipeServer): Promise<void> {
    await Promise.resolve();
    this.seed(recipe);
  }

  async delete(id: string): Promise<void> {
    await Promise.resolve();
    this.documents.delete(id);
  }

  async searchPublished(
    query: RecipeSearchIndexQuery
  ): Promise<RecipeSearchPage> {
    await Promise.resolve();
    this.queries.push(structuredClone(query));
    if (this.unavailable) {
      throw new RecipeSearchIndexOperationError("UNAVAILABLE");
    }
    if (query.pageSize < 1 || query.pageSize > 100) {
      throw new RecipeSearchIndexOperationError("INVALID_DOCUMENT");
    }
    const fingerprint = queryFingerprint(query);
    const offset =
      query.continuation !== undefined
        ? decodeCursor(query.continuation, fingerprint)
        : query.page === undefined
          ? 0
          : (query.page - 1) * query.pageSize;
    const scored = [...this.documents.values()]
      .filter(
        (document) =>
          document.tenantId === query.tenantId &&
          document.status === "published" &&
          (document.isPublic ||
            (query.readerObjectId !== undefined &&
              document.ownerObjectId === query.readerObjectId))
      )
      .filter(
        (document) =>
          query.category === undefined ||
          document.categories.includes(query.category)
      )
      .filter(
        (document) =>
          query.tag === undefined ||
          document.tags.includes(query.tag)
      )
      .filter(
        (document) =>
          query.letter === undefined ||
          document.firstLetter === query.letter
      )
      .map((document) => ({
        document,
        score: searchScore(document, query.query)
      }))
      .filter(
        ({ score }) =>
          query.query === undefined ||
          query.query.trim().length === 0 ||
          score > 0
      );

    scored.sort((left, right) => {
      if (query.sort === "title-asc" || query.letter !== undefined) {
        return (
          left.document.normalizedTitle.localeCompare(
            right.document.normalizedTitle
          ) ||
          right.document.updatedAt.localeCompare(
            left.document.updatedAt
          ) ||
          left.document.id.localeCompare(right.document.id)
        );
      }
      if (query.sort === "title-desc") {
        return (
          right.document.normalizedTitle.localeCompare(
            left.document.normalizedTitle
          ) ||
          right.document.updatedAt.localeCompare(
            left.document.updatedAt
          ) ||
          left.document.id.localeCompare(right.document.id)
        );
      }
      if (query.sort === "updated-desc") {
        return (
          right.document.updatedAt.localeCompare(
            left.document.updatedAt
          ) ||
          left.document.normalizedTitle.localeCompare(
            right.document.normalizedTitle
          ) ||
          left.document.id.localeCompare(right.document.id)
        );
      }
      return (
        right.score - left.score ||
        left.document.normalizedTitle.localeCompare(
          right.document.normalizedTitle
        ) ||
        left.document.id.localeCompare(right.document.id)
      );
    });

    const items = scored.slice(offset, offset + query.pageSize);
    const hasMore = offset + items.length < scored.length;
    return {
      candidates: items.map(({ document, score }) => ({
        id: document.id,
        tenantId: document.tenantId,
        updatedAt: document.updatedAt,
        score
      })),
      facets: {
        categories: query.includeFacets
          ? facetValues(
              scored.flatMap(({ document }) => [
                ...document.categories
              ])
            )
          : [],
        tags: query.includeFacets
          ? facetValues(
              scored.flatMap(({ document }) => [
                ...document.tags
              ])
            )
          : []
      },
      pageSize: query.pageSize,
      totalCount: scored.length,
      hasMore,
      ...(query.page === undefined && hasMore
        ? {
            nextContinuationToken: encodeCursor({
              fingerprint,
              offset: offset + items.length,
              version: 1
            })
          }
        : {})
    };
  }
}
