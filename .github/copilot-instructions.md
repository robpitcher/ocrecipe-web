---
title: OCRecipe repository instructions
description: Toolchain, architecture, and contributor conventions for OCRecipe
---

## Toolchain and commands

- Use the root npm workspace and the lockfile: install with `npm ci`.
- The supported runtime is Node `>=22.12 <25`; the pinned package manager is
  npm `11.19.1`.
- Run the app with `npm run dev:e2e` for the local fixture-auth API plus Vite at
  `http://127.0.0.1:5173`. Plain `npm run dev` starts Express and Vite
  independently, but Azure-backed operations are unavailable without service
  configuration.
- Production-style output requires `npm run build`; `npm start` then serves
  `server/dist/index.js` and the Vite bundle and requires Azure configuration
  for data operations.

Quality gates from the repository root:

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e
az bicep build --file infra/main.bicep
az bicep build-params --file infra/main.dev.bicepparam
```

Targeted tests:

```sh
# One server or shared Vitest file
npm run test:unit -- server/src/api/recipe-api.test.ts

# One browser-unit Vitest file
npm run test:web -- web/src/App.test.tsx

# One Vitest test by name
npm run test:unit -- server/src/api/recipe-api.test.ts \
  -t "requires Easy Auth"

# One Node test file, optionally filtered by test name
node --test scripts/azure/workflow-paths.test.mjs
node --test --test-name-pattern="workflow paths select" \
  scripts/azure/workflow-paths.test.mjs

# One Playwright file or test
npm run test:e2e -- e2e/recipes.spec.ts
npm run test:e2e -- e2e/recipes.spec.ts --grep "browse filters"
```

`npm test` runs the Vitest application projects and the explicit
`node:test` deployment-script files. `npm run test:e2e` starts its own
fixture-auth server; do not separately start `npm run dev:e2e`.

## Architecture

- `shared` is the contract boundary between the browser and server. Its Zod
  schemas define editable recipe content, server/client lifecycle records,
  API requests and responses, authentication identities, and runtime
  configuration. `@ocrecipe/shared` resolves to TypeScript source during tests
  through `vitest.config.ts` and to built JavaScript at runtime.
- `web` is a React 19/Vite single-page app. `src/App.tsx` owns experience
  composition and unsaved-change tracking; `src/hooks/useClientRouter.ts`
  implements same-origin navigation and URL-backed history; feature components
  call the centralized `src/api/client.ts`, which validates API payloads and
  normalizes safe error envelopes.
- `server` is an Express 5 app. `src/index.ts` is the production composition
  root: it wires Cosmos, Blob, Azure OpenAI, Search, Easy Auth, and periodic
  cleanup workers. `createApp` receives narrow optional ports from
  `src/app-dependencies.ts`, allowing API tests to use in-memory services.
  `src/api/recipe-router.ts` handles transport parsing and safe errors, while
  repositories and services own lifecycle and persistence rules.
- Cosmos DB is the authoritative recipe store. It is partitioned by tenant;
  public published recipes are readable anonymously, private recipes and drafts
  are owner-only, and mutations are owner-only. Published-recipe Search is a
  derived projection:
  drafts use `notRequired`, and published/deleted records move through
  `pending`, `synced`, and `cleanupFailed`. `cleanupFailed` is terminal; restore
  Search and reconcile from Cosmos rather than treating the projection as
  authoritative. Blob is private and recipe images are served through
  application routes with the same public-or-owner access as their recipes.
  Azure OpenAI creates a proposal from an image only; it does not publish or
  replace reviewed draft fields implicitly.
- Infrastructure starts at `infra/main.bicep` and provisions a runtime managed
  identity plus App Service, Cosmos, Blob, Azure OpenAI, and Search.
  `bash scripts/bootstrap-azure.sh` runs the one-time provisioning commands
  for identities, federation, infrastructure, and GitHub configuration. The
  resource group and matching Azure and GitHub environment names are configured
  in `infra/main.dev.bicepparam` and default to `rg-ocrecipe-dev` and `dev`.
  GitHub workflows use
  `az deployment group create` and `az webapp deploy` directly. Search index
  creation retains bounded transient/RBAC retries; deployment has no custom
  preflight, ownership, or readiness guards. Teardown uses native Azure commands.

## Codebase conventions

- Treat `shared` schemas as the source of truth for cross-boundary data. Add or
  change a contract there first, use `safeParse` at untrusted transport/storage
  boundaries, and distinguish strict request schemas from internal/client-safe
  projections. Server-only fields such as tenant ownership, Blob names, and
  checksums must not be returned by `recipe-client.ts`.
- Preserve ownership and optimistic concurrency. Identity comes from Easy Auth
  or the fixture injected by test-only local configuration, never client request
  fields. Draft and published mutations require the recipe `version` and a
  quoted `If-Match` ETag. Publishing requires `version` and an idempotency key;
  its `If-Match` header is optional because the route resolves the current draft
  ETag when omitted. Use repository helpers and domain-specific errors instead
  of bypassing these checks in route code.
- Keep Cosmos and Search updates asynchronous but explicit. A Cosmos write must
  be saved before Search reconciliation and pending state must be returned
  honestly. Reuse `RecipeSearchSyncService` semantics and repository snapshots
  rather than issuing Search writes directly from routes.
- TypeScript is strict ESM. Relative imports in TypeScript include the `.js`
  extension under `NodeNext` resolution. `exactOptionalPropertyTypes` is
  enabled, so omit absent optional properties with conditional spreads instead
  of assigning `undefined`. Keep types immutable (`readonly`/readonly
  collections) and do not weaken checks with `any`.
- Keep production wiring in the composition root and test through injected
  ports. Server API contract tests use Supertest, `InMemoryRecipeRepository`,
  and helpers in `server/src/test`. Web unit tests use Testing Library/jsdom,
  while Playwright specs in `web/e2e` mock API responses and exercise URL,
  focus, accessibility, and complete user flows.
- Reuse the `web/src/components/ui` primitives and patterns. The hand-built
  router protects unsaved changes and restores focus to `main` after accepted
  navigation; preserve that behavior when adding routes. Existing dialogs use
  native `<dialog>`, explicit focus trapping/return, and keyboard dismissal.