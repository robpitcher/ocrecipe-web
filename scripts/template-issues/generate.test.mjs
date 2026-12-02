import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createGitHubApi, generateSnapshot } from "./generate.mjs";

const bug = { name: "bug", color: "d73a4a", description: "Something isn't working" };
const enhancement = { name: "enhancement", color: "a2eeef", description: "New feature or request" };
const sample = {
  version: 1,
  labels: [bug, enhancement],
  issues: [
    { id: "a", title: "First issue", body: "First body", labels: ["bug"] },
    { id: "b", title: "Second issue", body: "Second body", labels: ["enhancement"] }
  ]
};

function fakeGitHub({ labels = [], issues = [] } = {}) {
  const state = {
    labels: structuredClone(labels),
    issues: structuredClone(issues),
    requests: [],
    failAfterNextIssue: false,
    dropNextIssueLabels: false,
    failNextRequest: null
  };
  let nextNumber = Math.max(100, ...issues.map((issue) => issue.number ?? 0)) + 1;
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
  const fetchImpl = async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://api.example.test", "tests must not contact GitHub");
    assert.equal(options.headers.authorization, "Bearer fake-token");
    assert.equal(options.redirect, "error");
    const route = url.pathname.replace("/repos/acme/kitchen", "");
    const request = {
      method: options.method,
      route,
      page: Number(url.searchParams.get("page")),
      body: options.body ? JSON.parse(options.body) : undefined
    };
    state.requests.push(request);
    if (state.failNextRequest) {
      const { status, body } = state.failNextRequest;
      state.failNextRequest = null;
      return json(body, status);
    }

    if (request.method === "GET" && (route === "/labels" || route === "/issues")) {
      assert.equal(url.searchParams.get("per_page"), "100");
      if (route === "/issues") assert.equal(url.searchParams.get("state"), "open");
      const records = route === "/labels"
        ? state.labels
        : state.issues.filter((issue) => issue.state === "open");
      const start = (request.page - 1) * 100;
      return json(records.slice(start, start + 100));
    }
    if (request.method === "POST" && route === "/labels") {
      state.labels.push(request.body);
      return json(request.body, 201);
    }
    if (request.method === "POST" && route === "/issues") {
      const assigned = state.dropNextIssueLabels ? [] : request.body.labels.map((name) => {
        const label = state.labels.find((item) => item.name.toLowerCase() === name.toLowerCase());
        assert.ok(label, `Unknown requested label ${name}`);
        return { name: label.name };
      });
      state.dropNextIssueLabels = false;
      const issue = {
        number: nextNumber++,
        title: request.body.title,
        body: request.body.body,
        labels: assigned,
        state: "open"
      };
      state.issues.push(issue);
      if (state.failAfterNextIssue) {
        state.failAfterNextIssue = false;
        throw new TypeError("Connection lost after creation");
      }
      return json(issue, 201);
    }
    assert.fail(`Unexpected fake GitHub request: ${request.method} ${route}`);
  };
  return {
    state,
    api: createGitHubApi({
      token: "fake-token",
      repository: "acme/kitchen",
      apiUrl: "https://api.example.test",
      fetchImpl
    })
  };
}

function runGeneration(api, { snapshot = sample } = {}) {
  const waits = [];
  const messages = [];
  return {
    waits,
    messages,
    result: generateSnapshot({
      api,
      snapshot,
      wait: async (ms) => { waits.push(ms); },
      log: (message) => { messages.push(message); }
    })
  };
}

function writes(state) {
  return state.requests.filter(({ method }) => method !== "GET");
}

