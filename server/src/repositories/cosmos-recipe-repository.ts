import { createHash, randomUUID } from "node:crypto";
import {
  CosmosClient,
  type Container,
  type FeedResponse,
  type ItemResponse,
  type JSONValue,
  type JSONObject
} from "@azure/cosmos";
import {
  DefaultAzureCredential,
  ManagedIdentityCredential
} from "@azure/identity";
import {
  entraObjectIdSchema,
  idempotencyKeySchema,
  publishedRecipeServerSchema,
  tenantIdSchema,
  type AuthenticatedUser,
  type DeleteRecipeInput,
  type DeletedRecipeServer,
  type DraftRecipeListItem,
  type DraftRecipeServer,
  type DraftRecipeUpdateInput,
  type PublishedRecipeServer,
  type PublishRecipeInput,
  type RecipeUpdateInput,
  type RuntimeConfig,
  type ServerRecipe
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
  parseDraftListItem,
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
  RecipeRepositoryError,
  RecipeRepositoryIdempotencyKeyReusedError,
  RecipeRepositoryNotFoundError,
  RecipeRepositoryServiceUnavailableError,
  RecipeRepositoryValidationError,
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
} from "./recipe-repository.js";

export const cosmosEnvironmentVariableNames = Object.freeze({
  endpoint: "COSMOS_ACCOUNT_ENDPOINT",
  databaseName: "COSMOS_DATABASE_NAME",
  containerName: "COSMOS_CONTAINER_NAME",
  managedIdentityClientId: "AZURE_CLIENT_ID"
} as const);

export class CosmosRecipeRepositoryConfigurationError extends Error {
  readonly variable: string;

  constructor(variable: string) {
    super("Cosmos recipe repository configuration is invalid.");
    this.name = "CosmosRecipeRepositoryConfigurationError";
    this.variable = variable;
  }
}

export interface CreateCosmosRecipeRepositoryOptions {
  readonly runtimeConfig: RuntimeConfig;
  readonly environment?: Readonly<
    Record<string, string | undefined>
  >;
  readonly repositoryDependencies?: RecipeRepositoryDependencies;
}

interface ValidatedCosmosConfiguration {
  readonly containerName: string;
  readonly databaseName: string;
  readonly endpoint: string;
  readonly managedIdentityClientId?: string;
}

type CosmosQueryResult = Record<string, unknown>;
type CosmosStoredRecipe = ServerRecipe;

interface PublishIdempotencyRecord {
  readonly kind: "recipe-publish-idempotency";
  readonly version: 1;
  readonly id: string;
  readonly tenantId: string;
  readonly ownerObjectId: string;
  readonly draftId: string;
  readonly idempotencyKey: string;
  readonly requestFingerprint: string;
  readonly recipe: PublishedRecipeServer;
  readonly responseEtag?: string;
  readonly createdAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJsonValue(value: unknown): value is JSONValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.every(isJsonValue);
  }
  return (
    isRecord(value) && Object.values(value).every(isJsonValue)
  );
}

function isJsonObject(value: unknown): value is JSONObject {
  return isRecord(value) && Object.values(value).every(isJsonValue);
}

function toCosmosJsonObject(value: object): JSONObject {
  const parsed: unknown = JSON.parse(JSON.stringify(value));
  if (!isJsonObject(parsed)) {
    throw new RecipeRepositoryDataIntegrityError();
  }
  return parsed;
}

function requireConfigurationValue(
  environment: Readonly<Record<string, string | undefined>>,
  name: string
): string {
  const value = environment[name]?.trim();

  if (value === undefined || value.length === 0 || value.length > 512) {
    throw new CosmosRecipeRepositoryConfigurationError(name);
  }

  return value;
}

function requireEndpoint(value: string): string {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new CosmosRecipeRepositoryConfigurationError(
      cosmosEnvironmentVariableNames.endpoint
    );
  }

  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new CosmosRecipeRepositoryConfigurationError(
      cosmosEnvironmentVariableNames.endpoint
    );
  }

  return url.toString();
}

function parseManagedIdentityClientId(value: string): string {
  const result = entraObjectIdSchema.safeParse(value);
  if (!result.success) {
    throw new CosmosRecipeRepositoryConfigurationError(
      cosmosEnvironmentVariableNames.managedIdentityClientId
    );
  }

  return result.data;
}

