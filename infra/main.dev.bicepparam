using './main.bicep'

// Bootstrap reads these values before the resource-group deployment.
#disable-next-line no-unused-vars
var resourceGroupName = 'rg-ocrecipe-dev'
#disable-next-line no-unused-vars
var deploymentEnvironment = 'dev'

param environmentName = readEnvironmentVariable('OCRECIPE_ENVIRONMENT')
param resourceNameSuffix = readEnvironmentVariable('OCRECIPE_RESOURCE_SUFFIX')
param entraClientId = readEnvironmentVariable('OCRECIPE_ENTRA_CLIENT_ID')
param deployerPrincipalId = readEnvironmentVariable('AZURE_DEPLOYER_PRINCIPAL_ID')
