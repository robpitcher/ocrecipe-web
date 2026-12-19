import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const workflowFiles = {
  application: path.join(
    projectRoot,
    ".github",
    "workflows",
    "deploy-azure-application.yml"
  ),
  infrastructure: path.join(
    projectRoot,
    ".github",
    "workflows",
    "deploy-azure-infrastructure.yml"
  )
};

function extractPaths(contents) {
  const lines = contents.split(/\r?\n/u);
  const paths = [];
  const pathsIndex = lines.findIndex(
    (line) => line === "    paths:"
  );
  assert.notEqual(pathsIndex, -1, "workflow must define a push paths filter");
  for (const line of lines.slice(pathsIndex + 1)) {
    if (line === "" || line.startsWith("      - ")) {
      const match = /^ {6}- ["'](.+)["']$/u.exec(line);
      if (match) paths.push(match[1]);
      continue;
    }
    if (paths.length > 0) break;
  }
  assert.ok(paths.length > 0, "workflow paths filter must not be empty");
  return paths;
}

function matches(pattern, file) {
  if (pattern.endsWith("/**")) {
    const prefix = pattern.slice(0, -3);
    return file === prefix || file.startsWith(`${prefix}/`);
  }
  assert.ok(
    !pattern.includes("*"),
    `Unsupported workflow path pattern ${pattern}`
  );
  return pattern === file;
}

test("dependency review checks every supported dependency scope", async () => {
  const contents = await readFile(
    path.join(projectRoot, ".github", "workflows", "dependency-review.yml"),
    "utf8"
  );
  assert.match(contents, /^\s+fail-on-scopes: runtime, development, unknown$/mu);
});

async function selectedWorkflows(file) {
  const selected = [];
  for (const [name, workflowFile] of Object.entries(workflowFiles)) {
    const contents = await readFile(workflowFile, "utf8");
    if (extractPaths(contents).some((pattern) => matches(pattern, file))) {
      selected.push(name);
    }
  }
  return selected;
}

test("workflow paths select isolated and shared deployment changes", async () => {
  assert.deepEqual(
    await selectedWorkflows("web/src/App.tsx"),
    ["application"]
  );
  assert.deepEqual(
    await selectedWorkflows("infra/main.bicep"),
    ["infrastructure"]
  );
  assert.deepEqual(
    await selectedWorkflows("scripts/process.mjs"),
    ["application"]
  );
  assert.deepEqual(
    await selectedWorkflows("tsconfig.base.json"),
    ["application"]
  );
  assert.deepEqual(
    await selectedWorkflows("scripts/search-bootstrap.mjs"),
    ["infrastructure"]
  );
  assert.deepEqual(
    await selectedWorkflows("package.json"),
    ["application", "infrastructure"]
  );
  assert.deepEqual(
    await selectedWorkflows("scripts/azure/search-schema.mjs"),
    ["infrastructure"]
  );
  assert.deepEqual(
    await selectedWorkflows("scripts/bootstrap-azure.sh"),
    []
  );
  assert.deepEqual(
    await selectedWorkflows("README.md"),
    []
  );
});

test("workflows expose manual dispatch and use the main branch", async () => {
  for (const workflowFile of Object.values(workflowFiles)) {
    const contents = await readFile(workflowFile, "utf8");
    assert.match(contents, /^\s{2}push:$/mu);
    assert.match(contents, /^\s{6}- main$/mu);
    assert.match(contents, /^\s{2}workflow_dispatch:$/mu);
  }
});

test("workflows use OIDC and direct Azure deployment commands", async () => {
  for (const [name, workflowFile] of Object.entries(workflowFiles)) {
    const contents = await readFile(workflowFile, "utf8");
    assert.match(contents, /^\s{2}id-token: write$/mu);
    assert.match(
      contents,
      /environment:\n\s+name: dev/u
    );
    assert.doesNotMatch(contents, /concurrency:|timeout-minutes:|deploy:azure|vars\.AZURE_GITHUB_ENVIRONMENT/u);
    assert.match(contents, /uses: azure\/login@v2/u);
    assert.match(contents, /client-id: \$\{\{ secrets\.AZURE_CLIENT_ID \}\}/u);
    assert.match(contents, /AZURE_RESOURCE_GROUP: \$\{\{ vars\.AZURE_RESOURCE_GROUP \}\}/u);
    assert.match(contents, /OCRECIPE_ENVIRONMENT: \$\{\{ vars\.OCRECIPE_ENVIRONMENT \}\}/u);
    assert.match(contents, /OCRECIPE_RESOURCE_SUFFIX: \$\{\{ vars\.OCRECIPE_RESOURCE_SUFFIX \}\}/u);
    assert.match(contents, /--resource-group "\$AZURE_RESOURCE_GROUP"/u);
    assert.match(
      contents,
      name === "infrastructure" ? /az deployment group create/u : /az webapp deploy/u
    );
    assert.doesNotMatch(contents, /--dry-run/u);
    assert.doesNotMatch(contents, /client-secret:/u);
  }

  const infrastructure = await readFile(workflowFiles.infrastructure, "utf8");
  assert.match(infrastructure, /AZURE_DEPLOYER_PRINCIPAL_ID: \$\{\{ secrets\.AZURE_DEPLOYER_PRINCIPAL_ID \}\}/u);
  assert.match(infrastructure, /OCRECIPE_ENTRA_CLIENT_ID: \$\{\{ secrets\.OCRECIPE_ENTRA_CLIENT_ID \}\}/u);
  assert.doesNotMatch(infrastructure, /vars\.(?:AZURE_DEPLOYER_PRINCIPAL_ID|OCRECIPE_ENTRA_CLIENT_ID)/u);
});

test("deployment commands use the configured variables consistently", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ocrecipe-workflow-"));
  try {
    const log = path.join(directory, "command-args");
    const shim = `#!/bin/sh
printf '%s\\0' "$@" > "$COMMAND_LOG"
`;
    for (const command of ["az", "node"]) {
      await writeFile(path.join(directory, command), shim, { mode: 0o755 });
    }
    const env = {
      ...process.env,
      PATH: `${directory}${path.delimiter}${process.env.PATH}`,
      COMMAND_LOG: log,
      AZURE_RESOURCE_GROUP: "rg-configured-dev",
      OCRECIPE_ENVIRONMENT: "dev",
      OCRECIPE_RESOURCE_SUFFIX: "0123456789ab",
      AZURE_DEPLOYER_PRINCIPAL_ID: "deployer",
      OCRECIPE_ENTRA_CLIENT_ID: "entra"
    };
    const infrastructure = await readFile(workflowFiles.infrastructure, "utf8");
    const application = await readFile(workflowFiles.application, "utf8");
    const runStep = async (contents, name) => {
      const step = new RegExp(
        `- name: ${name}\\n[\\s\\S]*?\\n\\s+run: >-\\n((?:\\s{10}[^\\n]+\\n)+)`,
        "u"
      ).exec(contents);
      assert.ok(step, `Missing folded command for ${name}`);
      const command = step[1].trim().replace(/\s*\n\s*/gu, " ");
      execFileSync("bash", ["-e", "-o", "pipefail", "-c", command], {
        cwd: directory,
        env,
        stdio: "pipe"
      });
      return (await readFile(log, "utf8")).split("\0").filter(Boolean);
    };

    const deploy = await runStep(infrastructure, "Deploy infrastructure");
    assert.deepEqual(deploy.slice(0, 3), ["deployment", "group", "create"]);
    assert.equal(deploy[deploy.indexOf("--resource-group") + 1], "rg-configured-dev");
    assert.equal(deploy[deploy.indexOf("--parameters") + 1], "infra/main.dev.bicepparam");
    assert.ok(!deploy.includes("deployer") && !deploy.includes("entra"));

    const search = await runStep(infrastructure, "Create or update Search index");
    assert.deepEqual(search, [
      "scripts/search-bootstrap.mjs",
      "https://srch-ocrecipe-dev-0123456789ab.search.windows.net"
    ]);

    const webapp = await runStep(application, "Deploy application");
    assert.deepEqual(webapp.slice(0, 2), ["webapp", "deploy"]);
    assert.equal(webapp[webapp.indexOf("--resource-group") + 1], "rg-configured-dev");
    assert.equal(webapp[webapp.indexOf("--name") + 1], "app-ocrecipe-dev-0123456789ab");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("application ZIP includes built workspaces and resolves the shared workspace", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ocrecipe-package-"));
  try {
    const files = {
      "package.json": '{"type":"module"}',
      "package-lock.json": "{}",
      "scripts/package.json": "{}",
      "scripts/start.mjs": 'await import("../server/dist/index.js");',
      "server/package.json": '{"type":"module"}',
      "server/dist/index.js": 'import { value } from "@ocrecipe/shared"; console.log(value);',
      "shared/package.json": '{"type":"module","exports":"./dist/index.js"}',
      "shared/dist/index.js": 'export const value = "packaged-shared";',
      "web/package.json": "{}",
      "web/dist/index.html": "<main>Built web app</main>",
      "node_modules/runtime-dependency/package.json": '{"name":"runtime-dependency"}'
    };
    for (const [name, contents] of Object.entries(files)) {
      const target = path.join(directory, name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, contents);
    }
    await mkdir(path.join(directory, "node_modules", "@ocrecipe"), { recursive: true });
    await symlink("../../shared", path.join(directory, "node_modules", "@ocrecipe", "shared"));
    const workflow = await readFile(workflowFiles.application, "utf8");
    const recipe = /- name: Package application\n\s+run: >-\n([\s\S]+?)\n\s+- uses:/u.exec(workflow)[1];
    execFileSync("bash", ["-c", recipe.trim().replace(/\s*\n\s*/gu, " ")], {
      cwd: directory,
      stdio: "pipe"
    });
    const unpacked = path.join(directory, "unpacked");
    execFileSync("unzip", ["-q", path.join(directory, "application.zip"), "-d", unpacked]);
    assert.equal(
      execFileSync(process.execPath, ["scripts/start.mjs"], {
        cwd: unpacked,
        encoding: "utf8"
      }).trim(),
      "packaged-shared"
    );
    assert.equal(await readFile(path.join(unpacked, "web/dist/index.html"), "utf8"), files["web/dist/index.html"]);
    assert.equal(
      await readFile(path.join(unpacked, "node_modules/runtime-dependency/package.json"), "utf8"),
      files["node_modules/runtime-dependency/package.json"]
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
