import {
  SearchClient,
  odata,
  type FacetResult,
  type IndexDocumentsResult,
  type SearchClientOptions
} from "@azure/search-documents";
import {
  DefaultAzureCredential,
  ManagedIdentityCredential
} from "@azure/identity";
import {
  entraObjectIdSchema,
  isoTimestampSchema,
  paginationContinuationTokenSchema,
  paginationPageSchema,
  paginationPageSizeSchema,
  recipeIdSchema,
  recipeListLetterSchema,
  recipeListSortSchema,
  recipeTaxonomyValueSchema,
  tenantIdSchema,
  type PublishedRecipeServer,
  type RecipeListSort,
  type RuntimeConfig,
  type SearchSyncErrorCategory
} from "@ocrecipe/shared";
import {
  toPublishedRecipeSearchProjection,
  type PublishedRecipeSearchProjection
} from "./recipe-search-projection.js";

export const recipeSearchIndexName = "recipes-v1";

export const recipeSearchEnvironmentVariableNames = Object.freeze({
  endpoint: "SEARCH_SERVICE_ENDPOINT",
  indexName: "SEARCH_INDEX_NAME",
  managedIdentityClientId: "AZURE_CLIENT_ID"
} as const);

export class RecipeSearchIndexConfigurationError extends Error {
  readonly variable: string;

  constructor(variable: string) {
    super("Recipe Search index configuration is invalid.");
    this.name = "RecipeSearchIndexConfigurationError";
    this.variable = variable;
  }
}

export class RecipeSearchIndexOperationError extends Error {
  readonly category: SearchSyncErrorCategory;

  constructor(
    category: SearchSyncErrorCategory,
    options?: { readonly cause?: unknown }
  ) {
    super("The recipe Search index operation failed.", options);
    this.name = "RecipeSearchIndexOperationError";
    this.category = category;
  }
}

export class RecipeSearchQueryValidationError extends Error {
  readonly field: "continuation";

  constructor(field: "continuation") {
    super("The recipe Search continuation token is invalid.");
    this.name = "RecipeSearchQueryValidationError";
    this.field = field;
  }
}

export interface RecipeSearchFacetValue {
  readonly value: string;
  readonly count: number;
}

export interface RecipeSearchCandidate {
  readonly id: string;
  readonly tenantId: string;
  readonly updatedAt: string;
  readonly score: number;
}

export interface RecipeSearchIndexQuery {
  readonly tenantId: string;
  readonly readerObjectId?: string;
  readonly query?: string;
  readonly category?: string;
  readonly tag?: string;
  readonly letter?: string;
  readonly page?: number;
  readonly pageSize: number;
  readonly continuation?: string;
  readonly sort: RecipeListSort;
  readonly includeFacets: boolean;
}

export interface RecipeSearchPage {
  readonly candidates: readonly RecipeSearchCandidate[];
  readonly facets: {
    readonly categories: readonly RecipeSearchFacetValue[];
    readonly tags: readonly RecipeSearchFacetValue[];
  };
  readonly pageSize: number;
  readonly totalCount: number;
  readonly hasMore: boolean;
  readonly nextContinuationToken?: string;
}

export interface RecipeSearchIndexWriteRepository {
  mergeOrUpload(recipe: PublishedRecipeServer): Promise<void>;

  delete(id: string): Promise<void>;
}

export interface RecipeSearchIndexRepository
  extends RecipeSearchIndexWriteRepository {
  searchPublished(
    query: RecipeSearchIndexQuery
  ): Promise<RecipeSearchPage>;
}

type RecipeSearchDocumentsClient = Pick<
  SearchClient<PublishedRecipeSearchProjection>,
  "deleteDocuments" | "mergeOrUploadDocuments" | "search"
>;

interface ValidatedRecipeSearchConfiguration {
  readonly endpoint: string;
  readonly indexName: typeof recipeSearchIndexName;
  readonly managedIdentityClientId?: string;
}

const recipeSearchCandidateFields = [
  "id",
  "tenantId",
  "updatedAt"
] as const;

