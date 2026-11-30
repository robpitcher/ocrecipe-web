targetScope = 'resourceGroup'

@description('Environment name used in resource names and tags.')
@minLength(1)
param environmentName string

@description('Stable suffix used to keep resource names globally unique.')
@minLength(1)
param resourceNameSuffix string

@description('Azure region for the managed identity, Search, Storage, and AI services.')
@allowed([
  'eastus'
])
param location string = 'eastus'

@description('Azure region for the App Service plan and Web App.')
@allowed([
  'eastus2'
])
param appServiceLocation string = 'eastus2'

@description('Azure region for the Cosmos DB account.')
@allowed([
  'eastus2'
])
param cosmosLocation string = 'eastus2'

@description('Explicit deterministic name for the user-assigned managed identity.')
@minLength(1)
@maxLength(128)
param userAssignedIdentityName string = 'id-ocrecipe-${environmentName}-${resourceNameSuffix}'

@description('Explicit deterministic name for the App Service plan.')
@minLength(1)
@maxLength(40)
param appServicePlanName string = 'asp-ocrecipe-${environmentName}-${resourceNameSuffix}'

@description('Explicit globally unique deterministic App Service name.')
@minLength(2)
@maxLength(60)
param webAppName string = 'app-ocrecipe-${environmentName}-${resourceNameSuffix}'

@description('Linux Node runtime used by App Service.')
@allowed([
  'NODE|22-lts'
  'NODE|24-lts'
])
param nodeLinuxFxVersion string = 'NODE|24-lts'

@description('Explicit globally unique deterministic Cosmos DB account name.')
@minLength(3)
@maxLength(44)
param cosmosAccountName string = 'cosmosocrecipe${take(replace(environmentName, '-', ''), 10)}${resourceNameSuffix}'

@description('Cosmos DB SQL database name.')
@minLength(1)
param cosmosDatabaseName string = 'ocrecipe'

@description('Cosmos DB recipe container name.')
@minLength(1)
param cosmosContainerName string = 'recipes'

@description('Explicit globally unique deterministic StorageV2 account name.')
@minLength(3)
@maxLength(24)
param storageAccountName string = 'stocrecipe${take(replace(environmentName, '-', ''), 6)}${take(resourceNameSuffix, 8)}'

@description('Private Blob container name used for recipe images.')
@minLength(3)
@maxLength(63)
param storageContainerName string = 'recipe-images'

@description('Explicit globally unique deterministic Azure AI Search service name.')
@minLength(2)
@maxLength(60)
param searchServiceName string = 'srch-ocrecipe-${environmentName}-${resourceNameSuffix}'

@description('Explicit globally unique deterministic Azure OpenAI account name.')
@minLength(2)
@maxLength(64)
param openAiAccountName string = 'oai-ocrecipe-${environmentName}-${resourceNameSuffix}'

@description('Name of the recipe parsing Azure OpenAI model deployment.')
@minLength(1)
@maxLength(64)
param recipeModelDeploymentName string = 'recipe-parser'

@description('Microsoft Entra tenant ID used by Easy Auth. Defaults to the deployment tenant.')
param entraTenantId string = tenant().tenantId

@description('Application client ID of the Easy Auth Entra registration.')
@minLength(1)
param entraClientId string

@description('Object ID of the deployment identity that creates the Search index.')
@minLength(1)
param deployerPrincipalId string

@description('Resource tags for the deployment.')
param resourceTags object = {
  environment: environmentName
  managedBy: 'bicep'
  project: 'ocrecipe'
}

module identity 'modules/identity.bicep' = {
  name: 'ocrecipe-identity'
  params: {
    identityName: userAssignedIdentityName
    location: location
    resourceTags: resourceTags
  }
}

module appService 'modules/app-service.bicep' = {
  name: 'ocrecipe-app-service'
  params: {
    appServicePlanName: appServicePlanName
    cosmosAccountEndpoint: dataServices.?outputs.cosmosAccountEndpoint ?? ''
    cosmosAccountName: dataServices.?outputs.cosmosAccountName ?? ''
    cosmosContainerName: dataServices.?outputs.cosmosContainerName ?? ''
    cosmosDatabaseName: dataServices.?outputs.cosmosDatabaseName ?? ''
    entraClientId: entraClientId
    entraTenantId: entraTenantId
    appServiceLocation: appServiceLocation
    nodeLinuxFxVersion: nodeLinuxFxVersion
    resourceTags: resourceTags
    searchServiceEndpoint: aiServices.?outputs.searchServiceEndpoint ?? ''
    searchServiceName: aiServices.?outputs.searchServiceName ?? ''
    storageAccountName: dataServices.?outputs.storageAccountName ?? ''
    storageBlobEndpoint: dataServices.?outputs.storageBlobEndpoint ?? ''
    storageContainerName: dataServices.?outputs.storageContainerName ?? ''
    userAssignedIdentityClientId: identity.outputs.clientId
    userAssignedIdentityResourceId: identity.outputs.resourceId
    webAppName: webAppName
    openAiEndpoint: aiServices.?outputs.openAiEndpoint ?? ''
    recipeModelDeploymentName: aiServices.?outputs.recipeModelDeploymentName ?? ''
  }
}

module dataServices 'modules/data.bicep' = {
  name: 'ocrecipe-data'
  params: {
    cosmosAccountName: cosmosAccountName
    cosmosContainerName: cosmosContainerName
    cosmosDatabaseName: cosmosDatabaseName
    cosmosLocation: cosmosLocation
    location: location
    resourceTags: resourceTags
    storageAccountName: storageAccountName
    storageContainerName: storageContainerName
    userAssignedIdentityPrincipalId: identity.outputs.principalId
  }
}

module aiServices 'modules/ai-services.bicep' = {
  name: 'ocrecipe-ai'
  params: {
    deployerPrincipalId: deployerPrincipalId
    location: location
    resourceTags: resourceTags
    searchServiceName: searchServiceName
    userAssignedIdentityPrincipalId: identity.outputs.principalId
    openAiAccountName: openAiAccountName
    recipeModelDeploymentName: recipeModelDeploymentName
  }
}

output resourceGroupName string = resourceGroup().name
output userAssignedIdentityName string = identity.outputs.name
output userAssignedIdentityResourceId string = identity.outputs.resourceId
output userAssignedIdentityClientId string = identity.outputs.clientId
output userAssignedIdentityPrincipalId string = identity.outputs.principalId

output appServicePlanName string = appService.outputs.name
output webAppName string = appService.outputs.webAppName
output webAppHostName string = appService.outputs.webAppHostName

output cosmosAccountName string = dataServices.outputs.cosmosAccountName
output cosmosAccountEndpoint string = dataServices.outputs.cosmosAccountEndpoint
output cosmosDatabaseName string = dataServices.outputs.cosmosDatabaseName
output cosmosContainerName string = dataServices.outputs.cosmosContainerName

output storageAccountName string = dataServices.outputs.storageAccountName
output storageBlobEndpoint string = dataServices.outputs.storageBlobEndpoint
output storageContainerName string = dataServices.outputs.storageContainerName

output openAiAccountName string = aiServices.outputs.openAiAccountName
output openAiEndpoint string = aiServices.outputs.openAiEndpoint
output recipeModelDeploymentName string = aiServices.outputs.recipeModelDeploymentName
output searchServiceName string = aiServices.outputs.searchServiceName
output searchServiceEndpoint string = aiServices.outputs.searchServiceEndpoint
