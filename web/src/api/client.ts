import {
  clientAuthenticatedUserSchema,
  deleteRecipeResponseSchema,
  draftListResponseSchema,
  draftRecipeClientSchema,
  featuredRecipeResponseSchema,
  ifMatchHeaderSchema,
  publishedRecipeClientSchema,
  publishRecipeResponseSchema,
  recipeListResponseSchema,
  safeErrorEnvelopeSchema,
  type ClientAuthenticatedUser,
  type ApiErrorCode,
  type DeleteRecipeResponse,
  type DraftListResponse,
  type DraftRecipeClient,
  type FeaturedRecipeResponse,
  type PublishedRecipeClient,
  type PublishRecipeResponse,
  type PublishableRecipeContent,
  type RecipeListResponse,
  type RecipeEditableContent,
  type SafeErrorDetails
} from "@ocrecipe/shared";

export type RecipeApiErrorCode =
  | ApiErrorCode
  | "INVALID_RESPONSE"
  | "NETWORK_ERROR";

export interface DraftSnapshot {
  readonly etag: string;
  readonly recipe: DraftRecipeClient;
}

export interface PublishedSnapshot {
  readonly etag: string;
  readonly response: PublishRecipeResponse;
}

export interface PublishedRecipeSnapshot {
  readonly etag: string;
  readonly recipe: PublishedRecipeClient;
}

export interface RecipeListRequest {
  readonly category?: string;
  readonly continuation?: string;
  readonly letter?: string;
  readonly pageSize?: number;
  readonly query?: string;
  readonly sort?: "relevance" | "title-asc" | "title-desc" | "updated-desc";
  readonly tag?: string;
}

export interface UploadProgress {
  readonly loaded: number;
  readonly percent: number;
  readonly total: number;
}

export class RecipeApiError extends Error {
  readonly code: RecipeApiErrorCode;
  readonly details: SafeErrorDetails | undefined;
  readonly retryAfterSeconds: number | undefined;
  readonly status: number | undefined;

  constructor(options: {
    readonly code: RecipeApiErrorCode;
    readonly details?: SafeErrorDetails;
    readonly message: string;
    readonly retryAfterSeconds?: number;
    readonly status?: number;
  }) {
    super(options.message);
    this.name = "RecipeApiError";
    this.code = options.code;
    this.details = options.details;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.status = options.status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function retryAfterFromHeaderValue(value: string | null): number | undefined {
  if (value === null || !/^[0-9]+$/.test(value)) {
    return undefined;
  }

  const seconds = Number.parseInt(value, 10);
  return Number.isSafeInteger(seconds) ? seconds : undefined;
}

function retryAfterFromHeader(response: Response): number | undefined {
  return retryAfterFromHeaderValue(response.headers.get("Retry-After"));
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return undefined;
  }
}

function readJsonText(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function responseError(
  status: number,
  payload: unknown,
  retryAfter: number | undefined
): RecipeApiError {
  const envelope = safeErrorEnvelopeSchema.safeParse(payload);
  if (envelope.success) {
    const retryAfterSeconds =
      envelope.data.error.details?.retryAfterSeconds ?? retryAfter;
    return new RecipeApiError({
      code: envelope.data.error.code,
      message: envelope.data.error.message,
      status,
      ...(envelope.data.error.details === undefined
        ? {}
        : { details: envelope.data.error.details }),
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds })
    });
  }

  return new RecipeApiError({
    code: "INVALID_RESPONSE",
    message:
      status === 401
        ? "Sign-in is required to manage recipes."
        : "The recipe service returned an unexpected response.",
    status,
    ...(retryAfter === undefined ? {} : { retryAfterSeconds: retryAfter })
  });
}

function requestHeaders(headers?: HeadersInit): Headers {
  const result = new Headers(headers);
  if (!result.has("Accept")) {
    result.set("Accept", "application/json");
  }
  return result;
}

async function request(
  path: string,
  init: RequestInit = {}
): Promise<{ readonly payload: unknown; readonly response: Response }> {
  let response: Response;

  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      headers: requestHeaders(init.headers)
    });
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }

    throw new RecipeApiError({
      code: "NETWORK_ERROR",
      message: "OCRecipe could not reach the recipe service."
    });
  }

  const payload = await readJson(response);
  if (!response.ok) {
    throw responseError(
      response.status,
      payload,
      retryAfterFromHeader(response)
    );
  }

  return { payload, response };
}

