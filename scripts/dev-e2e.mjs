import { runNpm, runNpmSync } from "./process.mjs";

const webUrl = "http://127.0.0.1:5173";
const readyUrl = `${webUrl}/`;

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
  const children = [
    runNpm(["run", "dev", "--workspace", "@ocrecipe/server"], {
      env: fixtureEnvironment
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
    ])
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

  const waitForFixtureApi = async () => {
    const deadline = Date.now() + 60_000;

    while (!stopping && Date.now() < deadline) {
      try {
        const response = await fetch(`${webUrl}/api/auth/session`, {
          signal: AbortSignal.timeout(2_000)
        });
        if (response.ok) {
          console.log(`OCRECIPE_READY: ${readyUrl}`);
          return;
        }
      } catch {
        // The server or proxy can be starting before the next attempt.
      }

      await new Promise((resolve) => setTimeout(resolve, 100));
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
