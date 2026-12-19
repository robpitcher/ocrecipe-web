import { randomUUID } from "node:crypto";
import type { Request, RequestHandler } from "express";

const requestIds = new WeakMap<Request, string>();

export const requestIdMiddleware: RequestHandler = (
  request,
  response,
  next
) => {
  const requestId = randomUUID();
  requestIds.set(request, requestId);
  response.set("X-Request-Id", requestId);
  next();
};

export function getRequestId(request: Request): string {
  const requestId = requestIds.get(request);
  if (requestId === undefined) {
    const generated = randomUUID();
    requestIds.set(request, generated);
    return generated;
  }

  return requestId;
}
