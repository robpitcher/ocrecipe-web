import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  BlobServiceClient,
  type ContainerClient
} from "@azure/storage-blob";
import {
  DefaultAzureCredential,
  ManagedIdentityCredential
} from "@azure/identity";
import { fileTypeFromBuffer } from "file-type";
import {
  entraObjectIdSchema,
  imageMimeTypeSchema,
  serverImageMetadataSchema,
  tenantIdSchema,
  type RuntimeConfig,
  type ServerImageMetadata
} from "@ocrecipe/shared";
import type {
  RecipeImageContent,
  RecipeImageReplacementOptions,
  RecipeImageReplacementResult,
  RecipeImageService,
  RecipeImageUpload
} from "../app-dependencies.js";
import {
  RecipeImageContainerValidationError,
  validateRecipeImageContainer,
  type RecipeImageContainerFamily,
  type ValidatedRecipeImageContainer
} from "./recipe-image-container.js";

export const recipeImageEnvironmentVariableNames = Object.freeze({
  containerName: "STORAGE_CONTAINER_NAME",
  endpoint: "STORAGE_BLOB_ENDPOINT",
  managedIdentityClientId: "AZURE_CLIENT_ID"
} as const);

export class RecipeImageServiceConfigurationError extends Error {
  readonly variable: string;

  constructor(variable: string) {
    super("Recipe image storage configuration is invalid.");
    this.name = "RecipeImageServiceConfigurationError";
    this.variable = variable;
  }
}

export type RecipeImageValidationCode =
  | "INVALID_IMAGE"
  | "INVALID_IMAGE_DIMENSIONS"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE";

export class RecipeImageValidationError extends Error {
  readonly code: RecipeImageValidationCode;

  constructor(code: RecipeImageValidationCode) {
    super("The recipe image is invalid.");
    this.name = "RecipeImageValidationError";
    this.code = code;
  }
}

export class RecipeImageServiceUnavailableError extends Error {
  constructor() {
    super("Recipe image storage is temporarily unavailable.");
    this.name = "RecipeImageServiceUnavailableError";
  }
}

export interface CreateAzureRecipeImageServiceOptions {
  readonly runtimeConfig: RuntimeConfig;
  readonly environment?: Readonly<
    Record<string, string | undefined>
  >;
  readonly serviceDependencies?: RecipeImageServiceDependencies;
}

export interface RecipeImageServiceDependencies {
  readonly maximumBytes?: number;
  readonly newId?: () => string;
  readonly newNameToken?: () => string;
  readonly now?: () => Date;
}

export interface StoredRecipeImageBlob {
  readonly byteLength: number;
  readonly contentType: string;
  readonly stream: Readable;
}

interface ValidatedImage {
  readonly byteLength: number;
  readonly contentType: ServerImageMetadata["contentType"];
  readonly height: number;
  readonly width: number;
}

interface ValidatedBlobConfiguration {
  readonly containerName: string;
  readonly endpoint: string;
  readonly managedIdentityClientId?: string;
}

const maximumImageDimension = 16_000;
const minimumImageDimension = 51;
const uploadBufferBytes = 1024 * 1024;

type ImageFamily = RecipeImageContainerFamily;

function requireConfigurationValue(
  environment: Readonly<Record<string, string | undefined>>,
  name: string
): string {
  const value = environment[name]?.trim();
  if (value === undefined || value.length === 0 || value.length > 512) {
    throw new RecipeImageServiceConfigurationError(name);
  }
  return value;
}

function requireBlobEndpoint(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new RecipeImageServiceConfigurationError(
      recipeImageEnvironmentVariableNames.endpoint
    );
  }
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new RecipeImageServiceConfigurationError(
      recipeImageEnvironmentVariableNames.endpoint
    );
  }
  return url.toString();
}

function validateContainerName(value: string): string {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/u.test(value)) {
    throw new RecipeImageServiceConfigurationError(
      recipeImageEnvironmentVariableNames.containerName
    );
  }
  return value;
}

