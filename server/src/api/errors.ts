import type { ErrorRequestHandler, Request, Response } from "express";
import {
  safeErrorEnvelopeSchema,
  type ApiErrorCode,
  type SafeErrorDetails
} from "@ocrecipe/shared";
import {
  RecipeRepositoryError,
  type RecipeRepositoryErrorCode
} from "../repositories/recipe-repository.js";
import { RecipeSearchQueryValidationError } from "../repositories/recipe-search-index-repository.js";
import {
  RecipeImageServiceUnavailableError,
  RecipeImageValidationError
} from "../services/recipe-image-service.js";
import { RecipeProposalReplacementFailedError } from "../services/recipe-image-proposal-service.js";
import { RecipeSearchUnavailableError } from "../services/recipe-search-query-service.js";
import { getRequestId } from "./request-context.js";

interface ApiErrorOptions {
  readonly code: ApiErrorCode;
  readonly message: string;
  readonly status: number;
  readonly details?: SafeErrorDetails;
  readonly retryAfterSeconds?: number;
}

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly details: SafeErrorDetails | undefined;
  readonly retryAfterSeconds: number | undefined;
  readonly status: number;

  constructor(options: ApiErrorOptions) {
    super(options.message);
    this.name = "ApiError";
    this.code = options.code;
    this.status = options.status;
    this.details = options.details;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export interface SchemaIssueLike {
  readonly code: string;
  readonly message: string;
  readonly path: readonly PropertyKey[];
}

function safeFieldPath(path: readonly PropertyKey[]): string {
  const value = path.length === 0 ? "request" : path.map(String).join(".");
  return value.slice(0, 256);
}

function safeIssueMessage(message: string): string {
  const sanitized = Array.from(message)
    .filter((character) => {
      const codePoint = character.codePointAt(0);
      return (
        codePoint !== undefined &&
        codePoint >= 0x20 &&
        codePoint !== 0x7f
      );
    })
    .join("")
    .trim();
  return (sanitized.length === 0 ? "Invalid value." : sanitized).slice(
    0,
    500
  );
}

export function validationError(
  issues: readonly SchemaIssueLike[]
): ApiError {
  const fields = issues.slice(0, 100).map((issue) => ({
    path: safeFieldPath(issue.path),
    code: issue.code.slice(0, 128),
    message: safeIssueMessage(issue.message)
  }));

  return new ApiError({
    code: "VALIDATION_ERROR",
    message: "The request is invalid.",
    status: 400,
    ...(fields.length === 0 ? {} : { details: { fields } })
  });
}

export function fieldValidationError(
  path: string,
  message: string,
  code = "invalid_input"
): ApiError {
  return validationError([{ path: [path], code, message }]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorStatus(error: unknown): number | null {
  if (!isRecord(error)) {
    return null;
  }
  const status = error.status ?? error.statusCode;
  return typeof status === "number" && Number.isFinite(status)
    ? status
    : null;
}

function repositoryError(error: RecipeRepositoryError): ApiError {
  const mappings: Record<
    RecipeRepositoryErrorCode,
    { code: ApiErrorCode; message: string; status: number }
  > = {
    AUTHENTICATION_REQUIRED: {
      code: "UNAUTHENTICATED",
      message: "Authentication is required.",
      status: 401
    },
    CONFLICT: {
      code: "CONFLICT",
      message: "The resource changed since it was read.",
      status: 409
    },
    DATA_INTEGRITY: {
      code: "INTERNAL_ERROR",
      message: "The request could not be completed.",
      status: 500
    },
    IDEMPOTENCY_KEY_REUSED: {
      code: "IDEMPOTENCY_KEY_REUSED",
      message: "The idempotency key was already used for another request.",
      status: 409
    },
    NOT_FOUND: {
      code: "NOT_FOUND",
      message: "The requested resource was not found.",
      status: 404
    },
    SERVICE_UNAVAILABLE: {
      code: "SERVICE_UNAVAILABLE",
      message: "The service is temporarily unavailable.",
      status: 503
    },
    UNAUTHORIZED: {
      code: "FORBIDDEN",
      message: "This operation is not permitted.",
      status: 403
    },
    VALIDATION: {
      code: "VALIDATION_ERROR",
      message: "The request is invalid.",
      status: 400
    }
  };
  const mapping = mappings[error.code];
  const details: SafeErrorDetails = {};
  let retryAfterSeconds: number | undefined;
  if (
    error.code === "CONFLICT" &&
    "expectedVersion" in error &&
    typeof error.expectedVersion === "number"
  ) {
    Object.assign(details, { expectedVersion: error.expectedVersion });
  }
  if (
    error.code === "CONFLICT" &&
    "currentVersion" in error &&
    typeof error.currentVersion === "number"
  ) {
    Object.assign(details, { currentVersion: error.currentVersion });
  }
  if (
    error.code === "SERVICE_UNAVAILABLE" &&
    "retryAfterSeconds" in error &&
    typeof error.retryAfterSeconds === "number"
  ) {
    retryAfterSeconds = error.retryAfterSeconds;
    Object.assign(details, {
      retryAfterSeconds: error.retryAfterSeconds
    });
  }

  const hasDetails = Object.keys(details).length > 0;
  return new ApiError({
    ...mapping,
    ...(hasDetails ? { details } : {}),
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds })
  });
}

function translateError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }
  if (error instanceof RecipeRepositoryError) {
    return repositoryError(error);
  }
  if (error instanceof RecipeSearchQueryValidationError) {
    return new ApiError({
      code: "VALIDATION_ERROR",
      message: "The request is invalid.",
      status: 400,
      details: {
        fields: [
          {
            path: error.field,
            code: "invalid_continuation",
            message: "A valid Search continuation token is required."
          }
        ]
      }
    });
  }
  if (error instanceof RecipeSearchUnavailableError) {
    return new ApiError({
      code: "SEARCH_UNAVAILABLE",
      message: "Recipe Search is temporarily unavailable.",
      retryAfterSeconds: error.retryAfterSeconds,
      status: 503,
      details: {
        retryAfterSeconds: error.retryAfterSeconds
      }
    });
  }
  if (error instanceof RecipeImageValidationError) {
    if (error.code === "PAYLOAD_TOO_LARGE") {
      return new ApiError({
        code: "PAYLOAD_TOO_LARGE",
        message: "The recipe image is too large.",
        status: 413
      });
    }
    if (error.code === "UNSUPPORTED_MEDIA_TYPE") {
      return new ApiError({
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: "The recipe image type is not supported.",
        status: 415
      });
    }
    return new ApiError({
      code: "VALIDATION_ERROR",
      message:
        error.code === "INVALID_IMAGE_DIMENSIONS"
          ? "The recipe image dimensions are outside the allowed range."
          : "The recipe image is not a valid supported image.",
      status: 400
    });
  }
  if (error instanceof RecipeImageServiceUnavailableError) {
    return new ApiError({
      code: "SERVICE_UNAVAILABLE",
      message: "Recipe image storage is temporarily unavailable.",
      status: 503
    });
  }
  if (error instanceof RecipeProposalReplacementFailedError) {
    switch (error.metadata.errorCode) {
      case "OCR_THROTTLED":
      case "PARSER_THROTTLED":
        return new ApiError({
          code: "PROPOSAL_THROTTLED",
          message:
            "Recipe proposal creation is temporarily throttled. Please retry.",
          retryAfterSeconds: 30,
          status: 429,
          details: {
            retryAfterSeconds: 30
          }
        });
      case "OCR_TIMEOUT":
      case "PARSER_TIMEOUT":
        return new ApiError({
          code: "PROPOSAL_FAILED",
          message:
            "Recipe proposal creation timed out. Please retry.",
          retryAfterSeconds: 1,
          status: 503,
          details: {
            retryAfterSeconds: 1
          }
        });
      case "OCR_NO_TEXT":
      case "PARSER_IMAGE_UNSUPPORTED":
      case "PARSER_INPUT_TOO_LARGE":
        return new ApiError({
          code: "PROPOSAL_FAILED",
          message:
            "The image could not be used to create a recipe proposal. Try a clearer supported image.",
          status: 422
        });
      case "OCR_SERVICE_ERROR":
      case "PARSER_REFUSED":
      case "PARSER_CONTENT_FILTER":
      case "PARSER_INVALID_RESPONSE":
      case "PARSER_SERVICE_ERROR":
        return new ApiError({
          code: "PROPOSAL_FAILED",
          message:
            "Recipe proposal creation is temporarily unavailable. Please retry or continue editing manually.",
          retryAfterSeconds: 1,
          status: 503,
          details: {
            retryAfterSeconds: 1
          }
        });
    }
  }
  if (
    errorStatus(error) === 413 ||
    (isRecord(error) && error.type === "entity.too.large")
  ) {
    return new ApiError({
      code: "PAYLOAD_TOO_LARGE",
      message: "The request body is too large.",
      status: 413
    });
  }
  if (
    errorStatus(error) === 400 &&
    isRecord(error) &&
    error.type === "entity.parse.failed"
  ) {
    return new ApiError({
      code: "VALIDATION_ERROR",
      message: "The request body is not valid JSON.",
      status: 400
    });
  }

  return new ApiError({
    code: "INTERNAL_ERROR",
    message: "The request could not be completed.",
    status: 500
  });
}

export function sendApiError(
  request: Request,
  response: Response,
  error: ApiError
): void {
  const requestId = getRequestId(request);
  response.set("X-Request-Id", requestId);
  response.set("Cache-Control", "no-store");
  if (error.code === "UNAUTHENTICATED") {
    response.set("WWW-Authenticate", "Bearer");
  }
  if (error.retryAfterSeconds !== undefined) {
    response.set("Retry-After", String(error.retryAfterSeconds));
  }

  const body = safeErrorEnvelopeSchema.parse({
    error: {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details })
    },
    requestId
  });

  response.status(error.status).json(body);
}

export const safeErrorRequestHandler: ErrorRequestHandler = (
  error,
  request,
  response,
  next
) => {
  if (response.headersSent) {
    next(error);
    return;
  }

  sendApiError(request, response, translateError(error));
};