function validateCosmosConfiguration(
  environment: Readonly<Record<string, string | undefined>>,
  runtimeConfig: RuntimeConfig
): ValidatedCosmosConfiguration {
  const endpoint = requireEndpoint(
    requireConfigurationValue(
      environment,
      cosmosEnvironmentVariableNames.endpoint
    )
  );
  const databaseName = requireConfigurationValue(
    environment,
    cosmosEnvironmentVariableNames.databaseName
  );
  const containerName = requireConfigurationValue(
    environment,
    cosmosEnvironmentVariableNames.containerName
  );
  const useManagedIdentity =
    runtimeConfig.nodeEnvironment === "production" ||
    runtimeConfig.runtimeHost === "azure";
  const managedIdentityClientId = useManagedIdentity
    ? parseManagedIdentityClientId(
        requireConfigurationValue(
          environment,
          cosmosEnvironmentVariableNames.managedIdentityClientId
        )
      )
    : undefined;

  return {
    endpoint,
    databaseName,
    containerName,
    ...(managedIdentityClientId === undefined
      ? {}
      : { managedIdentityClientId })
  };
}

function stripCosmosSystemProperties(
  resource: Record<string, unknown>
): Record<string, unknown> {
  const stripped = { ...resource };
  delete stripped._attachments;
  delete stripped._etag;
  delete stripped._rid;
  delete stripped._self;
  delete stripped._ts;
  return stripped;
}

function parseCosmosResource(
  resource: unknown
): ServerRecipe {
  if (!isRecord(resource)) {
    throw new RecipeRepositoryDataIntegrityError();
  }

  return parseServerRecipe(stripCosmosSystemProperties(resource));
}

function parseResponseEtag(etag: string): string {
  return parseEtag(etag);
}