const safeEtagPattern = /^(?:W\/)?"[\u0021\u0023-\u007e]{1,240}"$/;

function parseEtag(value: string | null): string {
  const result = ifMatchHeaderSchema.safeParse(value);
  if (!result.success || !safeEtagPattern.test(result.data)) {
    throw new RecipeApiError({
      code: "INVALID_RESPONSE",
      message: "OCRecipe received an invalid draft version."
    });
  }
  return result.data;
}

function parseDraftSnapshot(
  payload: unknown,
  etagValue: string | null
): DraftSnapshot {
  const result = isRecord(payload)
    ? draftRecipeClientSchema.safeParse(payload.recipe)
    : null;

  if (!result?.success) {
    throw new RecipeApiError({
      code: "INVALID_RESPONSE",
      message: "OCRecipe received an unexpected draft."
    });
  }

  return {
    etag: parseEtag(etagValue),
    recipe: result.data
  };
}

function parsePublishedRecipeSnapshot(
  payload: unknown,
  etagValue: string | null
): PublishedRecipeSnapshot {
  const result = isRecord(payload)
    ? publishedRecipeClientSchema.safeParse(payload.recipe)
    : null;

  if (!result?.success) {
    throw new RecipeApiError({
      code: "INVALID_RESPONSE",
      message: "OCRecipe received an unexpected published recipe."
    });
  }

  return {
    etag: parseEtag(etagValue),
    recipe: result.data
  };
}

function multipartRequest<TSnapshot>(
  path: string,
  method: "POST" | "PUT",
  formData: FormData,
  parseSnapshot: (
    payload: unknown,
    etagValue: string | null
  ) => TSnapshot,
  options: {
    readonly etag?: string;
    readonly onProgress?: (progress: UploadProgress) => void;
    readonly signal?: AbortSignal;
  } = {}
): Promise<TSnapshot> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const settleReject = (error: Error) => {
      if (!settled) {
        settled = true;
        options.signal?.removeEventListener("abort", abort);
        reject(error);
      }
    };

    const abort = () => {
      xhr.abort();
      settleReject(new DOMException("The request was aborted.", "AbortError"));
    };

    if (options.signal?.aborted) {
      reject(new DOMException("The request was aborted.", "AbortError"));
      return;
    }

    xhr.open(method, path);
    xhr.withCredentials = true;
    xhr.timeout = 120_000;
    xhr.setRequestHeader("Accept", "application/json");
    if (options.etag !== undefined) {
      xhr.setRequestHeader("If-Match", options.etag);
    }

    xhr.upload.addEventListener("progress", (event) => {
      if (!event.lengthComputable || event.total === 0) {
        return;
      }
      options.onProgress?.({
        loaded: event.loaded,
        percent: Math.min(100, Math.round((event.loaded / event.total) * 100)),
        total: event.total
      });
    });
    xhr.addEventListener("load", () => {
      if (settled) {
        return;
      }
      const payload = readJsonText(xhr.responseText);
      if (xhr.status < 200 || xhr.status >= 300) {
        settleReject(
          responseError(
            xhr.status,
            payload,
            retryAfterFromHeaderValue(xhr.getResponseHeader("Retry-After"))
          )
        );
        return;
      }

      try {
        const snapshot = parseSnapshot(
          payload,
          xhr.getResponseHeader("ETag")
        );
        settled = true;
        options.signal?.removeEventListener("abort", abort);
        resolve(snapshot);
      } catch (error: unknown) {
        settleReject(
          error instanceof Error
            ? error
            : new RecipeApiError({
                code: "INVALID_RESPONSE",
                message: "OCRecipe received an unexpected draft."
              })
        );
      }
    });
    xhr.addEventListener("error", () => {
      settleReject(
        new RecipeApiError({
          code: "NETWORK_ERROR",
          message: "OCRecipe could not upload the recipe image."
        })
      );
    });
    xhr.addEventListener("timeout", () => {
      settleReject(
        new RecipeApiError({
          code: "NETWORK_ERROR",
          message: "The recipe image upload timed out."
        })
      );
    });
    xhr.addEventListener("abort", () => {
      settleReject(new DOMException("The request was aborted.", "AbortError"));
    });
    options.signal?.addEventListener("abort", abort, { once: true });
    xhr.send(formData);
  });
}

