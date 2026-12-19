import { runNpmSync } from "./process.mjs";

const workspaces = ["@ocrecipe/shared", "@ocrecipe/web", "@ocrecipe/server"];

for (const workspace of workspaces) {
  const result = runNpmSync(["run", "build", "--workspace", workspace]);

  if (result.error) {
    console.error(`Unable to start the ${workspace} build process.`);
    process.exitCode = 1;
    break;
  }

  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    break;
  }
}
