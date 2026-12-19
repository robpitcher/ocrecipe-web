#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation.
# SPDX-License-Identifier: MIT

set -euo pipefail

usage() {
  printf 'Usage: %s\n' "${0##*/}" >&2
}

main() {
  if (( $# != 0 )); then
    usage
    return 2
  fi

  local parameter_file='infra/main.dev.bicepparam'
  local resource_group environment
  local repository github_subject_prefix subscription_id tenant_id suffix resource_base
  local deployment_principal_id deployment_client_id runtime_principal_id
  local entra_client_id scope service_principal_id runtime_credential
  local runtime_credential_matches

  resource_group=$(sed -nE \
    "s/^[[:space:]]*var[[:space:]]+resourceGroupName[[:space:]]*=[[:space:]]*'([^']+)'[[:space:]]*(\/\/.*)?$/\1/p" \
    "${parameter_file}")
  environment=$(sed -nE \
    "s/^[[:space:]]*var[[:space:]]+deploymentEnvironment[[:space:]]*=[[:space:]]*'([^']+)'[[:space:]]*(\/\/.*)?$/\1/p" \
    "${parameter_file}")
  local group_pattern='^[[:alnum:]_.()-]+$'
  local environment_pattern='^[a-z0-9]+(-[a-z0-9]+)*$'
  if [[ ! "${resource_group}" =~ ${group_pattern} ||
        ${#resource_group} -gt 90 || "${resource_group}" == *. ||
        ! "${environment}" =~ ${environment_pattern} ]]; then
    printf 'Expected one valid resourceGroupName and deploymentEnvironment literal in %s\n' \
      "${parameter_file}" >&2
    return 2
  fi

  repository=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
  github_subject_prefix=$(gh api \
    "repos/${repository}/actions/oidc/customization/sub" --jq '
      if .use_default != true then
        error("Bootstrap requires the default GitHub OIDC subject template")
      elif .use_immutable_subject == true then
        if (.sub_claim_prefix | type) == "string" and
           (.sub_claim_prefix | startswith("repo:")) then
          .sub_claim_prefix
        else
          error("GitHub immutable OIDC subject prefix is missing or invalid")
        end
      else
        .sub_claim_prefix // ""
      end')
  if [[ -z "${github_subject_prefix}" ]]; then
    github_subject_prefix="repo:${repository}"
  fi
  subscription_id=$(az account show --query id -o tsv)
  tenant_id=$(az account show --query tenantId -o tsv)
  if [[ -z "${subscription_id}" || -z "${tenant_id}" ]]; then
    printf 'Azure account must have a subscription and tenant ID\n' >&2
    return 1
  fi
  suffix=$(node --input-type=module -e '
    import { createHash } from "node:crypto";
    console.log(createHash("sha256")
      .update(process.argv.slice(1).map(value => value.toLowerCase()).join("|"))
      .digest("hex").slice(0, 12));
  ' "${subscription_id}" "${tenant_id}" "${environment}")
  resource_base="ocrecipe-${environment}-${suffix}"
  scope="/subscriptions/${subscription_id}/resourceGroups/${resource_group}"

  az group create --name "${resource_group}" --location eastus --output none
  deployment_principal_id=$(az identity create \
    --resource-group "${resource_group}" --name "id-deploy-${resource_base}" \
    --location eastus --query principalId -o tsv)
  deployment_client_id=$(az identity show \
    --resource-group "${resource_group}" --name "id-deploy-${resource_base}" \
    --query clientId -o tsv)
  runtime_principal_id=$(az identity create \
    --resource-group "${resource_group}" --name "id-${resource_base}" \
    --location eastus --query principalId -o tsv)

  az role assignment create --assignee-object-id "${deployment_principal_id}" \
    --assignee-principal-type ServicePrincipal --role Contributor \
    --scope "${scope}" --output none
  az role assignment create --assignee-object-id "${deployment_principal_id}" \
    --assignee-principal-type ServicePrincipal --role "User Access Administrator" \
    --scope "${scope}" --output none
  az identity federated-credential create \
    --resource-group "${resource_group}" \
    --identity-name "id-deploy-${resource_base}" --name github \
    --issuer https://token.actions.githubusercontent.com \
    --subject "${github_subject_prefix}:environment:${environment}" \
    --audiences api://AzureADTokenExchange --output none

  entra_client_id=$(az ad app list \
    --filter "displayName eq 'ocrecipe ${environment}'" \
    --query '[].appId' -o tsv)
  if [[ "${entra_client_id}" == *$'\n'* || "${entra_client_id}" == *$'\t'* ]]; then
    printf 'Multiple app registrations named ocrecipe %s found; resolve duplicates before continuing\n' \
      "${environment}" >&2
    return 1
  fi
  if [[ -n "${entra_client_id}" ]]; then
    printf 'Warning: Existing app registration ocrecipe %s found; proceeding with it and preserving its configuration\n' \
      "${environment}" >&2
  else
    entra_client_id=$(az ad app create --display-name "ocrecipe ${environment}" \
      --sign-in-audience AzureADMyOrg --requested-access-token-version 2 \
      --enable-id-token-issuance true --enable-access-token-issuance false \
      --web-redirect-uris \
      "https://app-${resource_base}.azurewebsites.net/.auth/login/aad/callback" \
      --query appId -o tsv)
  fi
  service_principal_id=$(az ad sp list \
    --filter "appId eq '${entra_client_id}'" --query '[].id' -o tsv)
  if [[ -z "${service_principal_id}" ]]; then
    az ad sp create --id "${entra_client_id}" --output none
  fi

  runtime_credential=$(az ad app federated-credential list \
    --id "${entra_client_id}" --query "[?name == 'runtime'].id" -o tsv)
  if [[ -n "${runtime_credential}" ]]; then
    runtime_credential_matches=$(az ad app federated-credential show \
      --id "${entra_client_id}" --federated-credential-id "${runtime_credential}" \
      --query "issuer == 'https://login.microsoftonline.com/${tenant_id}/v2.0' && subject == '${runtime_principal_id}' && audiences == ['api://AzureADTokenExchange']" \
      -o tsv)
    if [[ "${runtime_credential_matches}" != true ]]; then
      printf 'Existing runtime federation differs from this deployment; resolve it before continuing\n' >&2
      return 1
    fi
  else
    az ad app federated-credential create --id "${entra_client_id}" \
      --parameters "{
        \"name\": \"runtime\",
        \"issuer\": \"https://login.microsoftonline.com/${tenant_id}/v2.0\",
        \"subject\": \"${runtime_principal_id}\",
        \"audiences\": [\"api://AzureADTokenExchange\"]
      }" --output none
  fi

  OCRECIPE_ENVIRONMENT="${environment}" \
  OCRECIPE_RESOURCE_SUFFIX="${suffix}" \
  OCRECIPE_ENTRA_CLIENT_ID="${entra_client_id}" \
  AZURE_DEPLOYER_PRINCIPAL_ID="${deployment_principal_id}" \
    az deployment group create --name ocrecipe \
      --resource-group "${resource_group}" \
      --parameters "${parameter_file}" --output none

  gh api --method PUT "repos/${repository}/environments/${environment}"
  gh variable set AZURE_RESOURCE_GROUP --repo "${repository}" \
    --env "${environment}" --body "${resource_group}"
  gh variable set OCRECIPE_ENVIRONMENT --repo "${repository}" \
    --env "${environment}" --body "${environment}"
  gh variable set OCRECIPE_RESOURCE_SUFFIX --repo "${repository}" \
    --env "${environment}" --body "${suffix}"
  printf '%s' "${deployment_client_id}" | gh secret set AZURE_CLIENT_ID \
    --repo "${repository}" --env "${environment}"
  printf '%s' "${tenant_id}" | gh secret set AZURE_TENANT_ID \
    --repo "${repository}" --env "${environment}"
  printf '%s' "${subscription_id}" | gh secret set AZURE_SUBSCRIPTION_ID \
    --repo "${repository}" --env "${environment}"
  printf '%s' "${deployment_principal_id}" | gh secret set AZURE_DEPLOYER_PRINCIPAL_ID \
    --repo "${repository}" --env "${environment}"
  printf '%s' "${entra_client_id}" | gh secret set OCRECIPE_ENTRA_CLIENT_ID \
    --repo "${repository}" --env "${environment}"
}

main "$@"