export async function fetchAuthenticatedSession(
  signal: AbortSignal
): Promise<ClientAuthenticatedUser | null> {
  const { payload } = await request("/api/auth/session", { signal });
  if (isRecord(payload) && payload.user === null) {
    return null;
  }
  const result = isRecord(payload)
    ? clientAuthenticatedUserSchema.safeParse(payload.user)
    : null;

  if (!result?.success) {
    throw new RecipeApiError({
      code: "INVALID_RESPONSE",
      message: "OCRecipe could not verify the current sign-in."
    });
  }

  return result.data;
}

export async function fetchFeaturedRecipes(
  signal: AbortSignal,
  count = 6
): Promise<FeaturedRecipeResponse> {
  const query = new URLSearchParams({ count: String(count) });
  const { payload } = await request(
    `/api/recipes/featured?${query.toString()}`,
    { signal }
  );
  const result = featuredRecipeResponseSchema.safeParse(payload);

  if (!result.success) {
    throw new RecipeApiError({
      code: "INVALID_RESPONSE",
      message: "OCRecipe received an unexpected featured recipe list."
    });
  }

  return result.data;
}

function appendRecipeListQuery(
  query: RecipeListRequest
): URLSearchParams {
  const params = new URLSearchParams();
  if (query.query !== undefined && query.query !== "") {
    params.set("query", query.query);
  }
  if (query.category !== undefined && query.category !== "") {
    params.set("category", query.category);
  }
  if (query.tag !== undefined && query.tag !== "") {
    params.set("tag", query.tag);
  }
  if (query.letter !== undefined && query.letter !== "") {
    params.set("letter", query.letter);
  }
  if (query.sort !== undefined) {
    params.set("sort", query.sort);
  }
  if (query.pageSize !== undefined) {
    params.set("pageSize", String(query.pageSize));
  }
  if (query.continuation !== undefined) {
    params.set("continuation", query.continuation);
  }
  return params;
}

export async function fetchRecipes(
  query: RecipeListRequest,
  signal?: AbortSignal
): Promise<RecipeListResponse> {
  const params = appendRecipeListQuery(query);
  const suffix = params.size === 0 ? "" : `?${params.toString()}`;
  const { payload } = await request(`/api/recipes${suffix}`, {
    cache: "no-store",
    ...(signal === undefined ? {} : { signal })
  });
  const result = recipeListResponseSchema.safeParse(payload);

  if (!result.success) {
    throw new RecipeApiError({
      code: "INVALID_RESPONSE",
      message: "OCRecipe received an unexpected recipe list."
    });
  }

  return result.data;
}

export async function fetchDrafts(
  continuation?: string,
  signal?: AbortSignal
): Promise<DraftListResponse> {
  const params = new URLSearchParams({ pageSize: "12" });
  if (continuation !== undefined) {
    params.set("continuation", continuation);
  }
  const { payload } = await request(
    `/api/drafts?${params.toString()}`,
    {
      cache: "no-store",
      ...(signal === undefined ? {} : { signal })
    }
  );
  const result = draftListResponseSchema.safeParse(payload);

  if (!result.success) {
    throw new RecipeApiError({
      code: "INVALID_RESPONSE",
      message: "OCRecipe received an unexpected draft list."
    });
  }

  return result.data;
}

export function uploadDraft(
  file: File,
  onProgress?: (progress: UploadProgress) => void,
  signal?: AbortSignal
): Promise<DraftSnapshot> {
  const formData = new FormData();
  formData.append("image", file, file.name);
  return multipartRequest(
    "/api/drafts",
    "POST",
    formData,
    parseDraftSnapshot,
    {
      ...(onProgress === undefined ? {} : { onProgress }),
      ...(signal === undefined ? {} : { signal })
    }
  );
}

export async function fetchDraft(
  id: string,
  signal?: AbortSignal
): Promise<DraftSnapshot> {
  const { payload, response } = await request(
    `/api/drafts/${encodeURIComponent(id)}`,
    { cache: "no-store", ...(signal === undefined ? {} : { signal }) }
  );
  return parseDraftSnapshot(payload, response.headers.get("ETag"));
}

export async function saveDraft(
  id: string,
  content: RecipeEditableContent,
  version: number,
  etag: string,
  signal?: AbortSignal
): Promise<DraftSnapshot> {
  const { payload, response } = await request(
    `/api/drafts/${encodeURIComponent(id)}`,
    {
      body: JSON.stringify({ ...content, version }),
      headers: {
        "Content-Type": "application/json",
        "If-Match": etag
      },
      method: "PATCH",
      ...(signal === undefined ? {} : { signal })
    }
  );
  return parseDraftSnapshot(payload, response.headers.get("ETag"));
}