const recipeSearchFacetExpressions = [
  "categories,count:100",
  "tags,count:100"
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireConfigurationValue(
  environment: Readonly<Record<string, string | undefined>>,
  name: string
): string {
  const value = environment[name]?.trim();
  if (value === undefined || value.length === 0 || value.length > 512) {
    throw new RecipeSearchIndexConfigurationError(name);
  }
  return value;
}

function requireEndpoint(
  environment: Readonly<Record<string, string | undefined>>
): string {
  const name = recipeSearchEnvironmentVariableNames.endpoint;
  let endpoint: URL;
  try {
    endpoint = new URL(requireConfigurationValue(environment, name));
  } catch {
    throw new RecipeSearchIndexConfigurationError(name);
  }
  if (
    endpoint.protocol !== "https:" ||
    endpoint.username !== "" ||
    endpoint.password !== "" ||
    endpoint.search !== "" ||
    endpoint.hash !== ""
  ) {
    throw new RecipeSearchIndexConfigurationError(name);
  }
  return endpoint.toString();
}

function validateRecipeSearchConfiguration(
  environment: Readonly<Record<string, string | undefined>>,
  runtimeConfig: RuntimeConfig
): ValidatedRecipeSearchConfiguration {
  const indexName = requireConfigurationValue(
    environment,
    recipeSearchEnvironmentVariableNames.indexName
  );
  if (indexName !== recipeSearchIndexName) {
    throw new RecipeSearchIndexConfigurationError(
      recipeSearchEnvironmentVariableNames.indexName
    );
  }
  const useManagedIdentity =
    runtimeConfig.nodeEnvironment === "production" ||
    runtimeConfig.runtimeHost === "azure";
  const clientId = useManagedIdentity
    ? requireConfigurationValue(
        environment,
        recipeSearchEnvironmentVariableNames.managedIdentityClientId
      )
    : undefined;
  const parsedClientId =
    clientId === undefined
      ? undefined
      : entraObjectIdSchema.safeParse(clientId);
  if (parsedClientId?.success === false) {
    throw new RecipeSearchIndexConfigurationError(
      recipeSearchEnvironmentVariableNames.managedIdentityClientId
    );
  }

  return {
    endpoint: requireEndpoint(environment),
    indexName: recipeSearchIndexName,
    ...(parsedClientId?.success === true
      ? { managedIdentityClientId: parsedClientId.data }
      : {})
  };
}

function statusCodeFromError(value: unknown): number | null {
  if (!isRecord(value)) {
    return null;
  }
  if (
    Array.isArray(value.results) &&
    isRecord(value.results[0])
  ) {
    const nested = value.results[0].statusCode;
    if (typeof nested === "number" && Number.isInteger(nested)) {
      return nested;
    }
  }
  const direct = value.statusCode ?? value.status;
  if (
    typeof direct === "number" &&
    Number.isInteger(direct)
  ) {
    return direct;
  }
  if (isRecord(value.response)) {
    const responseStatus = value.response.status;
    if (
      typeof responseStatus === "number" &&
      Number.isInteger(responseStatus)
    ) {
      return responseStatus;
    }
  }
  return null;
}

export function categorizeRecipeSearchError(
  error: unknown
): SearchSyncErrorCategory {
  if (
    error instanceof RecipeSearchIndexOperationError
  ) {
    return error.category;
  }
  const statusCode = statusCodeFromError(error);
  if (statusCode === 401 || statusCode === 403) {
    return "AUTHORIZATION";
  }
  if (statusCode === 429) {
    return "THROTTLED";
  }
  if (
    statusCode === 400 ||
    statusCode === 413
  ) {
    return "INVALID_DOCUMENT";
  }
  if (
    statusCode === 408 ||
    statusCode === 409 ||
    statusCode === 422 ||
    statusCode === 404 ||
    (statusCode !== null && statusCode >= 500)
  ) {
    return "UNAVAILABLE";
  }
  if (statusCode === null) {
    return "UNAVAILABLE";
  }
  return "UNKNOWN";
}

function validateIndexResult(
  result: IndexDocumentsResult,
  expectedKey: string
): void {
  if (
    result.results.length !== 1 ||
    result.results[0]?.key !== expectedKey
  ) {
    throw new RecipeSearchIndexOperationError("UNKNOWN");
  }
  const item = result.results[0];
  if (!item.succeeded) {
    throw new RecipeSearchIndexOperationError(
      categorizeRecipeSearchError(item)
    );
  }
}

function validateSearchQuery(
  query: RecipeSearchIndexQuery
): RecipeSearchIndexQuery {
  const tenantId = tenantIdSchema.safeParse(query.tenantId);
  const readerObjectId =
    query.readerObjectId === undefined
      ? undefined
      : entraObjectIdSchema.safeParse(query.readerObjectId);
  const pageSize = paginationPageSizeSchema.safeParse(query.pageSize);
  const page =
    query.page === undefined
      ? undefined
      : paginationPageSchema.safeParse(query.page);
  const continuation =
    query.continuation === undefined
      ? undefined
      : paginationContinuationTokenSchema.safeParse(
          query.continuation
        );
  const sort = recipeListSortSchema.safeParse(query.sort);
  const letter =
    query.letter === undefined
      ? undefined
      : recipeListLetterSchema.safeParse(query.letter);
  const category =
    query.category === undefined
      ? undefined
      : recipeTaxonomyValueSchema.safeParse(query.category);
  const tag =
    query.tag === undefined
      ? undefined
      : recipeTaxonomyValueSchema.safeParse(query.tag);

  if (
    !tenantId.success ||
    readerObjectId?.success === false ||
    !pageSize.success ||
    !sort.success ||
    page?.success === false ||
    continuation?.success === false ||
    letter?.success === false ||
    category?.success === false ||
    tag?.success === false ||
    (query.query !== undefined &&
      (typeof query.query !== "string" || query.query.length > 200)) ||
    typeof query.includeFacets !== "boolean" ||
    (query.page !== undefined && query.continuation !== undefined)
  ) {
    throw new RecipeSearchQueryValidationError("continuation");
  }

  return {
    tenantId: tenantId.data,
    ...(readerObjectId?.success === true
      ? { readerObjectId: readerObjectId.data }
      : {}),
    pageSize: pageSize.data,
    sort: sort.data,
    includeFacets: query.includeFacets,
    ...(query.query === undefined ? {} : { query: query.query }),
    ...(category?.success === true
      ? { category: category.data }
      : {}),
    ...(tag?.success === true ? { tag: tag.data } : {}),
    ...(letter?.success === true ? { letter: letter.data } : {}),
    ...(page?.success === true ? { page: page.data } : {}),
    ...(continuation?.success === true
      ? { continuation: continuation.data }
      : {})
  };
}

export function buildPublishedRecipeSearchFilter(
  query: RecipeSearchIndexQuery
): string {
  const visibilityFilter =
    query.readerObjectId === undefined
      ? odata`isPublic eq ${true}`
      : `(${odata`isPublic eq ${true} or ownerObjectId eq ${query.readerObjectId}`})`;
  const filters = [
    odata`tenantId eq ${query.tenantId}`,
    odata`status eq ${"published"}`,
    visibilityFilter
  ];
  if (query.category !== undefined) {
    filters.push(
      odata`categories/any(category: category eq ${query.category})`
    );
  }
  if (query.tag !== undefined) {
    filters.push(odata`tags/any(tag: tag eq ${query.tag})`);
  }
  if (query.letter !== undefined) {
    filters.push(odata`firstLetter eq ${query.letter}`);
  }
  return filters.join(" and ");
}

function recipeSearchOrderBy(
  query: RecipeSearchIndexQuery
): string[] | undefined {
  if (query.letter !== undefined || query.sort === "title-asc") {
    return ["normalizedTitle asc", "updatedAt desc"];
  }
  if (query.sort === "title-desc") {
    return ["normalizedTitle desc", "updatedAt desc"];
  }
  if (query.sort === "updated-desc") {
    return ["updatedAt desc", "normalizedTitle asc"];
  }
  return undefined;
}

function invalidContinuation(): never {
  throw new RecipeSearchQueryValidationError("continuation");
}

function expectContinuationValue(
  parameters: Readonly<Record<string, unknown>>,
  name: string,
  expected: unknown
): void {
  const actual = parameters[name];
  if (actual !== undefined && actual !== expected) {
    invalidContinuation();
  }
}

function validateSearchContinuationToken(
  token: string,
  expected: {
    readonly filter: string;
    readonly orderBy: string | undefined;
    readonly pageSize: number;
    readonly select: string;
    readonly searchText: string | undefined;
  }
): void {
  let decoded: unknown;
  try {
    if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(token)) {
      invalidContinuation();
    }
    decoded = JSON.parse(Buffer.from(token, "base64").toString("utf8"));
  } catch {
    invalidContinuation();
  }
  if (
    !isRecord(decoded) ||
    typeof decoded.apiVersion !== "string" ||
    typeof decoded.nextLink !== "string" ||
    !isRecord(decoded.nextPageParameters)
  ) {
    invalidContinuation();
  }

  const parameters = decoded.nextPageParameters;
  expectContinuationValue(parameters, "filter", expected.filter);
  expectContinuationValue(parameters, "orderBy", expected.orderBy);
  expectContinuationValue(parameters, "select", expected.select);
  expectContinuationValue(parameters, "top", expected.pageSize);
  expectContinuationValue(parameters, "includeTotalCount", true);
  const continuationSearchText = parameters.searchText;
  if (
    continuationSearchText !== undefined &&
    continuationSearchText !== expected.searchText
  ) {
    invalidContinuation();
  }
}

