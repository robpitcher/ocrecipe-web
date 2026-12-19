---
title: OCRecipe deployment and operations
description: Azure deployment, data handling, recovery, and troubleshooting reference
---

OCRecipe is a public recipe website with Microsoft Entra-backed recipe ownership.
It creates structured proposals from recipe photos, creates editable private
drafts, and
supports public/private publishing, search, category and A–Z browse, featured
recipes, and owner-only recipe management.

## Capabilities

- Upload a recipe image and receive a separate, reviewable recipe proposal
  structured directly from the image by Azure OpenAI.
- Resume, edit, save, discard, or explicitly publish private drafts; the
  proposal never publishes or silently overwrites edited fields.
- Browse public published recipes without signing in, using BM25 keyword
  search, category/tag facets, sorting, continuation paging, A–Z navigation,
  and daily featured recipes.
- Publish recipes as private by default or explicitly make them public. Private
  recipes are readable only by the signed-in owner; edit, replace an image,
  republish, or delete only recipes owned by that Entra object ID.
- Stream public recipe images without sign-in through application routes.
  Private images and drafts remain owner-only; Blob stays private and no
  public URL, shared key, or SAS token is exposed.

## Architecture

React/Vite and Express run as one Node application on App Service. Cosmos DB is
the authoritative recipe store; Search is a derived published-recipe
projection; Blob stores images; and Azure OpenAI `gpt-6-luna` receives the
normalized image directly to structure one primary recipe while ignoring
adjacent fragments. If the model is refused, filtered, throttled, timed out,
invalid, or cannot receive a container format, the draft remains editable
without a generated proposal.
The server uses a runtime user-assigned managed identity and Azure RBAC. A
separate deployment identity authenticates GitHub Actions through OIDC. Easy
Auth permits anonymous web traffic and validates the tenant when a user signs
in; Express enforces each public read and protected authoring route.

| Service | Region | Configuration and purpose |
| --- | --- | --- |
| Resource group and UAMIs | East US | Dedicated ownership, GitHub OIDC deployment, and runtime identities |
| Azure AI Search | East US | Serverless, one `recipes-v1` index, roles-only access |
| Blob Storage | East US | Standard LRS/Hot, private image container, 7-day delete retention |
| Azure OpenAI | East US | `gpt-6-luna` `2026-09-22`, Data Zone Standard, keyless recipe proposal parsing |
| Linux App Service | East US 2 | B1, one Always On Node 26 (`NODE|26`) app with Easy Auth |
| Cosmos DB for NoSQL | East US 2 | Lifetime free tier, 1,000 RU/s, 25 GB, tenant-partitioned recipes |

Traffic uses public Azure managed-service HTTPS endpoints plus managed identity
and RBAC; this MVP intentionally creates no VNet, private endpoint, or peering.
Infrastructure starts in [`infra/main.bicep`](../infra/main.bicep).
[`scripts/bootstrap-azure.sh`](../scripts/bootstrap-azure.sh) creates the
identities and GitHub configuration. GitHub Actions deploys infrastructure
and application packages with Azure CLI commands.

The infrastructure no longer provisions Computer Vision. Before updating an
environment that still runs a Computer Vision-backed server, configure Azure
OpenAI and deploy the current application. An incremental deployment does not
delete an existing Computer Vision account.

## Prerequisites and Azure permissions

- Use Bash, Node `>=26 <27`, npm 11.19.1, Azure CLI, GitHub CLI, an enabled
  subscription, and Bicep:

  ```sh
  az login
  az account set --subscription <subscription-name-or-id>
  az bicep install
  gh auth login
  ```

- The one-time bootstrap operator needs permission to create the dedicated
  resource group, UAMIs, Azure resources, and role assignments at that group.
- Bootstrap also needs Microsoft Graph application-management authority for the
  Easy Auth application, service principal, and runtime-UAMI federated
  credential. A directory role such as Cloud Application Administrator or
  `Application.ReadWrite.All` can provide management authority. This authority
  remains local to the operator and is not saved for CI.
