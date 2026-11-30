targetScope = 'resourceGroup'

@description('Name of the Cosmos DB account.')
param cosmosAccountName string

@description('Name of the Cosmos DB SQL database.')
param cosmosDatabaseName string

@description('Name of the recipe container.')
param cosmosContainerName string

@description('Name of the StorageV2 account.')
param storageAccountName string

@description('Name of the private image container.')
param storageContainerName string

@description('Principal ID of the user-assigned managed identity used by the application.')
param userAssignedIdentityPrincipalId string

@description('Azure region for Storage and shared data resources.')
param location string

@description('Azure region for the Cosmos DB account.')
@allowed([
  'eastus2'
])
param cosmosLocation string

@description('Tags inherited from the resource-group deployment.')
param resourceTags object

var cosmosDataContributorRoleDefinitionName = '00000000-0000-0000-0000-000000000002'
var storageBlobDataContributorRoleDefinitionId = subscriptionResourceId(
  'Microsoft.Authorization/roleDefinitions',
  'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
)

resource cosmosAccount 'Microsoft.DocumentDB/databaseAccounts@2024-11-15' = {
  name: cosmosAccountName
  location: cosmosLocation
  tags: resourceTags
  kind: 'GlobalDocumentDB'
  properties: {
    capacity: {
      totalThroughputLimit: 1000
    }
    consistencyPolicy: {
      defaultConsistencyLevel: 'Session'
    }
    databaseAccountOfferType: 'Standard'
    disableLocalAuth: true
    enableAutomaticFailover: false
    enableFreeTier: true
    locations: [
      {
        failoverPriority: 0
        isZoneRedundant: false
        locationName: cosmosLocation
      }
    ]
    publicNetworkAccess: 'Enabled'
  }
}

resource cosmosDatabase 'Microsoft.DocumentDB/databaseAccounts/sqlDatabases@2024-11-15' = {
  name: cosmosDatabaseName
  parent: cosmosAccount
  properties: {
    options: {
      throughput: 1000
    }
    resource: {
      id: cosmosDatabaseName
    }
  }
}

resource cosmosContainer 'Microsoft.DocumentDB/databaseAccounts/sqlDatabases/containers@2024-11-15' = {
  name: cosmosContainerName
  parent: cosmosDatabase
  properties: {
    resource: {
      id: cosmosContainerName
      indexingPolicy: {
        automatic: true
        excludedPaths: [
          {
            path: '/*'
          }
        ]
        includedPaths: [
          {
            path: '/tenantId/?'
          }
          {
            path: '/ownerObjectId/?'
          }
          {
            path: '/status/?'
          }
          {
            path: '/title/?'
          }
          {
            path: '/normalizedTitle/?'
          }
          {
            path: '/categories/[]/?'
          }
          {
            path: '/tags/[]/?'
          }
          {
            path: '/createdAt/?'
          }
          {
            path: '/updatedAt/?'
          }
          {
            path: '/publishedAt/?'
          }
          {
            path: '/expiresAt/?'
          }
          {
            path: '/searchSync/status/?'
          }
          {
            path: '/searchSync/indexedVersion/?'
          }
          {
            path: '/searchSync/targetVersion/?'
          }
          {
            path: '/searchSync/nextAttemptAt/?'
          }
        ]
        indexingMode: 'consistent'
      }
      partitionKey: {
        kind: 'Hash'
        paths: [
          '/tenantId'
        ]
        version: 2
      }
    }
  }
}

resource cosmosDataContributorRoleDefinition 'Microsoft.DocumentDB/databaseAccounts/sqlRoleDefinitions@2024-11-15' existing = {
  name: cosmosDataContributorRoleDefinitionName
  parent: cosmosAccount
}

resource cosmosDataContributorAssignment 'Microsoft.DocumentDB/databaseAccounts/sqlRoleAssignments@2024-11-15' = {
  name: guid(cosmosContainerScope, userAssignedIdentityPrincipalId, cosmosDataContributorRoleDefinitionName)
  parent: cosmosAccount
  properties: {
    principalId: userAssignedIdentityPrincipalId
    roleDefinitionId: cosmosDataContributorRoleDefinition.id
    scope: cosmosContainerScope
  }
}

resource storageAccount 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageAccountName
  location: location
  tags: resourceTags
  kind: 'StorageV2'
  sku: {
    name: 'Standard_LRS'
  }
  properties: {
    accessTier: 'Hot'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    defaultToOAuthAuthentication: true
    minimumTlsVersion: 'TLS1_2'
    publicNetworkAccess: 'Enabled'
    supportsHttpsTrafficOnly: true
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  name: 'default'
  parent: storageAccount
  properties: {
    containerDeleteRetentionPolicy: {
      days: 7
      enabled: true
    }
    deleteRetentionPolicy: {
      days: 7
      enabled: true
    }
  }
}

resource imageContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  name: storageContainerName
  parent: blobService
  properties: {
    publicAccess: 'None'
  }
}

resource imageContainerBlobDataContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(imageContainer.id, userAssignedIdentityPrincipalId, storageBlobDataContributorRoleDefinitionId)
  scope: imageContainer
  properties: {
    principalId: userAssignedIdentityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: storageBlobDataContributorRoleDefinitionId
  }
}

var cosmosContainerScope = '${cosmosAccount.id}/dbs/${cosmosDatabase.name}/colls/${cosmosContainer.name}'

output cosmosAccountName string = cosmosAccount.name
output cosmosAccountEndpoint string = cosmosAccount.properties.documentEndpoint
output cosmosDatabaseName string = cosmosDatabase.name
output cosmosContainerName string = cosmosContainer.name
output storageAccountName string = storageAccount.name
output storageBlobEndpoint string = storageAccount.properties.primaryEndpoints.blob
output storageContainerName string = imageContainer.name
