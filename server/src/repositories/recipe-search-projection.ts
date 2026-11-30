import {
  publishedRecipeServerSchema,
  type PublishedRecipeServer
} from "@ocrecipe/shared";
import { RecipeRepositoryDataIntegrityError } from "./recipe-repository.js";

export interface PublishedRecipeSearchProjection {
  readonly id: string;
  readonly tenantId: string;
  readonly ownerObjectId: string;
  readonly ownerDisplayName: string;
  readonly isPublic: boolean;
  readonly status: "published";
  readonly title: string;
  readonly normalizedTitle: string;
  readonly description: string | null;
  readonly ingredients: readonly string[];
  readonly instructions: readonly string[];
  readonly notes: string | null;
  readonly categories: readonly string[];
  readonly tags: readonly string[];
  readonly firstLetter: string;
  readonly publishedAt: string;
  readonly updatedAt: string;
  readonly imageId: string | null;
  readonly imageContentType: string | null;
}

export function normalizeRecipeTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .trim()
    .replaceAll(/\s+/gu, " ");
}

export function recipeFirstLetter(title: string): string {
  const match = normalizeRecipeTitle(title).match(/[a-z0-9]/u);
  return match === null ? "0" : match[0].toUpperCase();
}

export function toPublishedRecipeSearchProjection(
  value: PublishedRecipeServer
): PublishedRecipeSearchProjection {
  const result = publishedRecipeServerSchema.safeParse(value);
  if (!result.success) {
    throw new RecipeRepositoryDataIntegrityError();
  }
  const recipe = result.data;

  return {
    id: recipe.id,
    tenantId: recipe.tenantId,
    ownerObjectId: recipe.ownerObjectId,
    ownerDisplayName: recipe.ownerDisplayName,
    isPublic: recipe.visibility === "public",
    status: "published",
    title: recipe.title,
    normalizedTitle: normalizeRecipeTitle(recipe.title),
    description: recipe.description ?? null,
    ingredients: [...recipe.ingredients],
    instructions: [...recipe.instructions],
    notes: recipe.notes ?? null,
    categories: [...recipe.categories],
    tags: [...recipe.tags],
    firstLetter: recipeFirstLetter(recipe.title),
    publishedAt: recipe.publishedAt,
    updatedAt: recipe.updatedAt,
    imageId: recipe.image?.id ?? null,
    imageContentType: recipe.image?.contentType ?? null
  };
}
