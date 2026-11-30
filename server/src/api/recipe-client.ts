import {
  deletedRecipeClientSchema,
  draftRecipeClientSchema,
  publishedRecipeClientSchema,
  recipeListItemClientSchema,
  type AuthenticatedUser,
  type DeletedRecipeClient,
  type DeletedRecipeServer,
  type DraftRecipeClient,
  type DraftRecipeServer,
  type ImageMetadata,
  type PublishedRecipeClient,
  type PublishedRecipeServer,
  type RecipeListItemClient,
  type ServerImageMetadata
} from "@ocrecipe/shared";
import { recipeFirstLetter } from "../repositories/recipe-search-projection.js";

function toClientImage(
  image: ServerImageMetadata | undefined
): ImageMetadata | undefined {
  return image === undefined
    ? undefined
    : {
        id: image.id,
        contentType: image.contentType,
        byteLength: image.byteLength,
        width: image.width,
        height: image.height,
        uploadedAt: image.uploadedAt
      };
}

function editableContent(
  recipe: DraftRecipeServer | PublishedRecipeServer
) {
  return {
    title: recipe.title,
    ...(recipe.description === undefined
      ? {}
      : { description: recipe.description }),
    ingredients: [...recipe.ingredients],
    instructions: [...recipe.instructions],
    categories: [...recipe.categories],
    tags: [...recipe.tags],
    ...(recipe.timing === undefined
      ? {}
      : { timing: { ...recipe.timing } }),
    ...(recipe.servings === undefined
      ? {}
      : { servings: recipe.servings }),
    ...(recipe.notes === undefined ? {} : { notes: recipe.notes }),
    ...(recipe.source === undefined ? {} : { source: recipe.source })
  };
}

function isOwner(
  user: AuthenticatedUser | undefined,
  recipe:
    | DraftRecipeServer
    | PublishedRecipeServer
    | DeletedRecipeServer
): boolean {
  return (
    user !== undefined &&
    user.tenantId === recipe.tenantId &&
    user.objectId === recipe.ownerObjectId
  );
}

export function toDraftRecipeClient(
  user: AuthenticatedUser,
  recipe: DraftRecipeServer
): DraftRecipeClient {
  const image = toClientImage(recipe.image);

  return draftRecipeClientSchema.parse({
    id: recipe.id,
    ownerDisplayName: recipe.ownerDisplayName,
    isOwner: isOwner(user, recipe),
    createdAt: recipe.createdAt,
    updatedAt: recipe.updatedAt,
    version: recipe.version,
    status: "draft",
    ...editableContent(recipe),
    ...(image === undefined ? {} : { image }),
    ocr: structuredClone(recipe.ocr),
    searchSync: { status: recipe.searchSync.status },
    draftRetentionDays: recipe.draftRetentionDays,
    expiresAt: recipe.expiresAt
  });
}

export function toPublishedRecipeClient(
  user: AuthenticatedUser | undefined,
  recipe: PublishedRecipeServer
): PublishedRecipeClient {
  const image = toClientImage(recipe.image);

  return publishedRecipeClientSchema.parse({
    id: recipe.id,
    ownerDisplayName: recipe.ownerDisplayName,
    isOwner: isOwner(user, recipe),
    createdAt: recipe.createdAt,
    updatedAt: recipe.updatedAt,
    version: recipe.version,
    status: "published",
    visibility: recipe.visibility,
    ...editableContent(recipe),
    ...(image === undefined ? {} : { image }),
    publishedAt: recipe.publishedAt,
    searchSync: { status: recipe.searchSync.status }
  });
}

export function toPublishedRecipeListItemClient(
  user: AuthenticatedUser | undefined,
  recipe: PublishedRecipeServer,
  searchScore?: number
): RecipeListItemClient {
  const image = toClientImage(recipe.image);

  return recipeListItemClientSchema.parse({
    id: recipe.id,
    title: recipe.title,
    ...(recipe.description === undefined
      ? {}
      : { description: recipe.description }),
    categories: [...recipe.categories],
    tags: [...recipe.tags],
    ...(recipe.timing === undefined
      ? {}
      : { timing: { ...recipe.timing } }),
    ...(recipe.servings === undefined
      ? {}
      : { servings: recipe.servings }),
    ownerDisplayName: recipe.ownerDisplayName,
    isOwner: isOwner(user, recipe),
    visibility: recipe.visibility,
    ...(image === undefined ? {} : { image }),
    firstLetter: recipeFirstLetter(recipe.title),
    publishedAt: recipe.publishedAt,
    updatedAt: recipe.updatedAt,
    version: recipe.version,
    ...(searchScore === undefined ? {} : { searchScore }),
    searchSync: { status: recipe.searchSync.status }
  });
}

export function toDeletedRecipeClient(
  user: AuthenticatedUser,
  recipe: DeletedRecipeServer
): DeletedRecipeClient {
  return deletedRecipeClientSchema.parse({
    id: recipe.id,
    ownerDisplayName: recipe.ownerDisplayName,
    isOwner: isOwner(user, recipe),
    createdAt: recipe.createdAt,
    updatedAt: recipe.updatedAt,
    version: recipe.version,
    status: "deleted",
    ...(recipe.publishedAt === undefined
      ? {}
      : { publishedAt: recipe.publishedAt }),
    deletedAt: recipe.deletedAt,
    cleanup: { ...recipe.cleanup },
    searchSync: { status: recipe.searchSync.status }
  });
}