- The GitHub operator needs repository administration permission for
  environments, secrets, and variables.
- The selected subscription needs App Service B1 quota and Cosmos
  lifetime-free-tier capacity in East US 2, Search Serverless availability in
  East US, and `gpt-6-luna` Data Zone Standard quota.

No `.env` file, client secret, or service key is required. The production
deployment injects non-secret endpoints and uses Easy Auth, managed identity,
and OIDC. Do not commit subscription, tenant, token, key, or user values.

The App Service receives three additional non-secret settings:

- `AZURE_OPENAI_ENDPOINT`: the keyless Azure OpenAI v1 resource endpoint.
- `AZURE_OPENAI_RECIPE_DEPLOYMENT`: the deployment name used by the parser.
- `RECIPE_PROPOSAL_TIMEOUT_SECONDS`: the full image-proposal request budget.

## One-time bootstrap

Run from the repository root after signing in to Azure and GitHub.
Configure `resourceGroupName` and `deploymentEnvironment` in
`infra/main.dev.bicepparam`. They default to `rg-ocrecipe-dev` and `dev`.
Keep each as a single-quoted literal; bootstrap reads these declarations.
The environment name must use lowercase letters, digits, and separating hyphens.
Bootstrap uses the environment name for both Azure resource names and the
GitHub environment. Both workflows currently target the GitHub environment
`dev` explicitly; changing the environment requires updating the workflows
and their OIDC configuration.
Windows users can run the Bash script through Git Bash or WSL.

```sh
bash scripts/bootstrap-azure.sh
```

The script uses the active Azure subscription/tenant and the checkout's GitHub
repository. Resource names retain the previous subscription/tenant/environment
hash algorithm. Changing any of those inputs changes the suffix and the
resulting resource names.

Bootstrap creates the resource group, deployment and runtime UAMIs,
resource-group-scoped `Contributor` and `User Access Administrator` assignments,
GitHub OIDC federation, the Easy Auth Entra application and service principal,
and its runtime-UAMI federation. It then runs `az deployment group create`
and configures the GitHub environment.

The deployment identity also receives Search Service Contributor on Search
for index creation. Runtime data-plane roles remain defined in Bicep.
GitHub Actions does not need Graph permissions or a client secret.

Bootstrap reads the repository's GitHub OIDC subject configuration before
creating Azure resources. It uses the configured subject prefix, including
owner and repository IDs when immutable subjects are enabled, followed by
`:environment:<environment>`. Legacy default subjects remain supported.
Custom subject templates stop bootstrap and require separate federation setup.
If GitHub's subject configuration changes after bootstrap, update the deployment
UAMI's `github` federated credential to match before running either workflow.

Bootstrap writes these environment secrets:

```text
AZURE_CLIENT_ID
AZURE_TENANT_ID
AZURE_SUBSCRIPTION_ID
AZURE_DEPLOYER_PRINCIPAL_ID
OCRECIPE_ENTRA_CLIENT_ID
```

It writes these environment variables:

```text
AZURE_RESOURCE_GROUP
OCRECIPE_ENVIRONMENT
OCRECIPE_RESOURCE_SUFFIX
```

Both workflows read the GitHub variables and target `dev`; they do not
re-read bootstrap's settings from the parameter file. After bootstrap, changes
to the file do not update the GitHub variables. Plan any configuration change
and update the affected GitHub settings separately rather than rerunning
bootstrap. No branch restrictions or approval rules are created.

GitHub stores the two identity IDs as secrets as requested, but they are
identifiers, not credentials. Azure resource configuration and deployment
metadata can still expose them to authorized Azure readers. If an older GitHub
environment contains variables with those names, remove the old variables
after configuring the secrets.

The `dev` GitHub environment is distinct from an existing `azure-test` or
`test` environment. Its secrets and OIDC federation are not copied automatically.
Using `dev` also changes the environment-dependent suffix and resource names;
it does not migrate existing test resources or data.