test("the checked-in snapshot retains the approved issue set and portable adaptations", async () => {
  const snapshot = JSON.parse(await readFile(new URL("./snapshot.json", import.meta.url), "utf8"));
  assert.deepEqual(snapshot.issues.map(({ id }) => id), [
    "source-2", "source-3", "source-4", "source-5", "source-8", "source-18",
    "source-20", "source-27", "source-46", "source-48", "source-49",
    "source-50-51", "source-52", "source-56"
  ]);
  assert.deepEqual(snapshot.labels.map(({ name }) => name), ["bug", "enhancement"]);
  const byId = new Map(snapshot.issues.map((issue) => [issue.id, issue]));
  assert.match(byId.get("source-46").body, /every letter from A through Z/u);
  assert.doesNotMatch(byId.get("source-46").body, /github\.com\/user-attachments/u);
  assert.match(byId.get("source-50-51").body, /remove individual images/u);
  assert.match(byId.get("source-50-51").body, /chosen highlight persists/u);
  assert.doesNotMatch(byId.get("source-50-51").body, /Related: #50/u);
  assert.doesNotMatch(byId.get("source-3").body, /intentionally retained/u);
  assert.doesNotMatch(byId.get("source-20").body, /robpitcher\/ocrecipe|scripts\/[\w/-]+|azure-test/u);
});

test("an already-seeded repository receives the SRE task once", async () => {
  const snapshot = JSON.parse(await readFile(new URL("./snapshot.json", import.meta.url), "utf8"));
  const existing = snapshot.issues.filter(({ id }) => id !== "source-56").map((issue, index) => ({
    number: index + 1,
    title: issue.title,
    body: issue.body,
    labels: issue.labels.map((name) => ({ name })),
    state: "open"
  }));
  const { state, api } = fakeGitHub({ labels: snapshot.labels, issues: existing });
  const result = await runGeneration(api, { snapshot }).result;
  assert.equal(result.created.length, 1);
  const sre = snapshot.issues.find(({ id }) => id === "source-56");
  assert.deepEqual(writes(state).map(({ body }) => body), [{
    title: sre.title,
    body: sre.body,
    labels: sre.labels
  }]);

  const repeated = await runGeneration(api, { snapshot }).result;
  assert.equal(repeated.created.length, 0);
  assert.equal(repeated.skipped.length, snapshot.issues.length);
  assert.equal(writes(state).length, 1);
});

test("creation reuses labels, verifies returned labels, and paces mutations", async () => {
  const existing = { name: "Bug", color: "123456", description: "Keep this metadata" };
  const { state, api } = fakeGitHub({ labels: [existing] });
  const run = runGeneration(api);
  const result = await run.result;

  assert.equal(result.created.length, 2);
  assert.deepEqual(writes(state).map(({ route }) => route), ["/labels", "/issues", "/issues"]);
  assert.deepEqual(run.waits, [1000, 1000]);
  assert.deepEqual(state.labels[0], existing);
  assert.deepEqual(writes(state)[1].body, {
    title: "First issue",
    body: "First body",
    labels: ["Bug"]
  });
  assert.deepEqual(state.issues[1].labels, [{ name: "enhancement" }]);
  assert.ok(state.requests.every(({ route }) => !route.includes("comments")));

  state.issues[0].state = "closed";
  const before = writes(state).length;
  const repeated = await runGeneration(api).result;
  assert.equal(repeated.skipped.length, 1);
  assert.equal(repeated.created.length, 1);
  assert.equal(writes(state).length, before + 1);
  assert.equal(state.issues[0].state, "closed");
  assert.equal(state.issues[2].title, "First issue");
});

test("open exact-title matches skip regardless of body, labels, or duplicate titles", async () => {
  const { state, api } = fakeGitHub({
    issues: [
      { number: 1, title: "First issue", body: "Edited", labels: [], state: "open" },
      { number: 2, title: "First issue", body: null, labels: [{ name: "enhancement" }], state: "open" },
      { number: 3, title: "First issue", body: "Closed", labels: [], state: "closed" }
    ]
  });
  const originalIssues = structuredClone(state.issues);
  const result = await runGeneration(api).result;
  assert.deepEqual(result.skipped.map(({ issue }) => issue.id), ["a"]);
  assert.equal(result.created.length, 1);
  assert.deepEqual(state.issues.slice(0, 3), originalIssues);
  assert.deepEqual(writes(state).map(({ route, body }) => [route, body]), [
    ["/labels", enhancement],
    ["/issues", { title: "Second issue", body: "Second body", labels: ["enhancement"] }]
  ]);
});

test("closed matches and non-exact open titles do not prevent creation", async () => {
  const { state, api } = fakeGitHub({
    labels: [bug, enhancement],
    issues: [
      { number: 1, title: "First issue", body: "Edited", labels: [], state: "closed" },
      { number: 2, title: "First issue", body: null, labels: [], state: "closed" },
      { number: 3, title: "first issue", body: "First body", labels: ["bug"], state: "open" },
      { number: 4, title: "Second issue ", body: "Second body", labels: ["enhancement"], state: "open" }
    ]
  });
  const result = await runGeneration(api).result;
  assert.equal(result.skipped.length, 0);
  assert.equal(result.created.length, 2);
  assert.deepEqual(state.issues.slice(4).map(({ title }) => title), ["First issue", "Second issue"]);
});

test("pagination finds open matches and excludes pull requests with the same title", async () => {
  const decoys = Array.from({ length: 99 }, (_, index) => ({
    number: index + 2, title: `Other ${index}`, body: null, labels: [], state: "open"
  }));
  const existing = [
    { number: 1, title: "Second issue", body: "A pull request", labels: [], pull_request: {}, state: "open" },
    ...decoys,
    { number: 101, title: "First issue", body: "Edited", labels: [], state: "open" }
  ];
  const labels = [
    ...Array.from({ length: 100 }, (_, index) => ({ name: `other-${index}` })),
    bug,
    enhancement
  ];
  const { state, api } = fakeGitHub({ labels, issues: existing });
  const result = await runGeneration(api).result;

  assert.deepEqual(result.skipped.map(({ number }) => number), [101]);
  assert.equal(result.created.length, 1);
  assert.equal(state.issues.at(-1).title, "Second issue");
  assert.deepEqual(state.requests.filter(({ method }) => method === "GET").map(({ route, page }) => [route, page]), [
    ["/labels", 1], ["/labels", 2], ["/issues", 1], ["/issues", 2]
  ]);
});

test("an ambiguous failed response is reconciled on rerun", async () => {
  const { state, api } = fakeGitHub({ labels: [bug, enhancement] });
  state.failAfterNextIssue = true;
  await assert.rejects(runGeneration(api).result, /failed request may still have created a record/u);
  assert.equal(state.issues.length, 1);

  const result = await runGeneration(api).result;
  assert.deepEqual(result.skipped.map(({ issue }) => issue.id), ["a"]);
  assert.deepEqual(result.pending.map(({ id }) => id), ["b"]);
  assert.equal(result.created.length, 1);
  assert.deepEqual(state.issues.map(({ title }) => title), ["First issue", "Second issue"]);
});

test("a missing assigned label is reported but its open issue is skipped on rerun", async () => {
  const { state, api } = fakeGitHub({ labels: [bug, enhancement] });
  state.dropNextIssueLabels = true;
  await assert.rejects(runGeneration(api).result, /Issue #101 was created without the requested labels/u);
  const previousWrites = writes(state).length;
  const result = await runGeneration(api).result;
  assert.deepEqual(result.skipped.map(({ number }) => number), [101]);
  assert.equal(result.created.length, 1);
  assert.equal(writes(state).length, previousWrites + 1);
  assert.deepEqual(state.issues[0].labels, []);
});

test("API failures and invalid input fail visibly without exposing tokens or writing", async () => {
  const { state, api } = fakeGitHub();
  state.failNextRequest = { status: 403, body: { message: "fake-token should not appear" } };
  await assert.rejects(runGeneration(api).result, (error) => {
    assert.match(error.message, /GET \/labels failed with HTTP 403/u);
    assert.doesNotMatch(error.message, /fake-token/u);
    return true;
  });
  assert.deepEqual(writes(state), []);
  const requestCount = state.requests.length;
  await assert.rejects(
    runGeneration(api, { snapshot: { ...sample, issues: [sample.issues[0], sample.issues[0]] } }).result,
    /repeats an issue ID or title/u
  );
  assert.equal(state.requests.length, requestCount);
});
