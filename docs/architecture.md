---
title: OCRecipe architecture
description: Deployed application and recipe image-to-publish workflow
---

The [README](../README.md#architecture) shows the Azure runtime services.
The app uses a managed identity and Azure RBAC to access Cosmos DB, Blob
Storage, Azure AI Search, and Azure OpenAI.

## Recipe workflow

This sequence shows the successful proposal and publication path for a
signed-in owner. The app stores the uploaded image, requests a reviewable
proposal, and saves a private draft. The owner reviews the draft and explicitly
publishes it; the app then reconciles Search after saving the published recipe
to Cosmos DB.

```mermaid
sequenceDiagram
  actor Owner
  participant App as React + Express
  participant Blob as Azure Blob Storage
  participant AI as Azure OpenAI
  participant Cosmos as Cosmos DB
  participant Search as Azure AI Search

  Owner->>App: Upload recipe image
  App->>Blob: Store original image
  App->>AI: Request image proposal
  AI-->>App: Return proposal
  App->>Cosmos: Save private draft
  App-->>Owner: Return draft and proposal
  opt Owner edits the draft
    Owner->>App: Save edits
    App->>Cosmos: Update draft
  end
  Owner->>App: Publish draft
  App->>Cosmos: Save published recipe
  App->>Search: Reconcile published recipe index
  App-->>Owner: Return recipe and search sync status
```

If model parsing fails, the app can create an editable draft without a
proposal. Published recipes are private by default, but owners can make them
public. Images stay in private Blob storage and are served through application
routes with the recipe's access rules. Search is a derived index, so
reconciliation can remain pending after the Cosmos write.

For service configuration, identity, and Search recovery, see the
[deployment and operations guide](operations.md).