Bootstrap finds the Easy Auth app registration by the exact display name
`ocrecipe <environment>`. If one exists, it warns and reuses it without changing
its sign-in settings or redirect URIs. Multiple matches stop the script so you
can resolve the ambiguity. A missing service principal or runtime federation is
created; an existing runtime federation is reused only if its issuer, subject,
and audience match this deployment. A conflicting federation stops the script
without changing its trust configuration.

Bootstrap is not a general migration tool and has no ownership checks or
dry-run mode. Ensure any reused application belongs to this deployment and has
the expected Easy Auth settings and callback URI. Azure and GitHub commands
expose their native failures and stop the script. If another step fails, resume
at that command using the values already created.

After bootstrap, run **Deploy Azure infrastructure** once to initialize the
Search index, then **Deploy Azure application** to publish the website.

## Ongoing deployment

`infra/main.bicep` targets the resource group created during bootstrap.
Set the same values stored in the GitHub environment for local infrastructure
deployment:

```sh
export AZURE_RESOURCE_GROUP="$(gh variable get AZURE_RESOURCE_GROUP --env dev)"
export OCRECIPE_ENVIRONMENT="$(gh variable get OCRECIPE_ENVIRONMENT --env dev)"
export OCRECIPE_RESOURCE_SUFFIX="$(gh variable get OCRECIPE_RESOURCE_SUFFIX --env dev)"
export AZURE_DEPLOYER_PRINCIPAL_ID="<deployment-UAMI-principal-id>"
export OCRECIPE_ENTRA_CLIENT_ID="<Easy-Auth-application-client-id>"

az deployment group create --name ocrecipe \
  --resource-group "$AZURE_RESOURCE_GROUP" \
  --parameters infra/main.dev.bicepparam
node scripts/search-bootstrap.mjs \
  "https://srch-ocrecipe-${OCRECIPE_ENVIRONMENT}-${OCRECIPE_RESOURCE_SUFFIX}.search.windows.net"
```

The local Azure identity needs Search Service Contributor for index creation.
The Search command retries transient failures and RBAC propagation responses
up to 20 attempts, 30 seconds apart. Other failures surface unchanged.
Azure CLI retains its native service retries.
Search schema changes that need existing documents reindexed require a
separate Cosmos-to-Search reconciliation; deployment no longer replays recipes.

### Automated GitHub deployment

Two workflows deploy from `main`:

- **Deploy Azure application** runs for application/build/package changes under
  `web/**`, `server/**`, `shared/**`, and package/build inputs. It runs
  `npm ci`, `npm run build`, and `npm prune --omit=dev`, creates a standard ZIP,
  and uploads it with `az webapp deploy`. Packaging runs on Linux so native
  dependencies match App Service.
- **Deploy Azure infrastructure** runs for `infra/**`, the Search index
  definition/bootstrap, and package manifests. It runs
  `az deployment group create`, then creates or updates the Search index.

Each workflow also supports **Run workflow** (`workflow_dispatch`). Changes to
shared deployment paths can trigger both workflows. There is no concurrency
guard or automatic ordering between them. Run infrastructure before
application for initial setup or schema-dependent changes. README-only changes
do not deploy.

Both workflows
request only `contents: read` and `id-token: write`, and `azure/login@v2`
exchanges the environment-bound token without a client secret. The
`AZURE_RESOURCE_GROUP` variable selects the group, and the environment and
suffix variables determine resource names. There are no wrapper checks,
readiness polling, or custom error envelopes. Provision and configure the
`dev` environment before running either workflow.

For an already bootstrapped environment, do not rerun bootstrap to adopt the
new workflows. Plan the transition to `dev` explicitly, including resource
names, data, OIDC federation, GitHub variables, and all five secrets.

## Local development and validation

```sh
npm ci
npm run dev
```

Local `dev` runs the Express and Vite workspaces independently. Azure-backed
operations are intentionally unavailable without their service configuration.
Use the local-only fixture-auth shell for browser testing:

```sh
npm run dev:e2e
# http://127.0.0.1:5173
```

