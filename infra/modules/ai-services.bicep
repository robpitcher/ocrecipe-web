targetScope = 'resourceGroup'

@description('Name of the Azure AI Search service.')
param searchServiceName string

@description('Name of the Azure OpenAI account.')
param openAiAccountName string

@description('Name of the recipe parsing model deployment.')
param recipeModelDeploymentName string

@description('Principal ID of the user-assigned managed identity used by the application.')
param userAssignedIdentityPrincipalId string

@description('Object ID of the deployment identity receiving the Search role.')
param deployerPrincipalId string

@description('Azure region for AI resources.')
param location string

@description('Tags inherited from the resource-group deployment.')
param resourceTags object

var cognitiveServicesOpenAiUserRoleDefinitionId = subscriptionResourceId(
  'Microsoft.Authorization/roleDefinitions',
  '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'
)
var searchIndexDataContributorRoleDefinitionId = subscriptionResourceId(
  'Microsoft.Authorization/roleDefinitions',
  '8ebe5a00-799e-43f5-93ac-243d3dce84a7'
)
var searchServiceContributorRoleDefinitionId = subscriptionResourceId(
  'Microsoft.Authorization/roleDefinitions',
  '7ca78c08-252a-4471-8644-bb5ff32d4ba0'
)

resource openAiAccount 'Microsoft.CognitiveServices/accounts@2024-10-01' = {
  name: openAiAccountName
  location: location
  tags: resourceTags
  kind: 'OpenAI'
  sku: {
    name: 'S0'
  }
  properties: {
    customSubDomainName: openAiAccountName
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

resource recipeModelDeployment 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = {
  name: recipeModelDeploymentName
  parent: openAiAccount
  sku: {
    name: 'DataZoneStandard'
    capacity: 10
  }
  properties: {
    model: {
      format: 'OpenAI'
      name: 'gpt-6-luna'
      version: '2026-09-22'
    }
    versionUpgradeOption: 'NoAutoUpgrade'
  }
}

resource openAiUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(
    openAiAccount.id,
    userAssignedIdentityPrincipalId,
    cognitiveServicesOpenAiUserRoleDefinitionId
  )
  scope: openAiAccount
  properties: {
    principalId: userAssignedIdentityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: cognitiveServicesOpenAiUserRoleDefinitionId
  }
}

resource searchService 'Microsoft.Search/searchServices@2026-11-01' = {
  name: searchServiceName
  location: location
  tags: resourceTags
  sku: {
    name: 'serverless'
  }
  properties: {
    disableLocalAuth: true
  }
}

resource searchIndexDataContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(
    searchService.id,
    userAssignedIdentityPrincipalId,
    searchIndexDataContributorRoleDefinitionId
  )
  scope: searchService
  properties: {
    principalId: userAssignedIdentityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: searchIndexDataContributorRoleDefinitionId
  }
}

resource searchBootstrapContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(
    searchService.id,
    deployerPrincipalId,
    searchServiceContributorRoleDefinitionId
  )
  scope: searchService
  properties: {
    principalId: deployerPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: searchServiceContributorRoleDefinitionId
  }
}

output openAiAccountName string = openAiAccount.name
output openAiEndpoint string = openAiAccount.properties.endpoint
output recipeModelDeploymentName string = recipeModelDeployment.name
output searchServiceName string = searchService.name

// Serverless enforces 10 GB/index, 50 search queries/sec/index, and 5 indexing requests/sec/index.
output searchServiceEndpoint string = 'https://${searchService.name}.search.windows.net'
