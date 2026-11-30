import { z } from "zod";
import {
  authenticatedUserSchema,
  entraObjectIdSchema,
  principalNameSchema,
  tenantIdSchema,
  userDisplayNameSchema,
  type AuthenticatedUser
} from "./identity.js";

export const environmentVariableNames = Object.freeze({
  nodeEnvironment: "NODE_ENV",
  port: "PORT",
  deploymentEnvironment: "OCRECIPE_DEPLOYMENT_ENVIRONMENT",
  localAuthMode: "OCRECIPE_LOCAL_AUTH_MODE",
  localAuthObjectId: "OCRECIPE_LOCAL_AUTH_OBJECT_ID",
  localAuthTenantId: "OCRECIPE_LOCAL_AUTH_TENANT_ID",
  localAuthDisplayName: "OCRECIPE_LOCAL_AUTH_DISPLAY_NAME",
  localAuthPrincipalName: "OCRECIPE_LOCAL_AUTH_PRINCIPAL_NAME",
  draftRetentionDays: "DRAFT_RETENTION_DAYS",
  browsePageSize: "BROWSE_PAGE_SIZE",
  browsePageSizeMax: "BROWSE_PAGE_SIZE_MAX",
  recipeProposalTimeoutSeconds:
    "RECIPE_PROPOSAL_TIMEOUT_SECONDS",
  searchSyncMaxAttempts: "SEARCH_SYNC_MAX_ATTEMPTS",
  searchSyncWindowMinutes: "SEARCH_SYNC_WINDOW_MINUTES",
  rbacPropagationWaitMinutes: "RBAC_PROPAGATION_WAIT_MINUTES",
  deployReadinessTimeoutMinutes: "DEPLOY_READINESS_TIMEOUT_MINUTES",
  imageMaxBytes: "IMAGE_MAX_BYTES"
} as const);

export const operationalDefaults = Object.freeze({
  port: 3000,
  draftRetentionDays: 30,
  browsePageSize: 24,
  browsePageSizeMax: 100,
  recipeProposalTimeoutSeconds: 30,
  searchSyncMaxAttempts: 10,
  searchSyncWindowMinutes: 30,
  rbacPropagationWaitMinutes: 10,
  deployReadinessTimeoutMinutes: 15,
  imageMaxBytes: 10 * 1024 * 1024
} as const);

const integerSetting = (minimum: number, maximum: number, fallback: number) =>
  z.coerce.number().int().min(minimum).max(maximum).default(fallback);

interface AzureEnvironmentSignals {
  readonly OCRECIPE_DEPLOYMENT_ENVIRONMENT?: "local" | "azure" | undefined;
  readonly WEBSITE_INSTANCE_ID?: string | undefined;
  readonly WEBSITE_SITE_NAME?: string | undefined;
  readonly WEBSITE_HOSTNAME?: string | undefined;
  readonly WEBSITE_SKU?: string | undefined;
}

function isAzureEnvironment(environment: AzureEnvironmentSignals): boolean {
  return (
    environment.OCRECIPE_DEPLOYMENT_ENVIRONMENT === "azure" ||
    Boolean(environment.WEBSITE_INSTANCE_ID?.trim()) ||
    Boolean(environment.WEBSITE_SITE_NAME?.trim()) ||
    Boolean(environment.WEBSITE_HOSTNAME?.trim()) ||
    Boolean(environment.WEBSITE_SKU?.trim())
  );
}

export type LocalAuthConfig =
  | {
      readonly mode: "off";
    }
  | {
      readonly mode: "fixture";
      readonly user: AuthenticatedUser;
    };

