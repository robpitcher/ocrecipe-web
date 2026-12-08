import {
  formatRuntimeConfigurationError,
  parseRuntimeConfig,
  RuntimeConfigurationError
} from "@ocrecipe/shared";
import { createLocalApp } from "./app.js";

try {
  const config = parseRuntimeConfig(process.env);
  const app = createLocalApp(config);
  const server = app.listen(config.port, "127.0.0.1", () => {
    console.info(
      `Local recipe simulation listening on http://127.0.0.1:${config.port}.`
    );
    console.info(
      "Uploads return a fixed sample, not AI extraction. All recipes and images are in memory and reset on server restart."
    );
  });

  process.once("SIGINT", () => server.close());
  process.once("SIGTERM", () => server.close());
} catch (error: unknown) {
  console.error(
    error instanceof RuntimeConfigurationError
      ? `Local simulation configuration is invalid: ${formatRuntimeConfigurationError(error)}`
      : error
  );
  process.exitCode = 1;
}
