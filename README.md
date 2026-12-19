---
title: OCRecipe
description: Get started with the OCRecipe application
---

OCRecipe lets you browse recipes, turn recipe photos into reviewable proposals,
and manage drafts before publishing them. Recipes can be private or public;
only their owners can edit them.

Looking to deploy OCRecipe in your own environment?
[Start with the OCRecipe template](https://github.com/robpitcher/ocrecipe-web-template).

## Get started

Install Node.js `>=26 <27` and npm `11.19.1`. From the repository root, run:

```sh
npm ci
npm run dev:local
```

Open <http://127.0.0.1:5173>. This local simulation uses a test identity and
requires no Azure credentials. Recipes, original images, and the search index
are stored in memory and reset whenever the API server restarts, including
automatic restarts after code edits. Stop the servers with `Ctrl+C`.

To try the complete upload flow:

1. Select **Add recipe** and choose a supported recipe image (for example,
   a JPEG or PNG larger than 50 pixels in each dimension, up to 10 MiB).
2. Select **Upload and read recipe**. Every image produces the same
   **Local sample garden soup** proposal, not real AI extraction.
3. Review and edit the fields, save the draft, then publish it. The published
   recipe and original image can be viewed and found through browse/search.

The simulation runs the real upload validation, API routes, ownership checks,
version/ETag checks, and publication/search reconciliation against in-memory
adapters. It does not test Azure connectivity or model accuracy.
`npm run dev:e2e` starts the same simulation for browser tests. The local API
binds only to `127.0.0.1`; its entry point is excluded from production builds.

For regular development, `npm run dev` starts Express and Vite independently;
Azure-backed operations still require service configuration.

## Check your changes

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e
```

The browser tests start their own fixture-auth server. If Chromium is missing,
install it with `npx playwright install chromium`.

## Architecture

In Azure, App Service runs the Express API and serves the React frontend.
Public recipes can be browsed anonymously; recipe changes require Microsoft
Entra ID sign-in through Easy Auth.

```mermaid
flowchart LR
  Browser["Browser"] --> App["Azure App Service<br/>React frontend and Express API"]
  App -.->|Optional sign-in via Easy Auth| Entra["Microsoft Entra ID"]
  App --> Cosmos["Cosmos DB<br/>Recipe store"]
  App --> Blob["Azure Blob Storage<br/>Private images"]
  App --> Search["Azure AI Search<br/>Derived index"]
  App --> OpenAI["Azure OpenAI<br/>Image proposals"]
```

Cosmos DB is the authoritative recipe store; Search is a derived index.
Images are served through the app from private Blob storage. See the
[architecture and recipe workflow](docs/architecture.md) for more detail.

## Deploy your own demo

Azure resources incur charges. Before starting, review the prerequisites,
permissions, quotas, costs, and limitations in the
[deployment and operations guide](docs/operations.md). You need Bash, Node.js,
npm, Azure CLI with [Bicep](https://learn.microsoft.com/en-us/azure/azure-resource-manager/bicep/overview),
GitHub CLI, and access to an Azure subscription and Microsoft Entra tenant.
Windows users can use Git Bash or WSL.

1. Select **Use this template** on GitHub, create a repository with `main` as
   the default branch, enable Issues and Actions, and clone it.
2. Sign in with `az login` and `gh auth login`, and select the intended
   subscription with `az account set --subscription <subscription-name-or-id>`.
3. If needed, update `resourceGroupName` in `infra/main.dev.bicepparam` and
   commit and push the change. The defaults are `rg-ocrecipe-dev` and the
   `dev` deployment environment. Changing the environment also requires
   workflow and OIDC changes; see the operations guide.
4. Run the one-time bootstrap from the repository root:

   ```sh
   bash scripts/bootstrap-azure.sh
   ```

   Bootstrap uses the active Azure subscription and tenant and configures the
   current checkout's GitHub repository. See the operations guide before
   reusing an existing app registration.
5. In **Actions**, run **Deploy Azure infrastructure**, then **Deploy Azure
   application**. Open the App Service URL shown in Azure. The website footer
   links the abbreviated build commit SHA to that commit's source tree on
   GitHub. If a deployment started before bootstrap finished, rerun it after
   bootstrap completes.

For builds outside GitHub Actions, set `VITE_BUILD_COMMIT_SHA` to the full SHA
and `VITE_BUILD_REPOSITORY_URL` to the repository URL (without a trailing slash)
when running `npm run build`. If either is unset, the footer omits the build link.

To seed the template's issues, run **Generate template issues** in Actions.
The workflow requires repository write access and `issues: write` permission.
It imports a fixed snapshot without creating or assigning labels; existing
issues are not changed. Inspect partial changes before retrying an interrupted run.

## Project structure

* `web/`: React and Vite frontend
* `server/`: Express API and Azure integrations
* `shared/`: schemas shared by the frontend and API
* `infra/`: Azure Bicep infrastructure
