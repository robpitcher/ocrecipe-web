import { z } from "zod";

export const entraObjectIdSchema = z.string().uuid();
export const tenantIdSchema = z.string().uuid();

export const userDisplayNameSchema = z.string().trim().min(1).max(256);
export const principalNameSchema = z.string().trim().min(1).max(512);

export const authenticatedUserSchema = z
  .object({
    objectId: entraObjectIdSchema,
    tenantId: tenantIdSchema,
    displayName: userDisplayNameSchema,
    principalName: principalNameSchema
  })
  .strict();

export type AuthenticatedUser = z.infer<typeof authenticatedUserSchema>;

export const clientAuthenticatedUserSchema = z
  .object({
    objectId: entraObjectIdSchema,
    displayName: userDisplayNameSchema
  })
  .strict();

export type ClientAuthenticatedUser = z.infer<
  typeof clientAuthenticatedUserSchema
>;