function parseSearchCandidate(value: {
  readonly document: object;
  readonly score: number;
}): RecipeSearchCandidate {
  if (!isRecord(value.document)) {
    throw new RecipeSearchIndexOperationError("UNKNOWN");
  }
  const id = recipeIdSchema.safeParse(value.document.id);
  const tenantId = tenantIdSchema.safeParse(value.document.tenantId);
  const updatedAtValue =
    value.document.updatedAt instanceof Date
      ? value.document.updatedAt.toISOString()
      : value.document.updatedAt;
  const updatedAt = isoTimestampSchema.safeParse(
    updatedAtValue
  );
  if (
    !id.success ||
    !tenantId.success ||
    !updatedAt.success ||
    !Number.isFinite(value.score) ||
    value.score < 0
  ) {
    throw new RecipeSearchIndexOperationError("UNKNOWN");
  }

  return {
    id: id.data,
    tenantId: tenantId.data,
    updatedAt: updatedAt.data,
    score: value.score
  };
}

function parseFacetValue(
  facet: FacetResult
): RecipeSearchFacetValue {
  if (!isRecord(facet)) {
    throw new RecipeSearchIndexOperationError("UNKNOWN");
  }
  const parsedValue = recipeTaxonomyValueSchema.safeParse(
    facet.value
  );
  if (
    !parsedValue.success ||
    typeof facet.count !== "number" ||
    !Number.isInteger(facet.count) ||
    facet.count < 0
  ) {
    throw new RecipeSearchIndexOperationError("UNKNOWN");
  }
  return {
    value: parsedValue.data,
    count: facet.count
  };
}

