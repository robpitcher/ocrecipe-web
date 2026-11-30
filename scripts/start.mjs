import { accessSync, constants } from "node:fs";

const serverEntry = new URL("../server/dist/index.js", import.meta.url);
const webEntry = new URL("../web/dist/index.html", import.meta.url);

try {
  accessSync(serverEntry, constants.R_OK);
  accessSync(webEntry, constants.R_OK);
} catch {
  console.error("The production build is missing. Run `npm run build` first.");
  process.exitCode = 1;
}

if (process.exitCode === undefined) {
  process.env.NODE_ENV ??= "production";
  await import(serverEntry.href);
}
