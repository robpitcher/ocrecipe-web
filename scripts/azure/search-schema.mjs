export function createRecipeSearchIndex() {
  return {
    name: "recipes-v1",
    description: "ocrecipe recipes schema v1",
    fields: [
      { name: "id", type: "Edm.String", key: true },
      { name: "tenantId", type: "Edm.String", filterable: true },
      { name: "ownerObjectId", type: "Edm.String", filterable: true },
      { name: "ownerDisplayName", type: "Edm.String" },
      { name: "isPublic", type: "Edm.Boolean", filterable: true },
      { name: "title", type: "Edm.String", searchable: true },
      { name: "normalizedTitle", type: "Edm.String", sortable: true },
      { name: "description", type: "Edm.String", searchable: true },
      { name: "ingredients", type: "Collection(Edm.String)", searchable: true },
      { name: "instructions", type: "Collection(Edm.String)", searchable: true },
      { name: "notes", type: "Edm.String", searchable: true },
      {
        name: "categories",
        type: "Collection(Edm.String)",
        searchable: true,
        filterable: true,
        facetable: true
      },
      {
        name: "tags",
        type: "Collection(Edm.String)",
        searchable: true,
        filterable: true,
        facetable: true
      },
      { name: "firstLetter", type: "Edm.String", filterable: true, facetable: true },
      { name: "status", type: "Edm.String", filterable: true, facetable: true },
      { name: "updatedAt", type: "Edm.DateTimeOffset", sortable: true },
      { name: "publishedAt", type: "Edm.DateTimeOffset" },
      { name: "imageId", type: "Edm.String" },
      { name: "imageContentType", type: "Edm.String" }
    ].map(field => ({
      key: false,
      hidden: false,
      searchable: false,
      filterable: false,
      sortable: false,
      facetable: false,
      ...field
    }))
  };
}
