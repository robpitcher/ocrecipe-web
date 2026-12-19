import type { Request, RequestHandler, Response } from "express";
import {
  authenticatedUserSchema,
  tenantIdSchema,
  type AuthenticatedUser,
  type RuntimeConfig
} from "@ocrecipe/shared";
import { ApiError, sendApiError } from "./api/errors.js";

const objectIdClaim =
  "http://schemas.microsoft.com/identity/claims/objectidentifier";
const tenantIdClaim =
  "http://schemas.microsoft.com/identity/claims/tenantid";
const principalNameClaims = new Set([
  "preferred_username",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn",
  "upn"
]);
const displayNameClaim = "name";
const authenticatedUsers = new WeakMap<Request, AuthenticatedUser>();

interface EasyAuthClaim {
  readonly type: string;
  readonly value: string;
}

interface EasyAuthPrincipal {
  readonly authType: string;
  readonly claims: readonly EasyAuthClaim[];
}

export class LocalAuthenticationConfigurationError extends Error {
  constructor() {
    super("Local authenticated-user injection is unavailable here.");
    this.name = "LocalAuthenticationConfigurationError";
  }
}

function assertLocalAuthenticationAllowed(config: RuntimeConfig): void {
  if (
    config.localAuth.mode === "fixture" &&
    (config.nodeEnvironment === "production" ||
      config.runtimeHost === "azure")
  ) {
    throw new LocalAuthenticationConfigurationError();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEasyAuthPrincipal(encoded: string): EasyAuthPrincipal | null {
  if (
    encoded.length === 0 ||
    encoded.length > 32_768 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      encoded
    )
  ) {
    return null;
  }

  try {
    const decoded = Buffer.from(encoded, "base64").toString("utf8");
    const value: unknown = JSON.parse(decoded);

    if (
      !isRecord(value) ||
      typeof value.auth_typ !== "string" ||
      !Array.isArray(value.claims)
    ) {
      return null;
    }

    const claims: EasyAuthClaim[] = [];
    for (const claim of value.claims) {
      if (
        !isRecord(claim) ||
        typeof claim.typ !== "string" ||
        typeof claim.val !== "string"
      ) {
        return null;
      }

      claims.push({ type: claim.typ, value: claim.val });
    }

    return {
      authType: value.auth_typ,
      claims
    };
  } catch {
    return null;
  }
}

function readSingleClaim(
  principal: EasyAuthPrincipal,
  claimType: string
): string | null {
  const values = principal.claims
    .filter((claim) => claim.type === claimType)
    .map((claim) => claim.value);

  return values.length === 1 ? (values[0] ?? null) : null;
}

function hasPrincipalName(
  principal: EasyAuthPrincipal,
  expected: string
): boolean {
  const values = principal.claims
    .filter((claim) => principalNameClaims.has(claim.type))
    .map((claim) => claim.value);

  return values.includes(expected);
}

function resolveEasyAuthUser(
  request: Request,
  expectedTenantId: string | undefined
): AuthenticatedUser | null {
  const encodedPrincipal = request.get("X-MS-CLIENT-PRINCIPAL");
  const objectId = request.get("X-MS-CLIENT-PRINCIPAL-ID");
  const principalName = request.get("X-MS-CLIENT-PRINCIPAL-NAME");

  if (
    encodedPrincipal === undefined ||
    objectId === undefined ||
    principalName === undefined
  ) {
    return null;
  }

  const principal = parseEasyAuthPrincipal(encodedPrincipal);
  if (principal === null || principal.authType !== "aad") {
    return null;
  }

  const claimObjectId = readSingleClaim(principal, objectIdClaim);
  const tenantId = readSingleClaim(principal, tenantIdClaim);
  const displayName = readSingleClaim(principal, displayNameClaim);

  if (
    claimObjectId === null ||
    claimObjectId !== objectId ||
    !hasPrincipalName(principal, principalName) ||
    tenantId === null ||
    displayName === null ||
    (expectedTenantId !== undefined && tenantId !== expectedTenantId)
  ) {
    return null;
  }

  const result = authenticatedUserSchema.safeParse({
    objectId,
    tenantId,
    displayName,
    principalName
  });

  return result.success ? result.data : null;
}

function sendUnauthenticatedResponse(
  request: Request,
  response: Response
): void {
  sendApiError(
    request,
    response,
    new ApiError({
      code: "UNAUTHENTICATED",
      message: "Authentication is required.",
      status: 401
    })
  );
}

export function createAuthenticationMiddleware(
  config: RuntimeConfig,
  expectedTenantId?: string
): RequestHandler {
  assertLocalAuthenticationAllowed(config);
  const parsedExpectedTenantId =
    expectedTenantId === undefined
      ? undefined
      : tenantIdSchema.parse(expectedTenantId);

  return (request, response, next) => {
    const user =
      config.localAuth.mode === "fixture"
        ? config.localAuth.user
        : resolveEasyAuthUser(request, parsedExpectedTenantId);

    if (
      user === null ||
      (parsedExpectedTenantId !== undefined &&
        user.tenantId !== parsedExpectedTenantId)
    ) {
      sendUnauthenticatedResponse(request, response);
      return;
    }

    authenticatedUsers.set(request, user);
    next();
  };
}

export function createOptionalAuthenticationMiddleware(
  config: RuntimeConfig,
  expectedTenantId?: string
): RequestHandler {
  assertLocalAuthenticationAllowed(config);
  const parsedExpectedTenantId =
    expectedTenantId === undefined
      ? undefined
      : tenantIdSchema.parse(expectedTenantId);

  return (request, _response, next) => {
    const user =
      config.localAuth.mode === "fixture"
        ? config.localAuth.user
        : resolveEasyAuthUser(request, parsedExpectedTenantId);
    if (
      user !== null &&
      (parsedExpectedTenantId === undefined ||
        user.tenantId === parsedExpectedTenantId)
    ) {
      authenticatedUsers.set(request, user);
    }
    next();
  };
}

export function getOptionalAuthenticatedUser(
  request: Request
): AuthenticatedUser | undefined {
  const value = authenticatedUsers.get(request);
  if (value === undefined) {
    return undefined;
  }
  const result = authenticatedUserSchema.safeParse(value);
  if (!result.success) {
    throw new Error("Authenticated request context is invalid.");
  }
  return result.data;
}

export function getAuthenticatedUser(request: Request): AuthenticatedUser {
  const user = getOptionalAuthenticatedUser(request);
  if (user === undefined) {
    throw new Error("Authenticated request context is missing.");
  }
  return user;
}
