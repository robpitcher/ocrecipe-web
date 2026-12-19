import { Readable } from "node:stream";
import {
  RecipeImageServiceBase,
  type RecipeImageServiceDependencies,
  type StoredRecipeImageBlob
} from "../services/recipe-image-service.js";

export interface BlobContractValue {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

export interface BlobContract {
  read(name: string): Promise<BlobContractValue | null>;
  remove(name: string): Promise<boolean>;
  write(name: string, value: BlobContractValue): Promise<void>;
}

type BlobOperation = "read" | "remove" | "write";

export class InMemoryBlobContractFake implements BlobContract {
  readonly #blobs = new Map<string, BlobContractValue>();
  readonly #failures = new Map<BlobOperation, Error[]>();

  failNext(operation: BlobOperation, error = new Error("Blob failure.")): void {
    const queued = this.#failures.get(operation) ?? [];
    queued.push(error);
    this.#failures.set(operation, queued);
  }

  names(): readonly string[] {
    return [...this.#blobs.keys()].sort();
  }

  read(name: string): Promise<BlobContractValue | null> {
    const failure = this.takeQueuedFailure("read");
    if (failure !== undefined) {
      return Promise.reject(failure);
    }

    const value = this.#blobs.get(name);

    if (value === undefined) {
      return Promise.resolve(null);
    }

    return Promise.resolve({
      bytes: Uint8Array.from(value.bytes),
      contentType: value.contentType
    });
  }

  remove(name: string): Promise<boolean> {
    const failure = this.takeQueuedFailure("remove");
    if (failure !== undefined) {
      return Promise.reject(failure);
    }

    return Promise.resolve(this.#blobs.delete(name));
  }

  write(name: string, value: BlobContractValue): Promise<void> {
    const failure = this.takeQueuedFailure("write");
    if (failure !== undefined) {
      return Promise.reject(failure);
    }

    this.#blobs.set(name, {
      bytes: Uint8Array.from(value.bytes),
      contentType: value.contentType
    });
    return Promise.resolve();
  }

  private takeQueuedFailure(operation: BlobOperation): Error | undefined {
    const queued = this.#failures.get(operation);
    const failure = queued?.shift();

    if (queued?.length === 0) {
      this.#failures.delete(operation);
    }

    return failure;
  }
}

export class InMemoryRecipeImageService extends RecipeImageServiceBase {
  readonly blobContract: InMemoryBlobContractFake;

  constructor(
    blobContract = new InMemoryBlobContractFake(),
    dependencies: RecipeImageServiceDependencies = {}
  ) {
    super(dependencies);
    this.blobContract = blobContract;
  }

  protected async readBlob(
    blobName: string,
    maximumBytes: number
  ): Promise<StoredRecipeImageBlob | null> {
    const value = await this.blobContract.read(blobName);
    if (value === null) {
      return null;
    }
    if (value.bytes.byteLength > maximumBytes) {
      throw new Error("Stored image exceeds the read bound.");
    }
    return {
      byteLength: value.bytes.byteLength,
      contentType: value.contentType,
      stream: Readable.from([Buffer.from(value.bytes)])
    };
  }

  protected async removeBlob(blobName: string): Promise<boolean> {
    return this.blobContract.remove(blobName);
  }

  protected async writeBlob(
    blobName: string,
    bytes: Uint8Array,
    contentType: string
  ): Promise<void> {
    await this.blobContract.write(blobName, { bytes, contentType });
  }
}
