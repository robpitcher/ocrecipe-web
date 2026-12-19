import { spawn, spawnSync } from "node:child_process";

function npmInvocation(argumentsList) {
  const npmCli = process.env.npm_execpath;

  if (npmCli) {
    return {
      command: process.execPath,
      commandArguments: [npmCli, ...argumentsList]
    };
  }

  return {
    command: process.platform === "win32" ? "npm.cmd" : "npm",
    commandArguments: argumentsList
  };
}

export function runNpm(argumentsList, options = {}) {
  const invocation = npmInvocation(argumentsList);
  return spawn(invocation.command, invocation.commandArguments, {
    shell: false,
    stdio: "inherit",
    ...options
  });
}

export function runNpmSync(argumentsList, options = {}) {
  const invocation = npmInvocation(argumentsList);
  return spawnSync(invocation.command, invocation.commandArguments, {
    shell: false,
    stdio: "inherit",
    ...options
  });
}
