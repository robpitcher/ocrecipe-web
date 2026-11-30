import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("Search bootstrap submits the index directly and propagates SDK failures", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ocrecipe-search-"));
  try {
    const loader = path.join(directory, "loader.mjs");
    await writeFile(loader, `
      export async function resolve(specifier, context, nextResolve) {
        const modules = {
          "@azure/identity": "export class AzureCliCredential {}",
          "node:timers/promises": "export const setTimeout = async () => {};",
          "@azure/search-documents": \`
            export class SearchIndexClient {
              constructor(endpoint, credential) {
                this.endpoint = endpoint;
                this.credential = credential;
                this.attempts = 0;
              }
              async createOrUpdateIndex(index) {
                this.attempts += 1;
                if (
                  process.env.FAIL_SEARCH &&
                  this.attempts <= Number(process.env.FAIL_COUNT || "20")
                ) {
                  throw Object.assign(new Error("Native Search failure after " + this.attempts), {
                    statusCode: Number(process.env.FAIL_SEARCH)
                  });
                }
                console.log(JSON.stringify({
                  endpoint: this.endpoint,
                  credential: this.credential.constructor.name,
                  attempts: this.attempts,
                  index
                }));
              }
            }
          \`
        };
        if (modules[specifier]) {
          return {
            url: "data:text/javascript," + encodeURIComponent(modules[specifier]),
            shortCircuit: true
          };
        }
        return nextResolve(specifier, context);
      }
    `);
    const args = [
      "--no-warnings", "--experimental-loader", loader,
      fileURLToPath(new URL("./search-bootstrap.mjs", import.meta.url)),
      "https://example.search.windows.net"
    ];
    const result = spawnSync(process.execPath, args, { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const submitted = JSON.parse(result.stdout);
    assert.equal(submitted.endpoint, "https://example.search.windows.net");
    assert.equal(submitted.credential, "AzureCliCredential");
    assert.equal(submitted.index.name, "recipes-v1");
    assert.equal(submitted.index.fields.find(field => field.key).name, "id");
    assert.equal(submitted.index.fields.find(field => field.name === "isPublic").filterable, true);
    assert.equal(submitted.index.fields.find(field => field.name === "notes").searchable, true);
    assert.equal(submitted.index.fields.find(field => field.name === "updatedAt").type, "Edm.DateTimeOffset");
    assert.equal(submitted.index.fields.find(field => field.name === "ownerObjectId").searchable, false);
    for (const status of ["403", "429", "503"]) {
      const retried = spawnSync(process.execPath, args, {
        encoding: "utf8",
        env: { ...process.env, FAIL_SEARCH: status, FAIL_COUNT: "2" }
      });
      assert.equal(retried.status, 0, retried.stderr);
      assert.equal(JSON.parse(retried.stdout).attempts, 3);
    }
    const failure = spawnSync(process.execPath, args, {
      encoding: "utf8",
      env: { ...process.env, FAIL_SEARCH: "403" }
    });
    assert.equal(failure.status, 1);
    assert.match(failure.stderr, /Native Search failure after 20\b/u);
    assert.equal(failure.stdout, "");
    const invalid = spawnSync(process.execPath, args, {
      encoding: "utf8",
      env: { ...process.env, FAIL_SEARCH: "400" }
    });
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /Native Search failure after 1\b/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
