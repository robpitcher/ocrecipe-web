import type {
  AuthenticatedUser,
  PublishRecipeInput,
  PublishedRecipeServer
} from "@ocrecipe/shared";
import {
  createPublishRequestFingerprint,
  RecipeRepositoryIdempotencyKeyReusedError,
  type RecipeRepository,
  type RecipeRepositoryPublishResult,
  type RecipeRepositorySnapshot
} from "../repositories/recipe-repository.js";

export interface PublishIdempotencyCommand {
  readonly user: AuthenticatedUser;
  readonly id: string;
  readonly input: PublishRecipeInput;
  readonly etag: string | undefined;
  readonly idempotencyKey: string;
  readonly operation: () => Promise<
    RecipeRepositorySnapshot<PublishedRecipeServer>
  >;
}

export interface PublishIdempotencyStore {
  execute(
    command: PublishIdempotencyCommand
  ): Promise<RecipeRepositoryPublishResult>;
}

interface InMemoryPublishEntry {
  readonly draftId: string;
  readonly fingerprint: string;
  readonly result: Promise<
    RecipeRepositorySnapshot<PublishedRecipeServer>
  >;
}

const defaultStoreMaximumEntries = 5_000;

function scopeKey(
  user: AuthenticatedUser,
  idempotencyKey: string
): string {
  return `${user.tenantId}\0${user.objectId}\0${idempotencyKey}`;
}

function cloneSnapshot(
  snapshot: RecipeRepositorySnapshot<PublishedRecipeServer>
): RecipeRepositorySnapshot<PublishedRecipeServer> {
  return {
    etag: snapshot.etag,
    recipe: structuredClone(snapshot.recipe)
  };
}

export class InMemoryPublishIdempotencyStore
  implements PublishIdempotencyStore
{
  readonly #entries = new Map<string, InMemoryPublishEntry>();
  readonly #maximumEntries: number;

  constructor(maximumEntries = defaultStoreMaximumEntries) {
    if (
      !Number.isSafeInteger(maximumEntries) ||
      maximumEntries < 1
    ) {
      throw new RangeError("The idempotency store limit must be positive.");
    }
    this.#maximumEntries = maximumEntries;
  }

  async execute(
    command: PublishIdempotencyCommand
  ): Promise<RecipeRepositoryPublishResult> {
    const fingerprint = createPublishRequestFingerprint(command.input);
    const key = scopeKey(command.user, command.idempotencyKey);
    const existing = this.#entries.get(key);

    if (existing !== undefined) {
      if (
        existing.draftId !== command.id ||
        existing.fingerprint !== fingerprint
      ) {
        throw new RecipeRepositoryIdempotencyKeyReusedError();
      }

      const result = await existing.result;
      return { ...cloneSnapshot(result), idempotentReplay: true };
    }

    const result = command.operation();
    const entry: InMemoryPublishEntry = {
      draftId: command.id,
      fingerprint,
      result
    };
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    this.#evictLeastRecentlyUsed();

    try {
      const completed = await result;
      return { ...cloneSnapshot(completed), idempotentReplay: false };
    } catch (error: unknown) {
      if (this.#entries.get(key) === entry) {
        this.#entries.delete(key);
      }
      throw error;
    }
  }

  #evictLeastRecentlyUsed(): void {
    while (this.#entries.size > this.#maximumEntries) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) {
        return;
      }
      this.#entries.delete(oldest);
    }
  }
}

class RepositoryPublishIdempotencyStore
  implements PublishIdempotencyStore
{
  readonly #fallback: InMemoryPublishIdempotencyStore;
  readonly #repository: RecipeRepository;

  constructor(repository: RecipeRepository) {
    this.#repository = repository;
    this.#fallback = new InMemoryPublishIdempotencyStore();
  }

  async execute(
    command: PublishIdempotencyCommand
  ): Promise<RecipeRepositoryPublishResult> {
    if (this.#repository.publishDraftWithIdempotency === undefined) {
      return this.#fallback.execute(command);
    }

    return this.#repository.publishDraftWithIdempotency(
      command.user,
      command.id,
      command.input,
      command.etag,
      command.idempotencyKey
    );
  }
}

const storesByRepository = new WeakMap<
  RecipeRepository,
  PublishIdempotencyStore
>();

export function getPublishIdempotencyStore(
  repository: RecipeRepository
): PublishIdempotencyStore {
  const existing = storesByRepository.get(repository);
  if (existing !== undefined) {
    return existing;
  }

  const store = new RepositoryPublishIdempotencyStore(repository);
  storesByRepository.set(repository, store);
  return store;
}
