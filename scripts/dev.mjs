import { runNpm, runNpmSync } from "./process.mjs";

const sharedBuild = runNpmSync([
  "run",
  "build",
  "--workspace",
  "@ocrecipe/shared"
]);

if (sharedBuild.status !== 0 || sharedBuild.error) {
  process.exitCode = sharedBuild.status ?? 1;
} else {
  const children = [
    runNpm(["run", "dev", "--workspace", "@ocrecipe/server"]),
    runNpm(["run", "dev", "--workspace", "@ocrecipe/web"])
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
}