function validateBlobConfiguration(
  environment: Readonly<Record<string, string | undefined>>,
  runtimeConfig: RuntimeConfig
): ValidatedBlobConfiguration {
  const endpoint = requireBlobEndpoint(
    requireConfigurationValue(
      environment,
      recipeImageEnvironmentVariableNames.endpoint
    )
  );
  const containerName = validateContainerName(
    requireConfigurationValue(
      environment,
      recipeImageEnvironmentVariableNames.containerName
    )
  );
  const usesManagedIdentity =
    runtimeConfig.runtimeHost === "azure" ||
    runtimeConfig.nodeEnvironment === "production";
  const rawClientId = usesManagedIdentity
    ? requireConfigurationValue(
        environment,
        recipeImageEnvironmentVariableNames.managedIdentityClientId
      )
    : undefined;
  const clientId =
    rawClientId === undefined
      ? undefined
      : entraObjectIdSchema.safeParse(rawClientId);
  if (usesManagedIdentity && !clientId?.success) {
    throw new RecipeImageServiceConfigurationError(
      recipeImageEnvironmentVariableNames.managedIdentityClientId
    );
  }

  return {
    endpoint,
    containerName,
    ...(clientId?.success ? { managedIdentityClientId: clientId.data } : {})
  };
}

function imageFamily(contentType: string): ImageFamily | undefined {
  switch (contentType) {
    case "image/jpeg":
      return "jpeg";
    case "image/mpo":
    case "image/x-mpo":
      return "mpo";
    case "image/png":
      return "png";
    case "image/gif":
      return "gif";
    case "image/bmp":
    case "image/x-ms-bmp":
      return "bmp";
    case "image/webp":
      return "webp";
    case "image/vnd.microsoft.icon":
    case "image/x-icon":
      return "ico";
    case "image/tiff":
    case "image/x-tiff":
      return "tiff";
    default:
      return undefined;
  }
}

function canonicalMimeType(
  detectedMime: string
): ServerImageMetadata["contentType"] | undefined {
  const family = imageFamily(detectedMime);
  switch (family) {
    case "jpeg":
    case "mpo":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "gif":
      return "image/gif";
    case "bmp":
      return "image/bmp";
    case "webp":
      return "image/webp";
    case "ico":
      return "image/x-icon";
    case "tiff":
      return "image/tiff";
    default:
      return undefined;
  }
}

function validateMaximumBytes(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("Recipe image byte bounds are invalid.");
  }
  return value;
}

function readClock(now: () => Date): Date {
  const value = now();
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error("Recipe image clock is invalid.");
  }
  return value;
}

function imageFamiliesMatch(
  detected: ImageFamily | undefined,
  declared: ImageFamily | undefined
): boolean {
  if (detected === undefined || declared === undefined) {
    return false;
  }
  if (declared === "mpo") {
    return detected === "jpeg" || detected === "mpo";
  }
  return detected === declared;
}

