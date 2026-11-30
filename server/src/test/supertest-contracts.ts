import { expect } from "vitest";
import type { Response } from "supertest";
import {
  clientAuthenticatedUserSchema,
  safeErrorEnvelopeSchema,
  type AuthenticatedUser
} from "@ocrecipe/shared";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function expectUnauthenticatedContract(response: Response): void {
  expect(response.status).toBe(401);
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.headers["www-authenticate"]).toBe("Bearer");

  const result = safeErrorEnvelopeSchema.safeParse(response.body);
  expect(result.success).toBe(true);
  if (result.success) {
    expect(result.data.error).toEqual({
      code: "UNAUTHENTICATED",
      message: "Authentication is required."
    });
  }
}

export function expectAuthenticatedSessionContract(
  response: Response,
  user: AuthenticatedUser
): void {
  const body = response.body as unknown;

  expect(response.status).toBe(200);
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(
    isRecord(body) &&
      clientAuthenticatedUserSchema.safeParse(body.user).success
  ).toBe(true);
  expect(body).toEqual({
    user: {
      objectId: user.objectId,
      displayName: user.displayName
    }
  });
}
