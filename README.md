---
title: OCRecipe
description: Get started with the OCRecipe application
---

OCRecipe lets you browse recipes, turn recipe photos into reviewable proposals,
and manage drafts before publishing them. Recipes can be private or public;
only their owners can edit them.

## Get started

Install Node.js `>=22.12 <25` and npm `11.19.1`. From the repository root, run:

```sh
npm ci
npm run dev:e2e
```

Open <http://127.0.0.1:5173>. This local preview uses
a test identity and does not require Azure credentials. It does not provide
local recipe storage or AI services: recipe data and image operations require
an Azure deployment and configuration. Stop the servers with `Ctrl+C`.

For regular development, `npm run dev` starts Express and Vite independently;
Azure-backed operations still require service configuration.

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
npm, Azure CLI with Bicep, GitHub CLI, and access to an Azure subscription and
Microsoft Entra tenant. Windows users can use Git Bash or WSL.

1. On the source repository's GitHub page, select **Use this template** and
   **Create a new repository** in your account or organization. Use `main`
   as the default branch, enable Issues and Actions, clone the new repository,
   and work from its root.
2. Seed the initial issues: in **Actions**, select **Generate template issues**
   and choose **Run workflow**. The workflow must be on the
   default branch and Actions must be allowed to grant it `issues: write`.
   Repository write access is required. Running the workflow creates the issues
   immediately; there is no preview mode.
3. Sign in with `az login` and `gh auth login`, select the intended Azure
   subscription with `az account set --subscription <subscription-name-or-id>`,
   and install Bicep with `az bicep install`. Ensure GitHub CLI is authenticated
   to the new repository.
4. If needed, update `resourceGroupName` in `infra/main.dev.bicepparam`.
   The defaults are `rg-ocrecipe-dev` and the `dev` deployment environment.
   Both deployment workflows explicitly target the `dev` GitHub environment;
   changing `deploymentEnvironment` also requires updating the workflows and
   OIDC configuration as described in the operations guide. Commit and push
   any configuration changes to `main` before running the workflows. A push
   affecting deployment paths can trigger a deployment before bootstrap is
   finished; wait until bootstrap completes before rerunning a failed workflow.
5. Run the one-time bootstrap from the repository root:

   ```sh
   bash scripts/bootstrap-azure.sh
   ```

   It provisions the Azure environment and configures the GitHub environment,
   secrets, and variables. It uses the active Azure subscription and tenant and
   the current checkout's GitHub repository. Inspect any existing app
   registration before reuse; bootstrap is not a general migration tool.
6. In **Actions**, run **Deploy Azure infrastructure** to initialize the Search
   index, then run **Deploy Azure application**. Open the App Service URL shown
   in Azure. Public recipes can be browsed anonymously; authenticated users can
   create recipes and manage their own. See the operations guide for the current
   deployment's sign-in requirements.

GitHub does not copy issues from a template. The generator uses a fixed snapshot
of 14 issues, including an SRE agent implementation task, and does not sync with
the source repository. Reruns skip a snapshot issue only when an open issue has
the exact same title, regardless of its description or labels. Closed issues
are ignored, so their snapshot issues are recreated. A renamed issue may be
duplicated. After an interrupted run, inspect partial changes before retrying.
Existing labels are
reused without changes, and issues created by the workflow's `GITHUB_TOKEN` do
not trigger ordinary `issues`-event workflows.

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

## Project structure

* `web/`: React and Vite frontend
* `server/`: Express API and Azure integrations
* `shared/`: schemas shared by the frontend and API
* `infra/`: Azure Bicep infrastructure
