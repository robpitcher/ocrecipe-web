targetScope = 'resourceGroup'

@description('Name of the user-assigned managed identity.')
param identityName string

@description('Azure region for the managed identity.')
param location string

@description('Tags inherited from the resource-group deployment.')
param resourceTags object

resource userAssignedIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: identityName
  location: location
  tags: resourceTags
}

output name string = userAssignedIdentity.name
output resourceId string = userAssignedIdentity.id
output clientId string = userAssignedIdentity.properties.clientId
output principalId string = userAssignedIdentity.properties.principalId