function errorNumber(error: Record<string, unknown>, key: string): number | null {
  const value = error[key];
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && /^-?[0-9]+$/.test(value)) {
    const parsed = Number.parseInt(value, 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function translateCosmosError(error: unknown): RecipeRepositoryError {
  const statusCode =
    (isRecord(error) ? errorNumber(error, "statusCode") : null) ??
    (isRecord(error) ? errorNumber(error, "code") : null);
  const retryAfterMs =
    isRecord(error) ? errorNumber(error, "retryAfterInMs") : null;

  if (statusCode === 404) {
    return new RecipeRepositoryNotFoundError();
  }
  if (statusCode === 409 || statusCode === 412) {
    return new RecipeRepositoryConflictError();
  }
  if (statusCode === 400) {
    return new RecipeRepositoryValidationError();
  }
  if (statusCode === 429 || retryAfterMs !== null) {
    return new RecipeRepositoryServiceUnavailableError(
      retryAfterMs === null
        ? undefined
        : Math.max(1, Math.ceil(retryAfterMs / 1_000))
    );
  }

  return new RecipeRepositoryServiceUnavailableError();
}

function parseDraftProjection(
  row: CosmosQueryResult,
  user: AuthenticatedUser
): DraftRecipeListItem {
  if (
    row.tenantId !== user.tenantId ||
    row.ownerObjectId !== user.objectId
  ) {
    throw new RecipeRepositoryDataIntegrityError();
  }

  const image =
    row.image === undefined
      ? undefined
      : isRecord(row.image)
        ? row.image
        : null;

  if (image === null) {
    throw new RecipeRepositoryDataIntegrityError();
  }

  return parseDraftListItem({
    id: row.id,
    title: row.title,
    ownerDisplayName: row.ownerDisplayName,
    isOwner: true,
    ...(image === undefined
      ? {}
      : {
          image: {
            id: image.id,
            contentType: image.contentType,
            byteLength: image.byteLength,
            width: image.width,
            height: image.height,
            uploadedAt: image.uploadedAt
          }
        }),
    version: row.version,
    updatedAt: row.updatedAt,
    expiresAt: row.expiresAt,
    draftRetentionDays: row.draftRetentionDays
  });
}

function pageFromDraftRows(
  response: FeedResponse<CosmosQueryResult>,
  pageSize: number,
  user: AuthenticatedUser
): RecipeRepositoryPage<DraftRecipeListItem> {
  const items = response.resources.map((row) =>
    parseDraftProjection(row, user)
  );
  if (items.length > pageSize) {
    throw new RecipeRepositoryDataIntegrityError();
  }

  const nextContinuationToken = response.hasMoreResults
    ? response.continuationToken
    : undefined;
  if (response.hasMoreResults) {
    if (
      nextContinuationToken === undefined ||
      nextContinuationToken.length === 0
    ) {
      throw new RecipeRepositoryDataIntegrityError();
    }
  }

  return {
    items,
    pageSize,
    hasMore: response.hasMoreResults,
    ...(nextContinuationToken === undefined
      ? {}
      : { nextContinuationToken })
  };
}

function publishIdempotencyRecordId(
  user: AuthenticatedUser,
  idempotencyKey: string
): string {
  const digest = createHash("sha256")
    .update(user.tenantId, "utf8")
    .update("\0", "utf8")
    .update(user.objectId, "utf8")
    .update("\0", "utf8")
    .update(idempotencyKey, "utf8")
    .digest("hex");
  return `recipe-publish-idempotency-${digest}`;
}

function parseIdempotencyKey(value: string): string {
  const result = idempotencyKeySchema.safeParse(value);
  if (!result.success) {
    throw new RecipeRepositoryValidationError();
  }
  return result.data;
}

function parsePublishIdempotencyRecord(
  value: unknown,
  user: AuthenticatedUser,
  idempotencyKey: string
): PublishIdempotencyRecord {
  if (
    !isRecord(value) ||
    value.kind !== "recipe-publish-idempotency" ||
    value.version !== 1 ||
    value.tenantId !== user.tenantId ||
    value.ownerObjectId !== user.objectId ||
    value.idempotencyKey !== idempotencyKey ||
    typeof value.id !== "string" ||
    value.id !== publishIdempotencyRecordId(user, idempotencyKey) ||
    typeof value.draftId !== "string" ||
    typeof value.requestFingerprint !== "string" ||
    typeof value.createdAt !== "string"
  ) {
    throw new RecipeRepositoryDataIntegrityError();
  }
  const recipe = publishedRecipeServerSchema.safeParse(value.recipe);
  if (
    !recipe.success ||
    recipe.data.id !== value.draftId ||
    recipe.data.tenantId !== user.tenantId ||
    recipe.data.ownerObjectId !== user.objectId
  ) {
    throw new RecipeRepositoryDataIntegrityError();
  }
  if (
    value.responseEtag !== undefined &&
    typeof value.responseEtag !== "string"
  ) {
    throw new RecipeRepositoryDataIntegrityError();
  }

  return {
    kind: "recipe-publish-idempotency",
    version: 1,
    id: value.id,
    tenantId: user.tenantId,
    ownerObjectId: user.objectId,
    draftId: value.draftId,
    idempotencyKey,
    requestFingerprint: value.requestFingerprint,
    recipe: recipe.data,
    ...(value.responseEtag === undefined
      ? {}
      : { responseEtag: value.responseEtag }),
    createdAt: value.createdAt
  };
}

export class CosmosRecipeRepository implements RecipeRepository {
  readonly #container: Container;
  readonly #now: () => Date;
  readonly #newId: () => string;

  constructor(
    container: Container,
    dependencies: RecipeRepositoryDependencies = {}
  ) {
    this.#container = container;
    this.#now = dependencies.now ?? (() => new Date());
    this.#newId = dependencies.newId ?? randomUUID;
  }

  async createDraft(
    user: AuthenticatedUser,
    input: CreateDraftInput
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>> {
    const actor = parseAuthenticatedUser(user);
    const now = readRepositoryClock(this.#now);
    const document = buildDraftCreation(
      actor,
      input,
      this.#newId(),
      now
    );
    const response = await this.#cosmosCall(() =>
      this.#container.items.create<CosmosStoredRecipe>(document)
    );
    const snapshot = this.#parseItemResponse(response);
    const draft = parseActiveDraft(actor, snapshot.recipe, now);

    return { recipe: draft, etag: snapshot.etag };
  }

  async getDraft(
    user: AuthenticatedUser,
    id: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>> {
    const actor = parseAuthenticatedUser(user);
    const recipeId = parseRecipeId(id);
    const snapshot = await this.#read(actor, recipeId);
    const draft = parseActiveDraft(
      actor,
      snapshot.recipe,
      readRepositoryClock(this.#now)
    );

    return { recipe: draft, etag: snapshot.etag };
  }

  async getOwnedDraft(
    user: AuthenticatedUser,
    id: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>> {
    const actor = parseAuthenticatedUser(user);
    const recipeId = parseRecipeId(id);
    const snapshot = await this.#read(actor, recipeId);
    const draft = parseOwnedDraft(actor, snapshot.recipe);
    return { recipe: draft, etag: snapshot.etag };
  }

  async listDrafts(
    user: AuthenticatedUser,
    options?: RecipeRepositoryPageOptions
  ): Promise<RecipeRepositoryPage<DraftRecipeListItem>> {
    const actor = parseAuthenticatedUser(user);
    const page = parsePageOptions(options);
    const now = timestamp(this.#now());
    const iterator = this.#container.items.query<CosmosQueryResult>(
      {
        query: `
          SELECT c.id, c.tenantId, c.ownerObjectId, c.ownerDisplayName,
                 c.title, c.image, c.version, c.updatedAt, c.expiresAt,
                 c.draftRetentionDays
          FROM c
          WHERE c.status = @status
            AND c.ownerObjectId = @ownerObjectId
            AND c.expiresAt > @asOf
          ORDER BY c.updatedAt DESC
        `,
        parameters: [
          { name: "@status", value: "draft" },
          { name: "@ownerObjectId", value: actor.objectId },
          { name: "@asOf", value: now }
        ]
      },
      {
        partitionKey: actor.tenantId,
        maxItemCount: page.pageSize,
        ...(page.continuationToken === undefined
          ? {}
          : { continuationToken: page.continuationToken }),
        enableScanInQuery: false,
        bufferItems: false,
        continuationTokenLimitInKB: 1
      }
    );
    const response = await this.#cosmosCall(() => iterator.fetchNext());

    return pageFromDraftRows(response, page.pageSize, actor);
  }

  async getPublished(
    reader: RecipeReadPrincipal,
    id: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>> {
    const principal = parseRecipeReadPrincipal(reader);
    const recipeId = parseRecipeId(id);
    const snapshot = await this.#read(principal, recipeId);
    const published = parsePublishedForReader(principal, snapshot.recipe);

    return { recipe: published, etag: snapshot.etag };
  }

  async updateDraft(
    user: AuthenticatedUser,
    id: string,
    input: DraftRecipeUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>> {
    const actor = parseAuthenticatedUser(user);
    const recipeId = parseRecipeId(id);
    const parsedInput = parseDraftUpdateInput(input);
    const snapshot = await this.#read(actor, recipeId);
    const now = readRepositoryClock(this.#now);
    const draft = parseOwnedDraft(actor, snapshot.recipe, now);
    const replacement = buildDraftUpdate(
      actor,
      { recipe: draft, etag: snapshot.etag },
      parsedInput,
      etag,
      now
    );

    const replaced = await this.#replace(
      replacement,
      actor.tenantId,
      etag
    );
    const replacedDraft = parseOwnedDraft(actor, replaced.recipe, now);
    return { recipe: replacedDraft, etag: replaced.etag };
  }

  async updateDraftImage(
    user: AuthenticatedUser,
    id: string,
    input: DraftRecipeImageUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DraftRecipeServer>> {
    const actor = parseAuthenticatedUser(user);
    const parsedInput = parseDraftRecipeImageUpdateInput(input);
    const recipeId = parseRecipeId(id);
    const snapshot = await this.#read(actor, recipeId);
    const now = readRepositoryClock(this.#now);
    const draft = parseOwnedDraft(actor, snapshot.recipe, now);
    const replacement = buildDraftImageUpdate(
      actor,
      { recipe: draft, etag: snapshot.etag },
      parsedInput,
      etag,
      now
    );
    const replaced = await this.#replace(
      replacement,
      actor.tenantId,
      etag
    );
    const replacedDraft = parseOwnedDraft(actor, replaced.recipe, now);
    return { recipe: replacedDraft, etag: replaced.etag };
  }

  async publishDraft(
    user: AuthenticatedUser,
    id: string,
    input: PublishRecipeInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>> {
    const actor = parseAuthenticatedUser(user);
    const recipeId = parseRecipeId(id);
    const parsedInput = parsePublishInput(input);
    const snapshot = await this.#read(actor, recipeId);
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
      etag,
      now
    );

    const replaced = await this.#replace(
      replacement,
      actor.tenantId,
      etag
    );
    const replacedPublished = parsePublishedForReader(
      actor,
      replaced.recipe
    );
    return { recipe: replacedPublished, etag: replaced.etag };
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
    const parsedKey = parseIdempotencyKey(idempotencyKey);
    const requestFingerprint =
      createPublishRequestFingerprint(parsedInput);
    const existing = await this.#readPublishIdempotencyRecord(
      actor,
      parsedKey
    );
    if (existing !== null) {
      return this.#replayPublish(
        actor,
        existing,
        recipeId,
        requestFingerprint
      );
    }

    const snapshot = await this.#read(actor, recipeId);
    const now = readRepositoryClock(this.#now);
    const expectedEtag =
      etag === undefined ? snapshot.etag : parseEtag(etag);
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
    const record: PublishIdempotencyRecord = {
      kind: "recipe-publish-idempotency",
      version: 1,
      id: publishIdempotencyRecordId(actor, parsedKey),
      tenantId: actor.tenantId,
      ownerObjectId: actor.objectId,
      draftId: recipeId,
      idempotencyKey: parsedKey,
      requestFingerprint,
      recipe: replacement,
      createdAt: now.toISOString()
    };

    let response;
    try {
      response = await this.#container.items.batch(
        [
          {
            operationType: "Replace",
            id: replacement.id,
            resourceBody: toCosmosJsonObject(replacement),
            ifMatch: expectedEtag
          },
          {
            operationType: "Create",
            resourceBody: toCosmosJsonObject(record)
          }
        ],
        actor.tenantId
      );
    } catch (error: unknown) {
      const translated = translateCosmosError(error);
      if (translated.code === "CONFLICT") {
        const concurrent = await this.#readPublishIdempotencyRecord(
          actor,
          parsedKey
        );
        if (concurrent !== null) {
          return this.#replayPublish(
            actor,
            concurrent,
            recipeId,
            requestFingerprint
          );
        }
      }
      throw translated;
    }

    const results = response.result;
    if (results === undefined || results.length !== 2) {
      throw new RecipeRepositoryDataIntegrityError();
    }
    const replaceResult = results[0];
    const createResult = results[1];
    if (
      replaceResult === undefined ||
      createResult === undefined
    ) {
      throw new RecipeRepositoryDataIntegrityError();
    }
    if (
      replaceResult.statusCode < 200 ||
      replaceResult.statusCode >= 300 ||
      createResult.statusCode < 200 ||
      createResult.statusCode >= 300
    ) {
      const translated = translateCosmosError({
        statusCode:
          replaceResult.statusCode >= 300
            ? replaceResult.statusCode
            : createResult.statusCode
      });
      if (translated.code === "CONFLICT") {
        const concurrent = await this.#readPublishIdempotencyRecord(
          actor,
          parsedKey
        );
        if (concurrent !== null) {
          return this.#replayPublish(
            actor,
            concurrent,
            recipeId,
            requestFingerprint
          );
        }
      }
      throw translated;
    }
    if (replaceResult.eTag === undefined) {
      throw new RecipeRepositoryDataIntegrityError();
    }
    const responseEtag = parseResponseEtag(replaceResult.eTag);

    try {
      await this.#container
        .item(record.id, actor.tenantId)
        .patch<Record<string, unknown>>([
          {
            op: "set",
            path: "/responseEtag",
            value: responseEtag
          }
        ]);
    } catch {
      // The committed batch is authoritative; replay can recover from its version.
    }

    return {
      recipe: replacement,
      etag: responseEtag,
      idempotentReplay: false
    };
  }

  async updatePublished(
    user: AuthenticatedUser,
    id: string,
    input: RecipeUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>> {
    const actor = parseAuthenticatedUser(user);
    const recipeId = parseRecipeId(id);
    const parsedInput = parsePublishedUpdateInput(input);
    const snapshot = await this.#read(actor, recipeId);
    const published = parseOwnedPublished(actor, snapshot.recipe);
    const replacement = buildPublishedUpdate(
      actor,
      { recipe: published, etag: snapshot.etag },
      parsedInput,
      etag,
      readRepositoryClock(this.#now)
    );

    const replaced = await this.#replace(
      replacement,
      actor.tenantId,
      etag
    );
    const replacedPublished = parseOwnedPublished(actor, replaced.recipe);
    return { recipe: replacedPublished, etag: replaced.etag };
  }

  async updatePublishedImage(
    user: AuthenticatedUser,
    id: string,
    input: RecipeImageUpdateInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<PublishedRecipeServer>> {
    const actor = parseAuthenticatedUser(user);
    const parsedInput = parseRecipeImageUpdateInput(input);
    const recipeId = parseRecipeId(id);
    const snapshot = await this.#read(actor, recipeId);
    const published = parseOwnedPublished(actor, snapshot.recipe);
    const replacement = buildPublishedImageUpdate(
      actor,
      { recipe: published, etag: snapshot.etag },
      parsedInput,
      etag,
      readRepositoryClock(this.#now)
    );
    const replaced = await this.#replace(
      replacement,
      actor.tenantId,
      etag
    );
    const replacedPublished = parseOwnedPublished(
      actor,
      replaced.recipe
    );
    return { recipe: replacedPublished, etag: replaced.etag };
  }

  async tombstoneRecipe(
    user: AuthenticatedUser,
    id: string,
    input: DeleteRecipeInput,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DeletedRecipeServer>> {
    const actor = parseAuthenticatedUser(user);
    const recipeId = parseRecipeId(id);
    const parsedInput = parseDeleteInput(input);
    const snapshot = await this.#read(actor, recipeId);
    const recipe = parseOwnedMutableRecipe(actor, snapshot.recipe);
    const replacement = buildRecipeTombstone(
      actor,
      { recipe, etag: snapshot.etag },
      parsedInput,
      etag,
      readRepositoryClock(this.#now)
    );

    const replaced = await this.#replace(
      replacement,
      actor.tenantId,
      etag
    );
    if (replaced.recipe.status !== "deleted") {
      throw new RecipeRepositoryDataIntegrityError();
    }

    return { recipe: replaced.recipe, etag: replaced.etag };
  }

  async getOwnedRecipeSearchStatus(
    user: AuthenticatedUser,
    id: string
  ): Promise<RecipeRepositorySnapshot<SearchSyncRecipe>> {
    const actor = parseAuthenticatedUser(user);
    const snapshot = await this.#read(actor, parseRecipeId(id));
    if (
      snapshot.recipe.status === "draft" ||
      snapshot.recipe.ownerObjectId !== actor.objectId
    ) {
      throw new RecipeRepositoryNotFoundError();
    }
    return {
      recipe: snapshot.recipe,
      etag: snapshot.etag
    };
  }

  async getSearchSyncSnapshot(
    tenantId: string,
    id: string
  ): Promise<RecipeRepositorySnapshot<SearchSyncRecipe>> {
    const parsedTenantId = tenantIdSchema.safeParse(tenantId);
    if (!parsedTenantId.success) {
      throw new RecipeRepositoryValidationError();
    }
    const snapshot = await this.#read(
      { tenantId: parsedTenantId.data },
      parseRecipeId(id)
    );
    if (snapshot.recipe.status === "draft") {
      throw new RecipeRepositoryNotFoundError();
    }
    return {
      recipe: snapshot.recipe,
      etag: snapshot.etag
    };
  }

  async listPendingSearchSync(
    tenantId: string,
    options: PendingSearchSyncPageOptions
  ): Promise<
    RecipeRepositoryPage<RecipeRepositorySnapshot<SearchSyncRecipe>>
  > {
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
    const iterator = this.#container.items.query<CosmosQueryResult>(
      {
        query: `
          SELECT *
          FROM c
          WHERE c.searchSync.status = @syncStatus
            AND c.searchSync.nextAttemptAt <= @asOf
            AND (c.status = @publishedStatus OR c.status = @deletedStatus)
          ORDER BY c.searchSync.nextAttemptAt ASC
        `,
        parameters: [
          { name: "@syncStatus", value: "pending" },
          { name: "@asOf", value: timestamp(options.asOf) },
          { name: "@publishedStatus", value: "published" },
          { name: "@deletedStatus", value: "deleted" }
        ]
      },
      {
        partitionKey: parsedTenantId.data,
        maxItemCount: page.pageSize,
        ...(page.continuationToken === undefined
          ? {}
          : { continuationToken: page.continuationToken }),
        enableScanInQuery: false,
        bufferItems: false,
        continuationTokenLimitInKB: 1
      }
    );
    const response = await this.#cosmosCall(() => iterator.fetchNext());
    const asOf = options.asOf.getTime();
    const items = response.resources.map((resource) => {
      const recipe = parseCosmosResource(resource);
      const rawEtag = resource._etag;
      if (
        recipe.status === "draft" ||
        recipe.tenantId !== parsedTenantId.data ||
        recipe.searchSync.status !== "pending" ||
        recipe.searchSync.nextAttemptAt === null ||
        Date.parse(recipe.searchSync.nextAttemptAt) > asOf ||
        typeof rawEtag !== "string"
      ) {
        throw new RecipeRepositoryDataIntegrityError();
      }
      return {
        recipe,
        etag: parseResponseEtag(rawEtag)
      };
    });
    if (items.length > page.pageSize) {
      throw new RecipeRepositoryDataIntegrityError();
    }
    const nextContinuationToken = response.hasMoreResults
      ? response.continuationToken
      : undefined;
    if (
      response.hasMoreResults &&
      (nextContinuationToken === undefined ||
        nextContinuationToken.length === 0)
    ) {
      throw new RecipeRepositoryDataIntegrityError();
    }
    return {
      items,
      pageSize: page.pageSize,
      hasMore: response.hasMoreResults,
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
    const parsedOwner = parseRecipeCleanupOwner(owner);
    const snapshot = await this.#read(
      { tenantId: parsedOwner.tenantId },
      parseRecipeId(id)
    );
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
    const replaced = await this.#replace(
      replacement,
      parsedOwner.tenantId,
      etag
    );
    if (replaced.recipe.status === "draft") {
      throw new RecipeRepositoryDataIntegrityError();
    }
    return { recipe: replaced.recipe, etag: replaced.etag };
  }

  async markSearchSyncFailed(
    owner: RecipeCleanupOwner,
    id: string,
    targetVersion: number,
    etag: string,
    input: SearchSyncFailureInput
  ): Promise<RecipeRepositorySnapshot<SearchSyncRecipe>> {
    const parsedOwner = parseRecipeCleanupOwner(owner);
    const snapshot = await this.#read(
      { tenantId: parsedOwner.tenantId },
      parseRecipeId(id)
    );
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
    const replaced = await this.#replace(
      replacement,
      parsedOwner.tenantId,
      etag
    );
    if (replaced.recipe.status === "draft") {
      throw new RecipeRepositoryDataIntegrityError();
    }
    return { recipe: replaced.recipe, etag: replaced.etag };
  }

  async listExpiredDrafts(
    user: AuthenticatedUser,
    options?: RecipeRepositoryPageOptions
  ): Promise<
    RecipeRepositoryPage<RecipeRepositorySnapshot<DraftRecipeServer>>
  > {
    const actor = parseAuthenticatedUser(user);
    const page = parsePageOptions(options);
    const now = readRepositoryClock(this.#now);
    const iterator = this.#container.items.query<CosmosQueryResult>(
      {
        query: `
          SELECT *
          FROM c
          WHERE c.status = @status
            AND c.ownerObjectId = @ownerObjectId
            AND c.expiresAt <= @asOf
          ORDER BY c.expiresAt ASC
        `,
        parameters: [
          { name: "@status", value: "draft" },
          { name: "@ownerObjectId", value: actor.objectId },
          { name: "@asOf", value: timestamp(now) }
        ]
      },
      {
        partitionKey: actor.tenantId,
        maxItemCount: page.pageSize,
        ...(page.continuationToken === undefined
          ? {}
          : { continuationToken: page.continuationToken }),
        enableScanInQuery: false,
        bufferItems: false,
        continuationTokenLimitInKB: 1
      }
    );
    const response = await this.#cosmosCall(() => iterator.fetchNext());
    const items = response.resources.map((resource) => {
      const recipe = parseCosmosResource(resource);
      const draft = parseOwnedDraft(actor, recipe);
      const rawEtag = resource._etag;
      if (typeof rawEtag !== "string") {
        throw new RecipeRepositoryDataIntegrityError();
      }

      return { recipe: draft, etag: parseResponseEtag(rawEtag) };
    });
    if (items.length > page.pageSize) {
      throw new RecipeRepositoryDataIntegrityError();
    }
    const nextContinuationToken = response.hasMoreResults
      ? response.continuationToken
      : undefined;
    if (response.hasMoreResults) {
      if (
        nextContinuationToken === undefined ||
        nextContinuationToken.length === 0
      ) {
        throw new RecipeRepositoryDataIntegrityError();
      }
    }

    return {
      items,
      pageSize: page.pageSize,
      hasMore: response.hasMoreResults,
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
    const parsedTenantId = tenantIdSchema.safeParse(tenantId);
    if (!parsedTenantId.success) {
      throw new RecipeRepositoryValidationError();
    }
    const page = parsePageOptions(options);
    const iterator = this.#container.items.query<CosmosQueryResult>(
      {
        query: `
          SELECT *
          FROM c
          WHERE c.status = @status
            AND c.expiresAt <= @asOf
          ORDER BY c.expiresAt ASC
        `,
        parameters: [
          { name: "@status", value: "draft" },
          {
            name: "@asOf",
            value: timestamp(readRepositoryClock(this.#now))
          }
        ]
      },
      {
        partitionKey: parsedTenantId.data,
        maxItemCount: page.pageSize,
        ...(page.continuationToken === undefined
          ? {}
          : { continuationToken: page.continuationToken }),
        enableScanInQuery: false,
        bufferItems: false,
        continuationTokenLimitInKB: 1
      }
    );
    const response = await this.#cosmosCall(() => iterator.fetchNext());
    const items = response.resources.map((resource) => {
      const recipe = parseCosmosResource(resource);
      if (
        recipe.status !== "draft" ||
        recipe.tenantId !== parsedTenantId.data
      ) {
        throw new RecipeRepositoryDataIntegrityError();
      }
      const rawEtag = resource._etag;
      if (typeof rawEtag !== "string") {
        throw new RecipeRepositoryDataIntegrityError();
      }
      return {
        recipe,
        etag: parseResponseEtag(rawEtag)
      };
    });
    if (items.length > page.pageSize) {
      throw new RecipeRepositoryDataIntegrityError();
    }
    const nextContinuationToken = response.hasMoreResults
      ? response.continuationToken
      : undefined;
    if (
      response.hasMoreResults &&
      (nextContinuationToken === undefined ||
        nextContinuationToken.length === 0)
    ) {
      throw new RecipeRepositoryDataIntegrityError();
    }
    return {
      items,
      pageSize: page.pageSize,
      hasMore: response.hasMoreResults,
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
    const parsedTenantId = tenantIdSchema.safeParse(tenantId);
    if (!parsedTenantId.success) {
      throw new RecipeRepositoryValidationError();
    }
    const snapshot = await this.#read(
      { tenantId: parsedTenantId.data },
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
    const replaced = await this.#replace(
      replacement,
      parsedTenantId.data,
      etag
    );
    if (replaced.recipe.status !== "deleted") {
      throw new RecipeRepositoryDataIntegrityError();
    }
    return { recipe: replaced.recipe, etag: replaced.etag };
  }

  async updateDeletedImageCleanup(
    owner: RecipeCleanupOwner,
    id: string,
    status: DeletedImageCleanupStatus,
    etag: string
  ): Promise<RecipeRepositorySnapshot<DeletedRecipeServer>> {
    const parsedOwner = parseRecipeCleanupOwner(owner);
    const snapshot = await this.#read(
      { tenantId: parsedOwner.tenantId },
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
    const replaced = await this.#replace(
      replacement,
      parsedOwner.tenantId,
      etag
    );
    if (replaced.recipe.status !== "deleted") {
      throw new RecipeRepositoryDataIntegrityError();
    }
    return { recipe: replaced.recipe, etag: replaced.etag };
  }

  async #read(
    user: Pick<AuthenticatedUser, "tenantId">,
    id: string
  ): Promise<RecipeRepositorySnapshot<ServerRecipe>> {
    const response = await this.#cosmosCall(() =>
      this.#container.item(id, user.tenantId).read<CosmosStoredRecipe>()
    );

    return this.#parseItemResponse(response);
  }

  async #readPublishIdempotencyRecord(
    user: AuthenticatedUser,
    idempotencyKey: string
  ): Promise<PublishIdempotencyRecord | null> {
    try {
      const response = await this.#cosmosCall(() =>
        this.#container
          .item(
            publishIdempotencyRecordId(user, idempotencyKey),
            user.tenantId
          )
          .read<Record<string, unknown>>()
      );
      if (response.resource === undefined) {
        return null;
      }
      return parsePublishIdempotencyRecord(
        stripCosmosSystemProperties(response.resource),
        user,
        idempotencyKey
      );
    } catch (error: unknown) {
      if (error instanceof RecipeRepositoryNotFoundError) {
        return null;
      }
      throw error;
    }
  }

  async #replayPublish(
    user: AuthenticatedUser,
    record: PublishIdempotencyRecord,
    id: string,
    requestFingerprint: string
  ): Promise<RecipeRepositoryPublishResult> {
    if (
      record.draftId !== id ||
      record.requestFingerprint !== requestFingerprint
    ) {
      throw new RecipeRepositoryIdempotencyKeyReusedError();
    }

    if (record.responseEtag !== undefined) {
      return {
        recipe: record.recipe,
        etag: parseResponseEtag(record.responseEtag),
        idempotentReplay: true
      };
    }

    const current = await this.#read(user, record.draftId);
    if (
      current.recipe.status !== "published" ||
      current.recipe.version !== record.recipe.version
    ) {
      throw new RecipeRepositoryDataIntegrityError();
    }
    return {
      recipe: record.recipe,
      etag: current.etag,
      idempotentReplay: true
    };
  }

  async #replace(
    recipe: ServerRecipe,
    tenantId: string,
    etag: string
  ): Promise<RecipeRepositorySnapshot<ServerRecipe>> {
    const response = await this.#cosmosCall(() =>
      this.#container.item(recipe.id, tenantId).replace<CosmosStoredRecipe>(
        recipe,
        {
          accessCondition: {
            type: "IfMatch",
            condition: parseEtag(etag)
          }
        }
      )
    );
    const parsed = parseCosmosResource(response.resource);

    if (parsed.status !== recipe.status) {
      throw new RecipeRepositoryDataIntegrityError();
    }
    if (parsed.id !== recipe.id || parsed.tenantId !== tenantId) {
      throw new RecipeRepositoryDataIntegrityError();
    }

    return {
      recipe: parsed,
      etag: parseResponseEtag(response.etag)
    };
  }

  #parseItemResponse(
    response: ItemResponse<CosmosStoredRecipe>
  ): RecipeRepositorySnapshot<ServerRecipe> {
    if (response.resource === undefined) {
      throw new RecipeRepositoryNotFoundError();
    }

    return {
      recipe: parseCosmosResource(response.resource),
      etag: parseResponseEtag(response.etag)
    };
  }

  async #cosmosCall<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (error instanceof RecipeRepositoryError) {
        throw error;
      }
      throw translateCosmosError(error);
    }
  }
}

function timestamp(date: Date): string {
  return readRepositoryClock(() => date).toISOString();
}

export function createCosmosRecipeRepository(
  options: CreateCosmosRecipeRepositoryOptions
): CosmosRecipeRepository {
  const environment = options.environment ?? process.env;
  const configuration = validateCosmosConfiguration(
    environment,
    options.runtimeConfig
  );
  const credential =
    configuration.managedIdentityClientId === undefined
      ? new DefaultAzureCredential()
      : new ManagedIdentityCredential({
          clientId: configuration.managedIdentityClientId
        });
  const client = new CosmosClient({
    endpoint: configuration.endpoint,
    aadCredentials: credential
  });
  const container = client
    .database(configuration.databaseName)
    .container(configuration.containerName);

  return new CosmosRecipeRepository(
    container,
    options.repositoryDependencies
  );
}
