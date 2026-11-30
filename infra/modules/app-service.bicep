targetScope = 'resourceGroup'

@description('Name of the Linux App Service plan.')
param appServicePlanName string

@description('Name of the Linux Web App.')
param webAppName string

@description('Resource ID of the user-assigned identity attached to the Web App.')
param userAssignedIdentityResourceId string

@description('Client ID of the user-assigned identity used for Azure SDK and Easy Auth FIC assertions.')
param userAssignedIdentityClientId string

@description('Application client ID of the single-tenant Entra registration.')
param entraClientId string

@description('Microsoft Entra tenant ID that issues tokens for the application.')
param entraTenantId string

@description('Cosmos DB account name.')
param cosmosAccountName string

@description('Cosmos DB account endpoint.')
param cosmosAccountEndpoint string

@description('Cosmos DB database name.')
param cosmosDatabaseName string

@description('Cosmos DB recipe container name.')
param cosmosContainerName string

@description('Storage account name.')
param storageAccountName string

@description('Storage Blob endpoint.')
param storageBlobEndpoint string

@description('Private recipe image container name.')
param storageContainerName string

@description('Azure OpenAI v1 endpoint.')
param openAiEndpoint string

@description('Azure OpenAI recipe model deployment name.')
param recipeModelDeploymentName string

@description('Azure AI Search service name.')
param searchServiceName string

@description('Azure AI Search service endpoint.')
param searchServiceEndpoint string

@description('Linux Node runtime stack.')
@allowed([
  'NODE|22-lts'
  'NODE|24-lts'
])
param nodeLinuxFxVersion string

@description('Azure region for App Service resources.')
param appServiceLocation string

@description('Tags inherited from the resource-group deployment.')
param resourceTags object

resource appServicePlan 'Microsoft.Web/serverfarms@2024-11-01' = {
  name: appServicePlanName
  location: appServiceLocation
  tags: resourceTags
  kind: 'linux'
  sku: {
    capacity: 1
    family: 'B'
    name: 'B1'
    size: 'B1'
    tier: 'Basic'
  }
  properties: {
    reserved: true
  }
}

resource webApp 'Microsoft.Web/sites@2024-11-01' = {
  name: webAppName
  location: appServiceLocation
  tags: resourceTags
  kind: 'app,linux'
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${userAssignedIdentityResourceId}': {}
    }
  }
  properties: {
    clientAffinityEnabled: false
    httpsOnly: true
    publicNetworkAccess: 'Enabled'
    serverFarmId: appServicePlan.id
  }
}

resource webConfig 'Microsoft.Web/sites/config@2024-11-01' = {
  name: 'web'
  parent: webApp
  properties: {
    alwaysOn: true
    ftpsState: 'Disabled'
    http20Enabled: true
    linuxFxVersion: nodeLinuxFxVersion
    minTlsVersion: '1.2'
    scmMinTlsVersion: '1.2'
  }
}

resource webAppSettings 'Microsoft.Web/sites/config@2024-11-01' = {
  name: 'appsettings'
  parent: webApp
  properties: {
    AZURE_CLIENT_ID: userAssignedIdentityClientId
    AZURE_OPENAI_ENDPOINT: openAiEndpoint
    AZURE_OPENAI_RECIPE_DEPLOYMENT: recipeModelDeploymentName
    AZURE_TENANT_ID: entraTenantId
    BROWSE_PAGE_SIZE: '24'
    BROWSE_PAGE_SIZE_MAX: '100'
    COSMOS_ACCOUNT_ENDPOINT: cosmosAccountEndpoint
    COSMOS_ACCOUNT_NAME: cosmosAccountName
    COSMOS_CONTAINER_NAME: cosmosContainerName
    COSMOS_DATABASE_NAME: cosmosDatabaseName
    DRAFT_RETENTION_DAYS: '30'
    IMAGE_MAX_BYTES: '10485760'
    NODE_ENV: 'production'
    RECIPE_PROPOSAL_TIMEOUT_SECONDS: '30'
    OVERRIDE_USE_MI_FIC_ASSERTION_CLIENTID: userAssignedIdentityClientId
    PORT: '3000'
    SEARCH_INDEX_NAME: 'recipes-v1'
    SEARCH_SERVICE_ENDPOINT: searchServiceEndpoint
    SEARCH_SERVICE_NAME: searchServiceName
    SEARCH_SYNC_MAX_ATTEMPTS: '10'
    SEARCH_SYNC_WINDOW_MINUTES: '30'
    STORAGE_ACCOUNT_NAME: storageAccountName
    STORAGE_BLOB_ENDPOINT: storageBlobEndpoint
    STORAGE_CONTAINER_NAME: storageContainerName
  }
}

resource authSettings 'Microsoft.Web/sites/config@2024-11-01' = {
  name: 'authsettingsV2'
  parent: webApp
  properties: {
    globalValidation: {
      excludedPaths: []
      requireAuthentication: false
      unauthenticatedClientAction: 'AllowAnonymous'
    }
    httpSettings: {
      requireHttps: true
    }
    identityProviders: {
      azureActiveDirectory: {
        enabled: true
        registration: {
          clientId: entraClientId
          clientSecretSettingName: 'OVERRIDE_USE_MI_FIC_ASSERTION_CLIENTID'
          openIdIssuer: '${environment().authentication.loginEndpoint}${entraTenantId}/v2.0'
        }
        validation: {
          allowedAudiences: [
            entraClientId
          ]
        }
      }
    }
    login: {
      tokenStore: {
        enabled: true
      }
    }
    platform: {
      enabled: true
      runtimeVersion: '~1'
    }
  }
}

output name string = appServicePlan.name
output webAppName string = webApp.name
output webAppHostName string = webApp.properties.defaultHostName
