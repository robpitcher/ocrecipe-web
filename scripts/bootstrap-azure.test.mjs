import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("bootstrap configures identities, infrastructure, and GitHub with direct commands", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ocrecipe-bootstrap-"));
  try {
    const log = path.join(directory, "commands.jsonl");
    const shim = `#!/usr/bin/env node
      const fs = require("node:fs");
      const tool = require("node:path").basename(process.argv[1]);
      const args = process.argv.slice(2);
      const command = args.slice(0, 3).join(" ");
      const input = tool === "gh" && args.slice(0, 2).join(" ") === "secret set"
        ? fs.readFileSync(0, "utf8") : null;
      const parameters = command === "deployment group create" ? {
        environment: process.env.OCRECIPE_ENVIRONMENT,
        suffix: process.env.OCRECIPE_RESOURCE_SUFFIX,
        entraClientId: process.env.OCRECIPE_ENTRA_CLIENT_ID,
        deployerPrincipalId: process.env.AZURE_DEPLOYER_PRINCIPAL_ID
      } : null;
      fs.appendFileSync(process.env.COMMAND_LOG, JSON.stringify({tool, args, input, parameters}) + "\\n");
      if (process.env.FAIL_DEPLOY && args.slice(0, 3).join(" ") === "deployment group create") {
        console.error("Native Azure deployment failure");
        process.exit(23);
      }
      if (process.env.FAIL_APP_LOOKUP && command === "ad app list") {
        console.error("Native Graph lookup failure");
        process.exit(24);
      }
      if (tool === "gh" && args[0] === "api" &&
          args[1] === "repos/example/ocrecipe/actions/oidc/customization/sub") {
        if (process.env.FAIL_OIDC_LOOKUP) {
          console.error("Native GitHub OIDC lookup failure");
          process.exit(26);
        }
        console.log(process.env.OIDC_SUBJECT_PREFIX || "");
        process.exit(0);
      }
      if (
        (process.env.EXISTING_APP && command === "ad app create") ||
        (process.env.EXISTING_SP && command === "ad sp create") ||
        (process.env.EXISTING_FEDERATION &&
          args.slice(0, 4).join(" ") === "ad app federated-credential create")
      ) {
        console.error("Duplicate create attempted");
        process.exit(25);
      }
      const federationCommand = args.slice(0, 4).join(" ");
      if (federationCommand === "ad app federated-credential list") {
        if (process.env.EXISTING_FEDERATION) console.log("runtime-credential");
        process.exit(0);
      }
      if (federationCommand === "ad app federated-credential show") {
        console.log(process.env.CONFLICTING_FEDERATION ? "false" : "true");
        process.exit(0);
      }
      const value = {
        "repo view --json": "example/ocrecipe",
        "account show --query": process.env.EMPTY_ACCOUNT ? "" :
          args.includes("tenantId") ? "TENANT" : "SUBSCRIPTION",
        "identity create --resource-group": args.some(arg => arg.startsWith("id-deploy-ocrecipe-"))
          ? "deployment-principal" : "runtime-principal",
        "identity show --resource-group": "deployment-client",
        "ad app create": "entra-client",
        "ad app list": process.env.MULTIPLE_APPS ? "first-client\\nsecond-client" :
          process.env.EXISTING_APP ? "existing-entra-client" : "",
        "ad sp list": process.env.EXISTING_SP ? "existing-service-principal" : ""
      }[command];
      if (value) console.log(value);
    `;
    for (const tool of ["az", "gh"]) {
      await writeFile(path.join(directory, tool), shim, { mode: 0o755 });
    }
    const env = {
      ...process.env,
      PATH: `${directory}${path.delimiter}${process.env.PATH}`,
      COMMAND_LOG: log
    };
    const script = fileURLToPath(new URL("./bootstrap-azure.sh", import.meta.url));
    const infra = path.join(directory, "infra");
    const parameterFile = path.join(infra, "main.dev.bicepparam");
    const parameterTemplate = await readFile(
      new URL("../infra/main.dev.bicepparam", import.meta.url),
      "utf8"
    );
    await mkdir(infra);
    for (const { name, group, subjectPrefix } of [
      { name: "dev", group: "rg-ocrecipe-dev" },
      {
        name: "dev",
        group: "rg-ocrecipe-dev",
        subjectPrefix: "repo:example@13648061/ocrecipe@1471126227"
      },
      { name: "staging", group: "rg-custom-stage" }
    ]) {
      await writeFile(log, "");
      await writeFile(parameterFile, parameterTemplate
        .replace(/^var resourceGroupName = '[^']+'$/mu,
          `var resourceGroupName = '${group}' // Deployment target`)
        .replace(/^var deploymentEnvironment = '[^']+'$/mu,
          `var deploymentEnvironment = '${name}'`));
      const suffix = createHash("sha256")
        .update(`subscription|tenant|${name}`).digest("hex").slice(0, 12);
      const result = spawnSync("bash", [script], {
        env: { ...env, OIDC_SUBJECT_PREFIX: subjectPrefix ?? "" },
        cwd: directory,
        encoding: "utf8"
      });
      assert.equal(result.status, 0, result.stderr);
      const commands = (await readFile(log, "utf8")).trim().split("\n").map(JSON.parse);
      const args = commands.map(command => command.args);
      const groupCreate = args.find(command => command.slice(0, 2).join(" ") === "group create");
      assert.equal(groupCreate[groupCreate.indexOf("--name") + 1], group);
      const deployment = commands.find(command => command.args.slice(0, 3).join(" ") === "deployment group create");
      assert.equal(deployment.args[deployment.args.indexOf("--resource-group") + 1], group);
      assert.equal(deployment.args[deployment.args.indexOf("--parameters") + 1], "infra/main.dev.bicepparam");
      assert.deepEqual(deployment.parameters, {
        environment: name,
        suffix,
        entraClientId: "entra-client",
        deployerPrincipalId: "deployment-principal"
      });
      const app = args.find(command => command.slice(0, 3).join(" ") === "ad app create");
      assert.ok(app.includes(`https://app-ocrecipe-${name}-${suffix}.azurewebsites.net/.auth/login/aad/callback`));
      const federation = args.find(command => command.slice(0, 4).join(" ") === "ad app federated-credential create");
      assert.deepEqual(JSON.parse(federation[federation.indexOf("--parameters") + 1]), {
        name: "runtime",
        issuer: "https://login.microsoftonline.com/TENANT/v2.0",
        subject: "runtime-principal",
        audiences: ["api://AzureADTokenExchange"]
      });
      const githubFederation = args.find(command => command.slice(0, 3).join(" ") === "identity federated-credential create");
      assert.equal(githubFederation[githubFederation.indexOf("--subject") + 1],
        `${subjectPrefix ?? "repo:example/ocrecipe"}:environment:${name}`);
      assert.ok(args.some(command => command.includes(`repos/example/ocrecipe/environments/${name}`)));
      const environmentSettings = commands.filter(command =>
        command.tool === "gh" && command.args.includes("--env")
      );
      assert.equal(environmentSettings.length, 8);
      for (const { args: setting } of environmentSettings) {
        assert.equal(setting[setting.indexOf("--env") + 1], name);
      }
      const variables = environmentSettings.filter(command => command.args[0] === "variable");
      assert.deepEqual(Object.fromEntries(variables.map(({ args: setting }) =>
        [setting[2], setting[setting.indexOf("--body") + 1]]
      )), {
        AZURE_RESOURCE_GROUP: group,
        OCRECIPE_ENVIRONMENT: name,
        OCRECIPE_RESOURCE_SUFFIX: suffix
      });
      const secrets = environmentSettings.filter(command => command.args[0] === "secret");
      assert.deepEqual(Object.fromEntries(secrets.map(({ args: setting, input }) =>
        [setting[2], input]
      )), {
        AZURE_CLIENT_ID: "deployment-client",
        AZURE_TENANT_ID: "TENANT",
        AZURE_SUBSCRIPTION_ID: "SUBSCRIPTION",
        AZURE_DEPLOYER_PRINCIPAL_ID: "deployment-principal",
        OCRECIPE_ENTRA_CLIENT_ID: "entra-client"
      });
      assert.ok(secrets.every(({ args: setting }) => !setting.includes("--body")));
      assert.ok(!args.some(command => command.includes("AZURE_GITHUB_ENVIRONMENT")));
    }

    for (const existingDependencies of [false, true]) {
      await writeFile(log, "");
      const reuse = spawnSync("bash", [script], {
        env: {
          ...env,
          EXISTING_APP: "1",
          ...(existingDependencies ? { EXISTING_SP: "1", EXISTING_FEDERATION: "1" } : {})
        },
        cwd: directory,
        encoding: "utf8"
      });
      assert.equal(reuse.status, 0, reuse.stderr);
      assert.match(reuse.stderr, /Warning: Existing app registration ocrecipe staging found; proceeding with it/u);
      const commands = (await readFile(log, "utf8")).trim().split("\n").map(JSON.parse);
      const appLookup = commands.find(({ args }) => args.slice(0, 3).join(" ") === "ad app list");
      assert.equal(appLookup.args[appLookup.args.indexOf("--filter") + 1], "displayName eq 'ocrecipe staging'");
      assert.ok(!commands.some(({ args }) => args.slice(0, 3).join(" ") === "ad app create"));
      assert.equal(commands.some(({ args }) => args.slice(0, 3).join(" ") === "ad sp create"), !existingDependencies);
      assert.equal(commands.some(({ args }) => args.slice(0, 4).join(" ") === "ad app federated-credential create"), !existingDependencies);
      const deployment = commands.find(({ args }) => args.slice(0, 3).join(" ") === "deployment group create");
      assert.equal(deployment.parameters.entraClientId, "existing-entra-client");
      const secret = commands.find(({ args }) => args.slice(0, 3).join(" ") === "secret set OCRECIPE_ENTRA_CLIENT_ID");
      assert.equal(secret.input, "existing-entra-client");
      if (existingDependencies) {
        const federation = commands.find(({ args }) => args.slice(0, 4).join(" ") === "ad app federated-credential show");
        assert.equal(federation.args[federation.args.indexOf("--federated-credential-id") + 1], "runtime-credential");
        assert.match(federation.args[federation.args.indexOf("--query") + 1], /subject == 'runtime-principal'/u);
      }
    }

    for (const scenario of [
      { env: { FAIL_OIDC_LOOKUP: "1" }, status: 26, message: /Native GitHub OIDC lookup failure/u },
      { env: { MULTIPLE_APPS: "1" }, status: 1, message: /Multiple app registrations/u },
      { env: { FAIL_APP_LOOKUP: "1" }, status: 24, message: /Native Graph lookup failure/u },
      {
        env: { EXISTING_APP: "1", EXISTING_SP: "1", EXISTING_FEDERATION: "1", CONFLICTING_FEDERATION: "1" },
        status: 1,
        message: /Existing runtime federation differs/u
      }
    ]) {
      await writeFile(log, "");
      const failure = spawnSync("bash", [script], {
        env: { ...env, ...scenario.env },
        cwd: directory,
        encoding: "utf8"
      });
      assert.equal(failure.status, scenario.status, failure.stderr);
      assert.match(failure.stderr, scenario.message);
      const commands = (await readFile(log, "utf8")).trim().split("\n").map(JSON.parse);
      assert.ok(!commands.some(({ args }) => args.slice(0, 3).join(" ") === "ad app create"));
      assert.ok(!commands.some(({ args }) => args.slice(0, 3).join(" ") === "deployment group create"));
      assert.ok(!commands.some(({ tool, args }) => tool === "gh" && args[0] === "secret"));
      if (scenario.env.FAIL_OIDC_LOOKUP) {
        assert.ok(commands.every(({ tool }) => tool === "gh"));
      }
    }

    for (const parameters of [["example-rg"], ["example-rg", "dev"]]) {
      await writeFile(log, "");
      const invalid = spawnSync("bash", [script, ...parameters], {
        env, cwd: directory, encoding: "utf8"
      });
      assert.equal(invalid.status, 2);
      assert.match(invalid.stderr, /Usage: bootstrap-azure\.sh/u);
      assert.equal(await readFile(log, "utf8"), "");
    }

    for (const contents of [
      "var deploymentEnvironment = 'dev'\n",
      "var resourceGroupName = 'rg-dev'\nvar deploymentEnvironment = 'DEV'\n",
      "var resourceGroupName = 'rg-dev.'\nvar deploymentEnvironment = 'dev'\n",
      "var resourceGroupName = 'rg-dev'\nvar resourceGroupName = 'rg-other'\nvar deploymentEnvironment = 'dev'\n"
    ]) {
      await writeFile(parameterFile, contents);
      await writeFile(log, "");
      const invalid = spawnSync("bash", [script], { env, cwd: directory, encoding: "utf8" });
      assert.equal(invalid.status, 2);
      assert.match(invalid.stderr, /Expected one valid resourceGroupName and deploymentEnvironment literal/u);
      assert.equal(await readFile(log, "utf8"), "");
    }

    await writeFile(parameterFile, "var resourceGroupName = 'rg-dev'\nvar deploymentEnvironment = 'dev'\n");
    await writeFile(log, "");
    const accountFailure = spawnSync("bash", [script], {
      env: { ...env, EMPTY_ACCOUNT: "1" },
      cwd: directory,
      encoding: "utf8"
    });
    assert.equal(accountFailure.status, 1);
    assert.match(accountFailure.stderr, /Azure account must have a subscription and tenant ID/u);
    const accountCommands = (await readFile(log, "utf8")).trim().split("\n").map(JSON.parse);
    assert.ok(!accountCommands.some(command => command.args[0] === "group"));

    await writeFile(log, "");
    const failure = spawnSync("bash", [script], {
      env: { ...env, FAIL_DEPLOY: "1" },
      cwd: directory,
      encoding: "utf8"
    });
    assert.equal(failure.status, 23);
    assert.match(failure.stderr, /Native Azure deployment failure/u);
    const failedCommands = (await readFile(log, "utf8")).trim().split("\n").map(JSON.parse);
    assert.equal(failedCommands.filter(command => command.args[0] === "deployment").length, 1);
    assert.ok(!failedCommands.some(command => ["secret", "variable"].includes(command.args[0])));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
