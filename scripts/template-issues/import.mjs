import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const pageSize = 100;
const mutationDelayMs = 1_000;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function labelKey(name) {
  return name.toLowerCase();
}

function labelNames(labels) {
  if (!Array.isArray(labels)) {
    throw new Error("GitHub returned an invalid issue label list.");
  }
  return labels.map((label) => {
    const name = typeof label === "string" ? label : label?.name;
    if (typeof name !== "string" || name.length === 0) {
      throw new Error("GitHub returned an invalid issue label.");
    }
    return name;
  });
}

function sameLabels(left, right) {
  const normalize = (names) => names.map(labelKey).sort();
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}

function validateSnapshot(snapshot) {
  if (
    !isRecord(snapshot) ||
    snapshot.version !== 1 ||
    !Array.isArray(snapshot.labels) ||
    !Array.isArray(snapshot.issues)
  ) {
    throw new Error("The issue snapshot has an invalid format or version.");
  }

  const labels = new Set();
  for (const label of snapshot.labels) {
    if (
      !isRecord(label) ||
      typeof label.name !== "string" ||
      label.name.trim() !== label.name ||
      label.name.length === 0 ||
      typeof label.color !== "string" ||
      !/^[0-9a-f]{6}$/iu.test(label.color) ||
      typeof label.description !== "string"
    ) {
      throw new Error("The issue snapshot contains an invalid label.");
    }
    const key = labelKey(label.name);
    if (labels.has(key)) {
      throw new Error(`The issue snapshot repeats the label ${label.name}.`);
    }
    labels.add(key);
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
      typeof issue.body !== "string" ||
      !Array.isArray(issue.labels) ||
      issue.labels.some((name) => typeof name !== "string" || !labels.has(labelKey(name)))
    ) {
      throw new Error("The issue snapshot contains an invalid issue or label reference.");
    }
    if (ids.has(issue.id) || titles.has(issue.title)) {
      throw new Error(`The issue snapshot repeats an issue ID or title: ${issue.title}`);
    }
    const assigned = issue.labels.map(labelKey);
    if (new Set(assigned).size !== assigned.length) {
      throw new Error(`The issue snapshot repeats a label on ${issue.title}.`);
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
    listLabels: () => list("/labels"),
    listIssues: () => list("/issues", "state=all"),
    createLabel: (label) => request("POST", "/labels", label),
    createIssue: (issue) => request("POST", "/issues", issue)
  };
}

/**
 * Preflights the snapshot, then previews or serially creates missing issues.
 *
 * Existing issues are never changed. A failed mutation may have succeeded
 * remotely, so callers should inspect the repository and preview before retrying.
 */
