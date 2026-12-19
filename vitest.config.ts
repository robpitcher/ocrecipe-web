import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@ocrecipe/shared": fileURLToPath(
        new URL("./shared/src/index.ts", import.meta.url)
      )
    }
  },
  test: {
    clearMocks: true,
    restoreMocks: true,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: [
            "server/src/**/*.test.ts",
            "shared/src/**/*.test.ts"
          ]
        }
      },
      {
        extends: true,
        test: {
          name: "web-jsdom",
          environment: "jsdom",
          include: [
            "web/src/**/*.test.ts",
            "web/src/**/*.test.tsx"
          ],
          setupFiles: ["web/src/test/setup.ts"]
        }
      }
    ]
  }
});
