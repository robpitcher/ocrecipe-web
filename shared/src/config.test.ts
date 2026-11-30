import { describe, expect, it } from "vitest";
import {
  formatRuntimeConfigurationError,
  operationalDefaults,
  parseRuntimeConfig,
  RuntimeConfigurationError
} from "./config.js";

describe("runtime configuration", () => {
  it("uses the planned operational defaults", () => {
    expect(parseRuntimeConfig({})).toEqual({
      nodeEnvironment: "development",
      runtimeHost: "local",
      localAuth: {
        mode: "off"
      },
      ...operationalDefaults
    });
  });

  it.each([
    ["BROWSE_PAGE_SIZE", 100, 101],
    ["BROWSE_PAGE_SIZE_MAX", 100, 101],
    ["RECIPE_PROPOSAL_TIMEOUT_SECONDS", 30, 31],
    ["SEARCH_SYNC_MAX_ATTEMPTS", 10, 11],
    ["SEARCH_SYNC_WINDOW_MINUTES", 30, 31],
    ["RBAC_PROPAGATION_WAIT_MINUTES", 10, 11],
    ["DEPLOY_READINESS_TIMEOUT_MINUTES", 15, 16],
    ["IMAGE_MAX_BYTES", 10 * 1024 * 1024, 10 * 1024 * 1024 + 1]
  ] as const)(
    "accepts the %s ceiling and rejects values above it",
    (variable, acceptedValue, rejectedValue) => {
      expect(() =>
        parseRuntimeConfig({ [variable]: String(acceptedValue) })
      ).not.toThrow();
      expect(() =>
        parseRuntimeConfig({ [variable]: String(rejectedValue) })
      ).toThrow(RuntimeConfigurationError);
    }
  );

  it("pins draft retention to the supported 30-day contract", () => {
    expect(
      parseRuntimeConfig({ DRAFT_RETENTION_DAYS: "30" }).draftRetentionDays
    ).toBe(30);

    for (const value of ["1", "29", "31"]) {
      expect(() =>
        parseRuntimeConfig({ DRAFT_RETENTION_DAYS: value })
      ).toThrow(RuntimeConfigurationError);
    }
  });

  it("requires browse page size to remain within the configured maximum", () => {
    expect(() =>
      parseRuntimeConfig({
        BROWSE_PAGE_SIZE: "25",
        BROWSE_PAGE_SIZE_MAX: "24"
      })
    ).toThrow(RuntimeConfigurationError);
  });

  it("reports validation failures without echoing invalid values", () => {
    const invalidValue = "tenant-sensitive-invalid-port";

    try {
      parseRuntimeConfig({ PORT: invalidValue });
      throw new Error("Expected configuration validation to fail.");
    } catch (error) {
      expect(error).toBeInstanceOf(RuntimeConfigurationError);
      expect(
        formatRuntimeConfigurationError(
          error as RuntimeConfigurationError
        )
      ).toContain("PORT");
      expect(String(error)).not.toContain(invalidValue);
    }
  });

  it.each(["development", "test"] as const)(
    "enables an explicitly configured authenticated fixture in %s",
    (nodeEnvironment) => {
      const config = parseRuntimeConfig({
        NODE_ENV: nodeEnvironment,
        OCRECIPE_LOCAL_AUTH_MODE: "fixture",
        OCRECIPE_LOCAL_AUTH_OBJECT_ID:
          "11111111-1111-4111-8111-111111111111",
        OCRECIPE_LOCAL_AUTH_TENANT_ID:
          "22222222-2222-4222-8222-222222222222",
        OCRECIPE_LOCAL_AUTH_DISPLAY_NAME: "Local Test User",
        OCRECIPE_LOCAL_AUTH_PRINCIPAL_NAME: "local.user@example.test"
      });

      expect(config.localAuth).toEqual({
        mode: "fixture",
        user: {
          objectId: "11111111-1111-4111-8111-111111111111",
          tenantId: "22222222-2222-4222-8222-222222222222",
          displayName: "Local Test User",
          principalName: "local.user@example.test"
        }
      });
    }
  );

  it.each([
    {
      label: "production",
      environment: {
        NODE_ENV: "production"
      }
    },
    {
      label: "Azure App Service",
      environment: {
        NODE_ENV: "test",
        WEBSITE_SITE_NAME: "test-recipe-app"
      }
    },
    {
      label: "explicit Azure deployment mode",
      environment: {
        NODE_ENV: "development",
        OCRECIPE_DEPLOYMENT_ENVIRONMENT: "azure"
      }
    }
  ])("rejects local authenticated-user injection in $label", ({ environment }) => {
    expect(() =>
      parseRuntimeConfig({
        ...environment,
        OCRECIPE_LOCAL_AUTH_MODE: "fixture",
        OCRECIPE_LOCAL_AUTH_OBJECT_ID:
          "11111111-1111-4111-8111-111111111111",
        OCRECIPE_LOCAL_AUTH_TENANT_ID:
          "22222222-2222-4222-8222-222222222222",
        OCRECIPE_LOCAL_AUTH_DISPLAY_NAME: "Local Test User",
        OCRECIPE_LOCAL_AUTH_PRINCIPAL_NAME: "local.user@example.test"
      })
    ).toThrow(RuntimeConfigurationError);
  });

  it("requires every authenticated fixture field when injection is enabled", () => {
    expect(() =>
      parseRuntimeConfig({
        NODE_ENV: "test",
        OCRECIPE_LOCAL_AUTH_MODE: "fixture"
      })
    ).toThrow(RuntimeConfigurationError);
  });
});