function parseFacetValues(
  facets: Readonly<Record<string, FacetResult[]>> | undefined,
  name: "categories" | "tags"
): readonly RecipeSearchFacetValue[] {
  const values = facets?.[name] ?? [];
  if (values.length > 100) {
    throw new RecipeSearchIndexOperationError("UNKNOWN");
  }
  return values.map(parseFacetValue);
}

function parseTotalCount(
  value: number | undefined,
  candidates: readonly RecipeSearchCandidate[]
): number {
  if (
    value === undefined ||
    !Number.isInteger(value) ||
    value < 0 ||
    value < candidates.length
  ) {
    throw new RecipeSearchIndexOperationError("UNKNOWN");
  }
  return value;
}

function searchResultContinuation(
  value: object
): string | undefined {
  // The SDK spreads the first page token onto the result at runtime.
  if (!isRecord(value)) {
    return undefined;
  }
  const token = value.continuationToken;
  if (token === undefined) {
    return undefined;
  }
  const result = paginationContinuationTokenSchema.safeParse(token);
  if (!result.success) {
    throw new RecipeSearchIndexOperationError("UNKNOWN");
  }
  return result.data;
}

function invalidSearchContinuationError(error: unknown): boolean {
  if (statusCodeFromError(error) === 400) {
    return true;
  }
  return (
    error instanceof Error &&
    /continuation token/u.test(error.message)
  );
}

