import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const pageSize = 100;
const mutationDelayMs = 1_000;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateSnapshot(snapshot) {
  if (
    !isRecord(snapshot) ||
    snapshot.version !== 1 ||
    !Array.isArray(snapshot.issues)
  ) {
    throw new Error("The issue snapshot has an invalid format or version.");
  }

  const ids = new Set();
  const titles = new Set();
  for (const issue of snapshot.issues) {
    if (
      !isRecord(issue) ||
      typeof issue.id !== "string" ||
      issue.id.length === 0 ||
      typeof issue.title !== "string" ||
      issue.title.trim().length === 0 ||
      typeof issue.body !== "string"
    ) {
      throw new Error("The issue snapshot contains an invalid issue.");
    }
    if (ids.has(issue.id) || titles.has(issue.title)) {
      throw new Error(`The issue snapshot repeats an issue ID or title: ${issue.title}`);
    }
    ids.add(issue.id);
    titles.add(issue.title);
  }
}

/**
 * Creates a GitHub REST client scoped to one repository.
 *
 * Requests are never retried, and errors omit response bodies and credentials.
 */
export function createGitHubApi({ token, repository, apiUrl, fetchImpl = fetch }) {
  if (typeof token !== "string" || token.length === 0) {
    throw new Error("GITHUB_TOKEN is required to read or create repository issues.");
  }
  const match = typeof repository === "string"
    ? /^([a-z0-9_.-]+)\/([a-z0-9_.-]+)$/iu.exec(repository)
    : null;
  if (!match) {
    throw new Error("GITHUB_REPOSITORY must identify the target as owner/repository.");
  }
  let base;
  try {
    base = new URL(apiUrl);
  } catch {
    throw new Error("GITHUB_API_URL must be a valid HTTPS URL.");
  }
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new Error("GITHUB_API_URL must be an HTTPS URL without credentials or a query.");
  }
  const root = base.href.replace(/\/$/u, "");
  const repoPath = `/repos/${encodeURIComponent(match[1])}/${encodeURIComponent(match[2])}`;

  async function request(method, path, body) {
    let response;
    try {
      response = await fetchImpl(`${root}${repoPath}${path}`, {
        method,
        redirect: "error",
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "x-github-api-version": "2022-11-28"
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
    } catch {
      throw new Error(`GitHub API ${method} ${path.split("?")[0]} failed due to a network error.`);
    }
    if (!response.ok) {
      throw new Error(
        `GitHub API ${method} ${path.split("?")[0]} failed with HTTP ${response.status}.`
      );
    }
    try {
      return await response.json();
    } catch {
      throw new Error(`GitHub API ${method} ${path.split("?")[0]} returned invalid JSON.`);
    }
  }

  async function list(path, query = "") {
    const records = [];
    for (let page = 1; ; page += 1) {
      const separator = query ? `${query}&` : "";
      const response = await request(
        "GET",
        `${path}?${separator}per_page=${pageSize}&page=${page}`
      );
      if (!Array.isArray(response)) {
        throw new Error(`GitHub API GET ${path} returned an invalid list.`);
      }
      records.push(...response);
      if (response.length < pageSize) return records;
    }
  }

  return {
    listIssues: () => list("/issues", "state=open"),
    createIssue: (issue) => request("POST", "/issues", issue)
  };
}

/**
 * Preflights the snapshot, then serially creates issues without an open title match.
 *
 * Existing issues are never changed. A failed mutation may have succeeded
 * remotely, so callers should inspect the repository before retrying.
 */
export async function generateSnapshot({
  api,
  snapshot,
  wait = sleep,
  log = console.log
}) {
  validateSnapshot(snapshot);

  const existingIssues = await api.listIssues();
  const issuesByTitle = new Map();
  for (const issue of existingIssues) {
    if (!isRecord(issue)) throw new Error("GitHub returned an invalid issue.");
    if ("pull_request" in issue || issue.state === "closed") continue;
    if (
      typeof issue.title !== "string" ||
      !Number.isSafeInteger(issue.number) ||
      issue.number < 1 ||
      issue.state !== "open"
    ) {
      throw new Error("GitHub returned an invalid issue.");
    }
    issuesByTitle.set(issue.title, issue);
  }

  const pending = [];
  const skipped = [];
  for (const issue of snapshot.issues) {
    const existing = issuesByTitle.get(issue.title);
    if (existing) {
      skipped.push({ issue, number: existing.number });
    } else {
      pending.push(issue);
    }
  }

  for (const { issue, number } of skipped) {
    log(`Skip existing issue #${number}: ${issue.title}`);
  }
  for (const issue of pending) log(`Create issue: ${issue.title}`);
  log(`Generate: ${pending.length} issue(s) to create, ${skipped.length} to skip.`);

  const created = [];
  let mutationAttempted = false;
  async function mutate(operation) {
    if (mutationAttempted) await wait(mutationDelayMs);
    mutationAttempted = true;
    return operation();
  }

  try {
    for (const issue of pending) {
      const result = await mutate(() => api.createIssue({
        title: issue.title,
        body: issue.body
      }));
      if (!isRecord(result) || !Number.isSafeInteger(result.number) || result.number < 1) {
        throw new Error(`GitHub did not confirm the number of the created issue ${issue.title}.`);
      }
      created.push(result.number);
      log(`Created issue #${result.number}: ${issue.title}`);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : "An unexpected error occurred.";
    throw new Error(
      `Generation stopped after ${created.length} confirmed issue creation(s). ` +
      `${detail} A failed request may still have created a record. Inspect the repository and resolve any incomplete issue before retrying.`
    );
  }

  log(`Generation complete: ${created.length} issue(s) created, ${skipped.length} skipped.`);
  return { pending, skipped, created };
}

async function main() {
  const snapshot = JSON.parse(await readFile(new URL("./snapshot.json", import.meta.url), "utf8"));
  const api = createGitHubApi({
    token: process.env.GITHUB_TOKEN,
    repository: process.env.GITHUB_REPOSITORY,
    apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com"
  });
  await generateSnapshot({
    api,
    snapshot
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Issue generation failed unexpectedly.");
    process.exitCode = 1;
  });
}
