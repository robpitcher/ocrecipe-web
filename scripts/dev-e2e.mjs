import { runNpm, runNpmSync } from "./process.mjs";

const webUrl = "http://127.0.0.1:5173";
const readyUrl = `${webUrl}/`;
const apiSessionUrl = "http://127.0.0.1:3000/api/auth/session";

const sharedBuild = runNpmSync([
  "run",
  "build",
  "--workspace",
  "@ocrecipe/shared"
]);

if (sharedBuild.status !== 0 || sharedBuild.error) {
  process.exitCode = sharedBuild.status ?? 1;
} else {
  const fixtureEnvironment = {
    ...process.env,
    NODE_ENV: "test",
    PORT: "3000",
    OCRECIPE_LOCAL_AUTH_MODE: "fixture",
    OCRECIPE_LOCAL_AUTH_OBJECT_ID:
      "11111111-1111-4111-8111-111111111111",
    OCRECIPE_LOCAL_AUTH_TENANT_ID:
      "22222222-2222-4222-8222-222222222222",
    OCRECIPE_LOCAL_AUTH_DISPLAY_NAME: "E2E Local Fixture",
    OCRECIPE_LOCAL_AUTH_PRINCIPAL_NAME: "e2e.fixture@example.test"
  };
  // Child processes can hang during startup on Windows when they inherit a
  // piped (non-TTY) stdin, such as the one Playwright's webServer provides.
  const childStdio = [
    process.stdin.isTTY ? "inherit" : "ignore",
    "inherit",
    "inherit"
  ];
  const children = [
    runNpm(["run", "dev:local", "--workspace", "@ocrecipe/server"], {
      env: fixtureEnvironment,
      stdio: childStdio
    }),
    runNpm([
      "run",
      "dev",
      "--workspace",
      "@ocrecipe/web",
      "--",
      "--host",
      "127.0.0.1",
      "--port",
      "5173",
      "--strictPort"
    ], {
      stdio: childStdio
    })
  ];
  let stopping = false;

  const stopChildren = (signal) => {
    if (stopping) {
      return;
    }

    stopping = true;
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill(signal);
      }
    }
  };

  process.once("SIGINT", () => stopChildren("SIGINT"));
  process.once("SIGTERM", () => stopChildren("SIGTERM"));

  for (const child of children) {
    child.once("exit", (code) => {
      if (!stopping) {
        stopChildren("SIGTERM");
        process.exitCode = code ?? 1;
      }
    });
  }

  const waitForUrl = async (url, deadline) => {
    while (!stopping && Date.now() < deadline) {
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(2_000)
        });
        if (response.ok) {
          return true;
        }
      } catch {
        // The server can still be starting before the next attempt.
      }

      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    return false;
  };

  const waitForFixtureApi = async () => {
    const deadline = Date.now() + 120_000;

    // Poll the API directly first so Vite does not log proxy errors while
    // the server is still compiling, then confirm the proxied path works.
    if (
      (await waitForUrl(apiSessionUrl, deadline)) &&
      (await waitForUrl(`${webUrl}/api/auth/session`, deadline))
    ) {
      console.log(`OCRECIPE_READY: ${readyUrl}`);
      return;
    }

    if (!stopping) {
      throw new Error("Timed out waiting for the fixture API to become ready.");
    }
  };

  waitForFixtureApi().catch((error) => {
    console.error(error);
    process.exitCode = 1;
    stopChildren("SIGTERM");
  });
}