export async function importSnapshot({
  api,
  snapshot,
  mode,
  wait = sleep,
  log = console.log
}) {
  if (mode !== "preview" && mode !== "create") {
    throw new Error("Import mode must be preview or create.");
  }
  validateSnapshot(snapshot);

  const existingLabels = await api.listLabels();
  const labelsByName = new Map();
  for (const label of existingLabels) {
    if (!isRecord(label) || typeof label.name !== "string" || label.name.length === 0) {
      throw new Error("GitHub returned an invalid repository label.");
    }
    labelsByName.set(labelKey(label.name), label.name);
  }

  const existingIssues = await api.listIssues();
  const issuesByTitle = new Map();
  for (const issue of existingIssues) {
    if (!isRecord(issue)) throw new Error("GitHub returned an invalid issue.");
    if ("pull_request" in issue) continue;
    if (
      typeof issue.title !== "string" ||
      !Number.isSafeInteger(issue.number) ||
      issue.number < 1 ||
      (typeof issue.body !== "string" && issue.body !== null)
    ) {
      throw new Error("GitHub returned an invalid issue.");
    }
    labelNames(issue.labels);
    const sameTitle = issuesByTitle.get(issue.title) ?? [];
    sameTitle.push(issue);
    issuesByTitle.set(issue.title, sameTitle);
  }

  const pending = [];
  const skipped = [];
  const conflicts = [];
  for (const issue of snapshot.issues) {
    const candidates = issuesByTitle.get(issue.title) ?? [];
    if (candidates.length > 1) {
      conflicts.push(`${issue.title}: multiple matching titles (#${candidates.map((item) => item.number).join(", #")})`);
    } else if (candidates.length === 1) {
      const existing = candidates[0];
      if (existing.body !== issue.body || !sameLabels(labelNames(existing.labels), issue.labels)) {
        conflicts.push(`${issue.title}: issue #${existing.number} has a different body or labels`);
      } else {
        skipped.push({ issue, number: existing.number });
      }
    } else {
      pending.push(issue);
    }
  }
  if (conflicts.length > 0) {
    throw new Error(
      `Import stopped before any writes due to conflicts:\n${conflicts.join("\n")}\n` +
      "Resolve the conflicts and run preview again."
    );
  }

  const neededLabels = new Set(pending.flatMap((issue) => issue.labels.map(labelKey)));
  const missingLabels = snapshot.labels.filter(
    (label) => neededLabels.has(labelKey(label.name)) && !labelsByName.has(labelKey(label.name))
  );
  for (const { issue, number } of skipped) {
    log(`Skip existing issue #${number}: ${issue.title}`);
  }
  for (const label of missingLabels) log(`Create label: ${label.name}`);
  for (const issue of pending) log(`Create issue: ${issue.title} [${issue.labels.join(", ")}]`);
  log(`${mode === "preview" ? "Preview" : "Import"}: ${pending.length} issue(s) to create, ${skipped.length} to skip, ${missingLabels.length} label(s) to create.`);

  if (mode === "preview") return { pending, skipped, missingLabels, created: [] };

  const created = [];
  let createdLabelCount = 0;
  let mutationAttempted = false;
  async function mutate(operation) {
    if (mutationAttempted) await wait(mutationDelayMs);
    mutationAttempted = true;
    return operation();
  }

  try {
    for (const label of missingLabels) {
      const result = await mutate(() => api.createLabel(label));
      if (!isRecord(result) || typeof result.name !== "string" || labelKey(result.name) !== labelKey(label.name)) {
        throw new Error(`GitHub did not confirm creation of label ${label.name}.`);
      }
      labelsByName.set(labelKey(result.name), result.name);
      createdLabelCount += 1;
    }
    for (const issue of pending) {
      const result = await mutate(() => api.createIssue({
        title: issue.title,
        body: issue.body,
        labels: issue.labels.map((name) => labelsByName.get(labelKey(name)))
      }));
      if (!isRecord(result) || !Number.isSafeInteger(result.number) || result.number < 1) {
        throw new Error(`GitHub did not confirm the number of the created issue ${issue.title}.`);
      }
      created.push(result.number);
      let assignedLabels;
      try {
        assignedLabels = labelNames(result.labels);
      } catch {
        throw new Error(`Issue #${result.number} was created, but GitHub did not confirm its labels; inspect them before retrying.`);
      }
      if (!sameLabels(assignedLabels, issue.labels)) {
        throw new Error(`Issue #${result.number} was created without the requested labels; fix its labels before retrying.`);
      }
      log(`Created issue #${result.number}: ${issue.title}`);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : "An unexpected error occurred.";
    throw new Error(
      `Import stopped after ${created.length} confirmed issue creation(s) and ${createdLabelCount} confirmed label creation(s). ` +
      `${detail} A failed request may still have created a record. Inspect the repository, resolve any incomplete issue, and run preview before retrying.`
    );
  }

  log(`Import complete: ${created.length} issue(s) created, ${skipped.length} skipped.`);
  return { pending, skipped, missingLabels, created };
}

async function main() {
  const snapshot = JSON.parse(await readFile(new URL("./snapshot.json", import.meta.url), "utf8"));
  const api = createGitHubApi({
    token: process.env.GITHUB_TOKEN,
    repository: process.env.GITHUB_REPOSITORY,
    apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com"
  });
  await importSnapshot({
    api,
    snapshot,
    mode: process.env.IMPORT_MODE ?? "preview"
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Issue import failed unexpectedly.");
    process.exitCode = 1;
  });
}