function contentChecksum(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export abstract class RecipeImageServiceBase
  implements RecipeImageService
{
  readonly #maximumBytes: number;
  readonly #newId: () => string;
  readonly #newNameToken: () => string;
  readonly #now: () => Date;

  protected constructor(
    dependencies: RecipeImageServiceDependencies = {}
  ) {
    this.#maximumBytes = validateMaximumBytes(
      dependencies.maximumBytes ?? 10 * 1024 * 1024
    );
    this.#newId = dependencies.newId ?? randomUUID;
    this.#newNameToken =
      dependencies.newNameToken ??
      (() => randomBytes(32).toString("base64url"));
    this.#now = dependencies.now ?? (() => new Date());
  }

  async putNew(input: RecipeImageUpload): Promise<ServerImageMetadata> {
    const validated = await this.#validateUpload(input);
    const id = this.#newId();
    const blobName = `recipe-images/${id}/${this.#newNameToken()}`;
    const metadata = serverImageMetadataSchema.parse({
      id,
      contentType: validated.contentType,
      byteLength: validated.byteLength,
      width: validated.width,
      height: validated.height,
      uploadedAt: readClock(this.#now).toISOString(),
      blobName,
      checksumSha256: contentChecksum(input.bytes)
    });

    try {
      await this.writeBlob(blobName, input.bytes, metadata.contentType);
      return metadata;
    } catch (error: unknown) {
      await this.#removeQuietly(blobName);
      throw this.#translateStorageError(error);
    }
  }

  async read(
    blobName: string,
    maximumBytes: number
  ): Promise<RecipeImageContent | null> {
    const requestedLimit = validateMaximumBytes(maximumBytes);
    const limit = Math.min(requestedLimit, this.#maximumBytes);
    let stored: StoredRecipeImageBlob | null;
    try {
      stored = await this.readBlob(blobName, limit);
    } catch (error: unknown) {
      throw this.#translateStorageError(error);
    }
    if (stored === null) {
      return null;
    }
    if (
      !Number.isSafeInteger(stored.byteLength) ||
      stored.byteLength < 1 ||
      stored.byteLength > limit
    ) {
      stored.stream.destroy();
      throw new RecipeImageServiceUnavailableError();
    }
    const contentType = imageMimeTypeSchema.safeParse(
      stored.contentType
    );
    if (!contentType.success) {
      stored.stream.destroy();
      throw new RecipeImageServiceUnavailableError();
    }
    return {
      byteLength: stored.byteLength,
      contentType: contentType.data,
      stream: stored.stream
    };
  }

  async remove(blobName: string): Promise<boolean> {
    try {
      return await this.removeBlob(blobName);
    } catch (error: unknown) {
      throw this.#translateStorageError(error);
    }
  }

  async replace<TResult>(
    options: RecipeImageReplacementOptions<TResult>
  ): Promise<RecipeImageReplacementResult<TResult>> {
    const image = await this.putNew(options.input);
    let result: TResult;
    try {
      result = await options.commit(image);
    } catch (error: unknown) {
      await this.#removeQuietly(image.blobName);
      throw error;
    }

    if (
      options.previousImage !== undefined &&
      options.previousImage.blobName !== image.blobName
    ) {
      await this.#removeQuietly(options.previousImage.blobName);
    }

    return { image, result };
  }

  protected abstract readBlob(
    blobName: string,
    maximumBytes: number
  ): Promise<StoredRecipeImageBlob | null>;
  protected abstract removeBlob(blobName: string): Promise<boolean>;
  protected abstract writeBlob(
    blobName: string,
    bytes: Uint8Array,
    contentType: string
  ): Promise<void>;

  async #removeQuietly(blobName: string): Promise<void> {
    try {
      await this.remove(blobName);
    } catch {
      // The authoritative recipe metadata still protects the prior image.
    }
  }

  async #validateUpload(input: RecipeImageUpload): Promise<ValidatedImage> {
    if (
      input.bytes.byteLength < 1 ||
      input.bytes.byteLength > this.#maximumBytes
    ) {
      throw new RecipeImageValidationError("PAYLOAD_TOO_LARGE");
    }
    const declaredMime = imageMimeTypeSchema.safeParse(
      input.declaredContentType
    );
    if (!declaredMime.success) {
      throw new RecipeImageValidationError("UNSUPPORTED_MEDIA_TYPE");
    }
    const detected = await fileTypeFromBuffer(input.bytes);
    const detectedMime =
      detected === undefined ? undefined : canonicalMimeType(detected.mime);
    if (
      detectedMime === undefined ||
      !imageFamiliesMatch(
        imageFamily(detectedMime),
        imageFamily(declaredMime.data)
      )
    ) {
      throw new RecipeImageValidationError("UNSUPPORTED_MEDIA_TYPE");
    }
    const declaredFamily = imageFamily(declaredMime.data);
    if (declaredFamily === undefined) {
      throw new RecipeImageValidationError("UNSUPPORTED_MEDIA_TYPE");
    }

    let dimensions: ValidatedRecipeImageContainer;
    try {
      dimensions = await validateRecipeImageContainer(
        input.bytes,
        declaredFamily,
        {
          maximumDimension: maximumImageDimension,
          minimumDimension: minimumImageDimension
        }
      );
    } catch (error: unknown) {
      if (
        error instanceof RecipeImageContainerValidationError &&
        error.invalidDimensions
      ) {
        throw new RecipeImageValidationError(
          "INVALID_IMAGE_DIMENSIONS"
        );
      }
      throw new RecipeImageValidationError("INVALID_IMAGE");
    }

    return {
      contentType: detectedMime,
      byteLength: input.bytes.byteLength,
      width: dimensions.width,
      height: dimensions.height
    };
  }

  #translateStorageError(error: unknown): Error {
    if (
      error instanceof RecipeImageValidationError ||
      error instanceof RecipeImageServiceUnavailableError
    ) {
      return error;
    }

    return new RecipeImageServiceUnavailableError();
  }
}