Quality commands:

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm start                # serves the production bundle; requires Azure config for data
npm run test:e2e
az bicep build --file infra/main.bicep
az bicep build-params --file infra/main.dev.bicepparam
```

`main.dev.bicepparam` contains the resource-group and environment settings read
by bootstrap. Its deployment parameters read the environment name, stable
resource-name suffix, Easy Auth client ID, and deployment principal ID from
environment variables. Bicep derives resource names and supplies service
defaults. Set temporary values in the current shell before running
`build-params`.

To evaluate the deployed model without committing private recipe images, create
a local manifest outside the repository with `name`, `imagePath`, `contentType`,
and expected title/ingredient/instruction anchors, excluded neighboring text,
and absent fields. Then run:

```sh
export AZURE_OPENAI_SHORT_CONTEXT_MAX_INPUT_TOKENS="<current-pricing-threshold>"
npm run evaluate:recipe-parser --workspace @ocrecipe/server -- \
  /absolute/path/to/recipe-evaluation.json
```

The command emits pass/fail checks and input-token counts only; it does not
print source images or model proposal content.

Install Playwright Chromium with `npx playwright install chromium` if no
browser is already configured. Targeted alternatives are `npm run test:unit`,
`npm run test:web`, `npm run test:app`, and `npm run test:scripts`.

### Pull request checks

Every eligible pull request runs the `App validation` (lint, type checks, tests, and
build), `Infra validation` (template and parameter compilation), and `Dependency review`
checks, regardless of changed paths. Dependency Review fails on newly introduced
versions with known vulnerabilities across runtime, development, and unknown
dependency scopes. These checks don't deploy to Azure.

Once `App validation` and `Infra validation` pass on the rollout PR, replace
the old required checks (`validate` and `bicep`) with the new names in one
edit to the `main` ruleset, then merge the rollout PR. Don't remove the old
requirements without adding the replacements.

After the merge, refresh older PRs with a new commit or branch update. For
Dependabot PRs, comment `@dependabot rebase`. Confirm both renamed checks report
on docs-only, lockfile-only Dependabot, and infra-only PRs. Before making
`Dependency review` required, confirm it passes on a clean dependency diff and
fails on a diff that GitHub flags for a newly introduced vulnerability. Use an
isolated test repository for the failure case if no existing PR fits.

## Data, ownership, and retention

- Easy Auth permits anonymous site and public recipe GET traffic in Azure.
  Draft, mutation, image replacement, publish, delete, and status paths still
  require a valid same-tenant identity; a 401 on those routes means the request
  did not carry one.
- Published recipes are private by default. Missing visibility on legacy
  Cosmos records is also interpreted as private. A recipe is readable without
  sign-in only after its owner explicitly sets visibility to public.
- Signed-in users can see public recipes plus their own private recipes.
  Ownership remains bound to the creator's Entra object ID.
- Drafts and their images are creator-private. The server derives identity from
  Easy Auth and rejects client-supplied ownership/audit fields.
- Unpublished drafts expire after 30 days. The periodic cleanup tombstones
  expired drafts and removes their images.
- Recipe proposal parsing sends only the normalized image to the
  configured Azure OpenAI resource over its managed-identity endpoint. The
  application stores neither an API key nor a public image/SAS URL. Azure
  OpenAI uses the default abuse-monitoring posture: prompts and completions
  flagged by the content-filtering system may be retained and sampled for
  automated or authorized human review. OCRecipe does not claim modified abuse
  monitoring. Azure's current published model/data-handling terms govern that
  processing.
- Blob and container soft-delete retention is 7 days. Deleted image bytes are
  not directly addressable by users during that interval.
- Recipe images are served through the same public-or-owner authorization as
  recipe details. Direct Blob access is intentionally denied.

### Images

Uploads are server-validated to match their declared MIME type. Supported
formats are JPEG, PNG, GIF, BMP, WEBP, ICO, TIFF, and MPO. The application
allows at most 10 MiB (`10,485,760` bytes), with each dimension from 51 through
16,000 pixels. JPEG, PNG, GIF, TIFF, WEBP, and MPO are normalized in memory for model input.
BMP and ICO return a typed `PARSER_IMAGE_UNSUPPORTED` failure, leaving the
draft editable without a generated proposal. The original image is always
stored unchanged.

## Search consistency and recovery

Search supports BM25 keyword ranking, filters, facets, sorting, A–Z navigation,
push `mergeOrUpload` writes, and deletes through managed-identity RBAC. The
Serverless tier scales compute to zero and has a managed-service read/write SLA.
The application does not use semantic ranking, suggestions, or autocomplete.

Serverless limits are:

- 10 GB per index.
- 50 search queries/second per index.
- 5 indexing write requests/second per index.

Cosmos writes are authoritative. A publish, update, or delete is never reported
as a clean Search success when its post-Cosmos operation is pending. The
Always On worker scans pending records about every 15 seconds, using
exponential backoff for at most 10 attempts within 30 minutes. A deleted
tombstone is rechecked before Search results are returned, so a stale Search
hit is hidden even during delayed cleanup. `cleanupFailed` is terminal; it does
not silently recover. Restore Search, inspect the safe category-only
diagnostics, and perform a controlled reconciliation/reindex rather than
discarding authoritative Cosmos data.

Changing from Serverless to a Dedicated tier (or the reverse) cannot be done
in place: provision a new Search service, create the versioned index, and reindex
from Cosmos.

## Cost

- **App Service B1:** the recorded East US/East US 2 retail-list reference is
  `$0.017/hour`, approximately `$12.41/month` at 730 hours. This is a fixed
  estimate, varies by offer/region, and is not an invoice total.
- **Search Serverless:** `$0.2712/CU-hour` plus `$0.246/GB-month` at the
  researched list rate. Compute can scale to zero, but actual CU use depends on
  queries and indexing; indexed storage is billed separately.
- **Cosmos:** the lifetime-free account covers 1,000 RU/s and 25 GB. It is
  subscription-limited, region/capacity dependent, and overage or loss of free
  eligibility requires a cost/SKU decision.
- **Azure OpenAI:** the `gpt-6-luna` deployment uses capacity 10 and usage is
  metered by model input/output tokens;
  short-context and long-context requests use different pricing categories.
  The server bounds request size, but validate current Azure pricing and the
  observed token count before treating a deployment as cost-accepted.
- **Storage:** Standard LRS still incurs storage, operation, and network
  charges; soft-deleted bytes can remain billable during their 7-day retention.

Cost Management returned no usage rows for the new deployment before billing
ingestion caught up, so there is no defensible actual spend total. Do not infer
one from the list rates; revisit Cost Management after ingestion and compare
the B1, Search CU, and indexed-storage meters.

## Teardown

Teardown is manual. Run the native commands with the resource group and Easy
Auth client ID you intend to remove:

```sh
az ad app delete --id "$OCRECIPE_ENTRA_CLIENT_ID"
az group delete --name "$AZURE_RESOURCE_GROUP" --yes
```

The group deletion removes the deployment UAMI, runtime UAMI, and application
resources. GitHub environment configuration is intentionally not deleted.
Remove those secrets and variables separately when the environment is retired.
Set `GITHUB_ENVIRONMENT` to the actual existing GitHub environment name;
older deployments may use `azure-test`.

```sh
GITHUB_ENVIRONMENT="dev"
gh secret delete AZURE_CLIENT_ID --env "$GITHUB_ENVIRONMENT"
gh secret delete AZURE_TENANT_ID --env "$GITHUB_ENVIRONMENT"
gh secret delete AZURE_SUBSCRIPTION_ID --env "$GITHUB_ENVIRONMENT"
gh secret delete AZURE_DEPLOYER_PRINCIPAL_ID --env "$GITHUB_ENVIRONMENT"
gh secret delete OCRECIPE_ENTRA_CLIENT_ID --env "$GITHUB_ENVIRONMENT"
gh variable delete AZURE_RESOURCE_GROUP --env "$GITHUB_ENVIRONMENT"
gh variable delete OCRECIPE_ENVIRONMENT --env "$GITHUB_ENVIRONMENT"
gh variable delete OCRECIPE_RESOURCE_SUFFIX --env "$GITHUB_ENVIRONMENT"
```

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Graph rejects bootstrap or destroy | Verify the local operator has active application-management authority, such as Cloud Application Administrator or an appropriate Microsoft Graph permission. Ongoing GitHub deployments do not call Graph or create client secrets. |
| Bicep/SKU/capacity/provider error | Confirm Bicep is current, providers are registered, Search is `serverless` in East US, App Service/Cosmos are East US 2, and the selected B1/free-tier SKUs have regional capacity. Do not silently change regions or tiers. |
| B1 regional quota is 0 | Request/increase B1 and total regional App Service VM quota in East US 2. Do not move Search from East US or introduce VNet/peering to solve a quota error. |
| RBAC 403 after deploy | Search index creation retries for up to 20 attempts. For other commands, allow assignments to propagate and rerun the failed command. Persistent 403 responses require fixing the role, scope, or identity. |
| Recipe proposal returns 429/throttle | Respect the Azure OpenAI rate-limit response, pause uploads, and verify model capacity/quota. The API returns a retryable proposal-throttled error. |
| Recipe proposal is absent | The draft remains editable. Inspect the typed parser error; common causes are model throttling, timeout, refusal, content filtering, invalid structured output, or unsupported BMP/ICO model input. |
| Azure OpenAI returns 403 | Verify the UAMI has `Cognitive Services OpenAI User` on the OpenAI account and allow up to five minutes for role propagation. Do not add an API key as a workaround. |
| Azure OpenAI model deployment fails | Keep the `gpt-6-luna` `2026-09-22` Data Zone Standard deployment name/model/version and East US region aligned, then resolve subscription quota or capacity. Do not silently switch models or deployment types. |
| Search returns 429 or 503 | Serverless is throttling at 50 searches or 5 indexing writes/second/index. Reduce concurrency/churn, honor backoff, keep updates small, and wait for pending reconciliation. |
| Recipe says indexing/cleanup pending | Allow the 15-second worker and its 10-attempt/30-minute budget. Check Search availability and RBAC. `cleanupFailed` is terminal and requires controlled operator reconciliation; restarting does not erase that state. |
| 403 or 404 for another user's content | Expected when caller rules apply: non-owner mutations are 403; private/missing draft, recipe, or image paths are 404 to avoid disclosing existence. Confirm the signed-in Entra object ID and recipe visibility. |
| Easy Auth callback has `AADSTS700054` | Enable ID-token issuance on the existing Entra app with `az ad app update --id "$OCRECIPE_ENTRA_CLIENT_ID" --enable-id-token-issuance true`. Use the exact `/.auth/login/aad/callback` URI generated for the app. |
| Search says `UNKNOWN`/unavailable for valid results | Deploy the latest server build. The Azure SDK can materialize `Edm.DateTimeOffset` values as JavaScript `Date`; they must be normalized before the shared ISO contract validates the result. Do not change the Search field type as a workaround. |
| Search rejects an incompatible schema update | Azure validates the index update. Provision a new index/version and reindex from Cosmos for incompatible changes. |

## Residual MVP limitations

- No custom domain or custom-domain certificate.
- No private networking. The web app and managed services have public endpoints;
  access relies on Easy Auth, MI, and RBAC.
- No production application HA: B1 is one instance, Storage is LRS, Cosmos
  failover is disabled, and this deployment has no redundant web worker or
  multi-region failover design.
- No admin transfer/takedown or departed-creator recovery flow. Published
  ownership remains bound to the creator object ID.
- `gpt-6-luna` proposal quality is not accepted until the private approved
  image evaluation passes. Synthetic/unit fixtures prove contract behavior only.
- Bootstrap uses Bash; live execution through Git Bash or WSL is unverified.
- The deployed anonymous public-recipe and public-image acceptance check remains
  deferred, alongside the second-tester non-owner/private-image check, and is
  not replaced by local integration tests.
