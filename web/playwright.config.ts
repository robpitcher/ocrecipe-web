import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: fileURLToPath(new URL("./e2e/", import.meta.url)),
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI === "true" ? 1 : 0,
  reporter: "line",
  use: {
    baseURL: "http://127.0.0.1:5173",
    trace: "retain-on-failure"
  },
  webServer: {
    command: "npm --prefix .. run dev:e2e",
    url: "http://127.0.0.1:5173/api/auth/session",
    reuseExistingServer: false,
    timeout: 120_000
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(executablePath === undefined
          ? {}
          : {
              launchOptions: {
                executablePath
              }
            })
      }
    }
  ]
});