export class AzureRecipeImageService extends RecipeImageServiceBase {
  readonly #container: ContainerClient;

  constructor(
    container: ContainerClient,
    dependencies: RecipeImageServiceDependencies = {}
  ) {
    super(dependencies);
    this.#container = container;
  }

  protected async readBlob(
    blobName: string,
    maximumBytes: number
  ): Promise<StoredRecipeImageBlob | null> {
    const blob = this.#container.getBlobClient(blobName);
    let properties;
    try {
      properties = await blob.getProperties();
    } catch (error: unknown) {
      if (storageStatus(error) === 404) {
        return null;
      }
      throw error;
    }
    const etag = properties.etag;
    if (
      properties.contentLength === undefined ||
      !Number.isSafeInteger(properties.contentLength) ||
      properties.contentLength < 1 ||
      properties.contentLength > maximumBytes ||
      typeof properties.contentType !== "string" ||
      typeof etag !== "string"
    ) {
      throw new RecipeImageServiceUnavailableError();
    }

    let response;
    try {
      response = await blob.download(0, undefined, {
        conditions: { ifMatch: etag }
      });
    } catch (error: unknown) {
      if (storageStatus(error) === 404) {
        return null;
      }
      throw error;
    }
    const stream = response.readableStreamBody;
    if (
      !(stream instanceof Readable) ||
      response.contentLength !== properties.contentLength ||
      typeof response.contentType !== "string"
    ) {
      throw new RecipeImageServiceUnavailableError();
    }
    return {
      byteLength: response.contentLength,
      contentType: response.contentType,
      stream
    };
  }

  protected async removeBlob(blobName: string): Promise<boolean> {
    const response = await this.#container
      .getBlobClient(blobName)
      .deleteIfExists();
    return response.succeeded;
  }

  protected async writeBlob(
    blobName: string,
    bytes: Uint8Array,
    contentType: string
  ): Promise<void> {
    await this.#container
      .getBlockBlobClient(blobName)
      .uploadStream(
        Readable.from([bytes]),
        uploadBufferBytes,
        2,
        {
          blobHTTPHeaders: {
            blobCacheControl: "private, no-store",
            blobContentDisposition: "inline",
            blobContentType: contentType
          },
          conditions: {
            ifNoneMatch: "*"
          }
        }
      );
  }
}

function storageStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const status =
    "statusCode" in error
      ? error.statusCode
      : "status" in error
        ? error.status
        : undefined;
  return typeof status === "number" ? status : undefined;
}

export function createAzureRecipeImageService(
  options: CreateAzureRecipeImageServiceOptions
): AzureRecipeImageService {
  const environment = options.environment ?? process.env;
  const configuration = validateBlobConfiguration(
    environment,
    options.runtimeConfig
  );
  const credential =
    configuration.managedIdentityClientId === undefined
      ? new DefaultAzureCredential()
      : new ManagedIdentityCredential({
          clientId: configuration.managedIdentityClientId
        });
  const container = new BlobServiceClient(
    configuration.endpoint,
    credential
  ).getContainerClient(configuration.containerName);
  return new AzureRecipeImageService(container, {
    ...options.serviceDependencies,
    maximumBytes: options.runtimeConfig.imageMaxBytes
  });
}

export function parseRecipeCleanupTenantId(value: string): string {
  const result = tenantIdSchema.safeParse(value);
  if (!result.success) {
    throw new RecipeImageServiceConfigurationError("AZURE_TENANT_ID");
  }
  return result.data;
}