export function replaceDraftImage(
  id: string,
  file: File,
  version: number,
  etag: string,
  onProgress?: (progress: UploadProgress) => void,
  signal?: AbortSignal
): Promise<DraftSnapshot> {
  const formData = new FormData();
  formData.append("version", String(version));
  formData.append("image", file, file.name);
  return multipartRequest(
    `/api/drafts/${encodeURIComponent(id)}/image`,
    "PUT",
    formData,
    parseDraftSnapshot,
    {
      etag,
      ...(onProgress === undefined ? {} : { onProgress }),
      ...(signal === undefined ? {} : { signal })
    }
  );
}

export async function fetchPublishedRecipe(
  id: string,
  signal?: AbortSignal
): Promise<PublishedRecipeSnapshot> {
  const { payload, response } = await request(
    `/api/recipes/${encodeURIComponent(id)}`,
    {
      cache: "no-store",
      ...(signal === undefined ? {} : { signal })
    }
  );
  return parsePublishedRecipeSnapshot(
    payload,
    response.headers.get("ETag")
  );
}

export async function savePublishedRecipe(
  id: string,
  content: PublishableRecipeContent,
  version: number,
  etag: string,
  signal?: AbortSignal
): Promise<PublishedRecipeSnapshot> {
  const { payload, response } = await request(
    `/api/recipes/${encodeURIComponent(id)}`,
    {
      body: JSON.stringify({ ...content, version }),
      headers: {
        "Content-Type": "application/json",
        "If-Match": etag
      },
      method: "PATCH",
      ...(signal === undefined ? {} : { signal })
    }
  );
  return parsePublishedRecipeSnapshot(
    payload,
    response.headers.get("ETag")
  );
}

export function replacePublishedImage(
  id: string,
  file: File,
  version: number,
  etag: string,
  onProgress?: (progress: UploadProgress) => void,
  signal?: AbortSignal
): Promise<PublishedRecipeSnapshot> {
  const formData = new FormData();
  formData.append("version", String(version));
  formData.append("image", file, file.name);
  return multipartRequest(
    `/api/recipes/${encodeURIComponent(id)}/image`,
    "PUT",
    formData,
    parsePublishedRecipeSnapshot,
    {
      etag,
      ...(onProgress === undefined ? {} : { onProgress }),
      ...(signal === undefined ? {} : { signal })
    }
  );
}

async function deleteRecipeResource(
  path: string,
  version: number,
  etag: string,
  signal?: AbortSignal
): Promise<DeleteRecipeResponse> {
  const { payload } = await request(path, {
    body: JSON.stringify({ version }),
    headers: {
      "Content-Type": "application/json",
      "If-Match": etag
    },
    method: "DELETE",
    ...(signal === undefined ? {} : { signal })
  });
  const result = deleteRecipeResponseSchema.safeParse(payload);
  if (!result.success) {
    throw new RecipeApiError({
      code: "INVALID_RESPONSE",
      message: "OCRecipe received an unexpected delete result."
    });
  }
  return result.data;
}

export function deleteDraft(
  id: string,
  version: number,
  etag: string,
  signal?: AbortSignal
): Promise<DeleteRecipeResponse> {
  return deleteRecipeResource(
    `/api/drafts/${encodeURIComponent(id)}`,
    version,
    etag,
    signal
  );
}

export function deletePublishedRecipe(
  id: string,
  version: number,
  etag: string,
  signal?: AbortSignal
): Promise<DeleteRecipeResponse> {
  return deleteRecipeResource(
    `/api/recipes/${encodeURIComponent(id)}`,
    version,
    etag,
    signal
  );
}

export async function publishDraft(
  id: string,
  content: PublishableRecipeContent,
  version: number,
  etag: string,
  idempotencyKey: string,
  signal?: AbortSignal
): Promise<PublishedSnapshot> {
  const { payload, response } = await request(
    `/api/drafts/${encodeURIComponent(id)}/publish`,
    {
      body: JSON.stringify({ ...content, version }),
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
        "If-Match": etag
      },
      method: "POST",
      ...(signal === undefined ? {} : { signal })
    }
  );
  const result = publishRecipeResponseSchema.safeParse(payload);

  if (!result.success) {
    throw new RecipeApiError({
      code: "INVALID_RESPONSE",
      message: "OCRecipe received an unexpected publish result."
    });
  }

  return {
    etag: parseEtag(response.headers.get("ETag")),
    response: result.data
  };
}