export const runtimeEnvironmentSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: integerSetting(1, 65_535, operationalDefaults.port),
    OCRECIPE_DEPLOYMENT_ENVIRONMENT: z.enum(["local", "azure"]).optional(),
    OCRECIPE_LOCAL_AUTH_MODE: z.enum(["off", "fixture"]).default("off"),
    OCRECIPE_LOCAL_AUTH_OBJECT_ID: entraObjectIdSchema.optional(),
    OCRECIPE_LOCAL_AUTH_TENANT_ID: tenantIdSchema.optional(),
    OCRECIPE_LOCAL_AUTH_DISPLAY_NAME: userDisplayNameSchema.optional(),
    OCRECIPE_LOCAL_AUTH_PRINCIPAL_NAME: principalNameSchema.optional(),
    WEBSITE_INSTANCE_ID: z.string().trim().min(1).optional(),
    WEBSITE_SITE_NAME: z.string().trim().min(1).optional(),
    WEBSITE_HOSTNAME: z.string().trim().min(1).optional(),
    WEBSITE_SKU: z.string().trim().min(1).optional(),
    DRAFT_RETENTION_DAYS: z.coerce
      .number()
      .pipe(z.literal(operationalDefaults.draftRetentionDays))
      .default(operationalDefaults.draftRetentionDays),
    BROWSE_PAGE_SIZE: integerSetting(
      1,
      operationalDefaults.browsePageSizeMax,
      operationalDefaults.browsePageSize
    ),
    BROWSE_PAGE_SIZE_MAX: integerSetting(
      1,
      operationalDefaults.browsePageSizeMax,
      operationalDefaults.browsePageSizeMax
    ),
    RECIPE_PROPOSAL_TIMEOUT_SECONDS: integerSetting(
      1,
      operationalDefaults.recipeProposalTimeoutSeconds,
      operationalDefaults.recipeProposalTimeoutSeconds
    ),
    SEARCH_SYNC_MAX_ATTEMPTS: integerSetting(
      1,
      operationalDefaults.searchSyncMaxAttempts,
      operationalDefaults.searchSyncMaxAttempts
    ),
    SEARCH_SYNC_WINDOW_MINUTES: integerSetting(
      1,
      operationalDefaults.searchSyncWindowMinutes,
      operationalDefaults.searchSyncWindowMinutes
    ),
    RBAC_PROPAGATION_WAIT_MINUTES: integerSetting(
      1,
      operationalDefaults.rbacPropagationWaitMinutes,
      operationalDefaults.rbacPropagationWaitMinutes
    ),
    DEPLOY_READINESS_TIMEOUT_MINUTES: integerSetting(
      1,
      operationalDefaults.deployReadinessTimeoutMinutes,
      operationalDefaults.deployReadinessTimeoutMinutes
    ),
    IMAGE_MAX_BYTES: integerSetting(
      1,
      operationalDefaults.imageMaxBytes,
      operationalDefaults.imageMaxBytes
    )
  })
  .superRefine((environment, context) => {
    if (environment.OCRECIPE_LOCAL_AUTH_MODE === "fixture") {
      if (environment.NODE_ENV === "production") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Local authenticated-user injection is forbidden in production.",
          path: ["OCRECIPE_LOCAL_AUTH_MODE"]
        });
      }

      if (isAzureEnvironment(environment)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Local authenticated-user injection is forbidden in Azure.",
          path: ["OCRECIPE_LOCAL_AUTH_MODE"]
        });
      }

      const requiredFields = [
        ["OCRECIPE_LOCAL_AUTH_OBJECT_ID", "object ID"],
        ["OCRECIPE_LOCAL_AUTH_TENANT_ID", "tenant ID"],
        ["OCRECIPE_LOCAL_AUTH_DISPLAY_NAME", "display name"],
        ["OCRECIPE_LOCAL_AUTH_PRINCIPAL_NAME", "principal name"]
      ] as const;

      for (const [variable, description] of requiredFields) {
        if (environment[variable] === undefined) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message: `A local ${description} is required in fixture mode.`,
            path: [variable]
          });
        }
      }
    }

    if (environment.BROWSE_PAGE_SIZE > environment.BROWSE_PAGE_SIZE_MAX) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "must not exceed BROWSE_PAGE_SIZE_MAX",
        path: ["BROWSE_PAGE_SIZE"]
      });
    }
  })
  .transform((environment) => {
    let localAuth: LocalAuthConfig = { mode: "off" };

    if (
      environment.OCRECIPE_LOCAL_AUTH_MODE === "fixture" &&
      environment.OCRECIPE_LOCAL_AUTH_OBJECT_ID !== undefined &&
      environment.OCRECIPE_LOCAL_AUTH_TENANT_ID !== undefined &&
      environment.OCRECIPE_LOCAL_AUTH_DISPLAY_NAME !== undefined &&
      environment.OCRECIPE_LOCAL_AUTH_PRINCIPAL_NAME !== undefined
    ) {
      const user = authenticatedUserSchema.parse({
        objectId: environment.OCRECIPE_LOCAL_AUTH_OBJECT_ID,
        tenantId: environment.OCRECIPE_LOCAL_AUTH_TENANT_ID,
        displayName: environment.OCRECIPE_LOCAL_AUTH_DISPLAY_NAME,
        principalName: environment.OCRECIPE_LOCAL_AUTH_PRINCIPAL_NAME
      });
      localAuth = { mode: "fixture", user };
    }

    return {
      nodeEnvironment: environment.NODE_ENV,
      port: environment.PORT,
      runtimeHost: isAzureEnvironment(environment) ? "azure" : "local",
      localAuth,
      draftRetentionDays: environment.DRAFT_RETENTION_DAYS,
      browsePageSize: environment.BROWSE_PAGE_SIZE,
      browsePageSizeMax: environment.BROWSE_PAGE_SIZE_MAX,
      recipeProposalTimeoutSeconds:
        environment.RECIPE_PROPOSAL_TIMEOUT_SECONDS,
      searchSyncMaxAttempts: environment.SEARCH_SYNC_MAX_ATTEMPTS,
      searchSyncWindowMinutes: environment.SEARCH_SYNC_WINDOW_MINUTES,
      rbacPropagationWaitMinutes:
        environment.RBAC_PROPAGATION_WAIT_MINUTES,
      deployReadinessTimeoutMinutes:
        environment.DEPLOY_READINESS_TIMEOUT_MINUTES,
      imageMaxBytes: environment.IMAGE_MAX_BYTES
    };
  });

export type RuntimeConfig = z.output<typeof runtimeEnvironmentSchema>;

export interface RuntimeConfigurationIssue {
  readonly message: string;
  readonly variable: string;
}

export class RuntimeConfigurationError extends Error {
  readonly issues: readonly RuntimeConfigurationIssue[];

  constructor(issues: readonly RuntimeConfigurationIssue[]) {
    super("Runtime configuration validation failed.");
    this.name = "RuntimeConfigurationError";
    this.issues = Object.freeze(issues);
  }
}

export function parseRuntimeConfig(
  environment: Readonly<Record<string, string | undefined>> = {}
): RuntimeConfig {
  const result = runtimeEnvironmentSchema.safeParse(environment);

  if (!result.success) {
    throw new RuntimeConfigurationError(
      result.error.issues.map((issue) => ({
        message: issue.message,
        variable:
          issue.path.length === 0
            ? "CONFIGURATION"
            : issue.path.map(String).join(".")
      }))
    );
  }

  return result.data;
}

export function formatRuntimeConfigurationError(
  error: RuntimeConfigurationError
): string {
  return error.issues
    .map((issue) => `${issue.variable}: ${issue.message}`)
    .join("; ");
}