export class AzureRecipeSearchIndexRepository
  implements RecipeSearchIndexRepository
{
  readonly #client: RecipeSearchDocumentsClient;

  constructor(client: RecipeSearchDocumentsClient) {
    this.#client = client;
  }

  async mergeOrUpload(recipe: PublishedRecipeServer): Promise<void> {
    const projection = toPublishedRecipeSearchProjection(recipe);
    const result = await this.#client.mergeOrUploadDocuments(
      [projection],
      { throwOnAnyFailure: true }
    );
    validateIndexResult(result, projection.id);
  }

  async delete(id: string): Promise<void> {
    const result = await this.#client.deleteDocuments(
      "id",
      [id],
      { throwOnAnyFailure: true }
    );
    validateIndexResult(result, id);
  }

  async searchPublished(
    input: RecipeSearchIndexQuery
  ): Promise<RecipeSearchPage> {
    try {
      const query = validateSearchQuery(input);
      const filter = buildPublishedRecipeSearchFilter(query);
      const orderBy = recipeSearchOrderBy(query);
      const searchText =
        query.query === undefined || query.query.length === 0
          ? undefined
          : query.query;
      const select = recipeSearchCandidateFields.join(",");
      const skip =
        query.page === undefined
          ? undefined
          : (query.page - 1) * query.pageSize;
      if (skip !== undefined && skip > 100_000) {
        throw new RecipeSearchQueryValidationError("continuation");
      }
      if (query.continuation !== undefined) {
        validateSearchContinuationToken(query.continuation, {
          filter,
          orderBy: orderBy?.join(","),
          pageSize: query.pageSize,
          select,
          searchText
        });
      }

      const search = await this.#client.search(searchText, {
        filter,
        includeTotalCount: true,
        ...(query.includeFacets
          ? { facets: [...recipeSearchFacetExpressions] }
          : {}),
        ...(orderBy === undefined ? {} : { orderBy }),
        queryType: "simple",
        searchMode: "any",
        select: recipeSearchCandidateFields,
        ...(skip === undefined ? {} : { skip }),
        top: query.pageSize
      });

      let candidates: RecipeSearchCandidate[] = [];
      let nextContinuationToken: string | undefined;
      let rawFacetValues = search.facets;
      let totalCount = search.count;

      if (query.continuation === undefined) {
        const iterator = search.results[Symbol.asyncIterator]();
        while (candidates.length < query.pageSize) {
          const result = await iterator.next();
          if (result.done) {
            break;
          }
          candidates.push(parseSearchCandidate(result.value));
        }
        nextContinuationToken = searchResultContinuation(search);
      } else {
        const pages = search.results.byPage({
          continuationToken: query.continuation
        });
        const nextPage = await pages.next();
        if (!nextPage.done) {
          candidates = nextPage.value.results.map((result) =>
            parseSearchCandidate(result)
          );
          if (candidates.length > query.pageSize) {
            throw new RecipeSearchIndexOperationError("UNKNOWN");
          }
          nextContinuationToken = nextPage.value.continuationToken;
          rawFacetValues =
            nextPage.value.facets ?? rawFacetValues;
          totalCount = nextPage.value.count ?? totalCount;
        }
      }

      if (nextContinuationToken !== undefined) {
        const token = paginationContinuationTokenSchema.safeParse(
          nextContinuationToken
        );
        if (!token.success) {
          throw new RecipeSearchIndexOperationError("UNKNOWN");
        }
        nextContinuationToken = token.data;
      }

      const parsedTotalCount = parseTotalCount(
        totalCount,
        candidates
      );
      if (
        query.page === undefined &&
        query.continuation === undefined &&
        nextContinuationToken === undefined &&
        candidates.length < parsedTotalCount
      ) {
        throw new RecipeSearchIndexOperationError("UNKNOWN");
      }
      const hasMore =
        query.page === undefined
          ? nextContinuationToken !== undefined
          : (skip ?? 0) + candidates.length < parsedTotalCount;

      return {
        candidates,
        facets: {
          categories: query.includeFacets
            ? parseFacetValues(rawFacetValues, "categories")
            : [],
          tags: query.includeFacets
            ? parseFacetValues(rawFacetValues, "tags")
            : []
        },
        pageSize: query.pageSize,
        totalCount: parsedTotalCount,
        hasMore,
        ...(query.page === undefined &&
        nextContinuationToken !== undefined
          ? { nextContinuationToken }
          : {})
      };
    } catch (error: unknown) {
      if (error instanceof RecipeSearchQueryValidationError) {
        throw error;
      }
      if (error instanceof RecipeSearchIndexOperationError) {
        throw error;
      }
      if (
        input.continuation !== undefined &&
        invalidSearchContinuationError(error)
      ) {
        throw new RecipeSearchQueryValidationError("continuation");
      }
      throw new RecipeSearchIndexOperationError(
        categorizeRecipeSearchError(error),
        { cause: error }
      );
    }
  }
}

export interface CreateAzureRecipeSearchIndexRepositoryOptions {
  readonly runtimeConfig: RuntimeConfig;
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly clientOptions?: SearchClientOptions;
}

export function createAzureRecipeSearchIndexRepository(
  options: CreateAzureRecipeSearchIndexRepositoryOptions
): AzureRecipeSearchIndexRepository {
  const configuration = validateRecipeSearchConfiguration(
    options.environment ?? process.env,
    options.runtimeConfig
  );
  const credential =
    configuration.managedIdentityClientId === undefined
      ? new DefaultAzureCredential()
      : new ManagedIdentityCredential({
          clientId: configuration.managedIdentityClientId
        });
  const client = new SearchClient<PublishedRecipeSearchProjection>(
    configuration.endpoint,
    configuration.indexName,
    credential,
    {
      ...options.clientOptions,
      retryOptions: {
        ...options.clientOptions?.retryOptions,
        maxRetries: 0
      }
    }
  );
  return new AzureRecipeSearchIndexRepository(client);
}
