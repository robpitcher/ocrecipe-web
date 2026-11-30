import { useState } from "react";
import type { RecipeListItemClient } from "@ocrecipe/shared";
import type { FeaturedState } from "../hooks/useHomeData.js";
import {
  ArrowRightIcon,
  ClockIcon,
  PlusIcon,
  RefreshIcon,
  SparkIcon
} from "./icons.js";
import {
  apiErrorTitle,
  ApiErrorMessage,
  Badge,
  Button,
  Card,
  InlineNotice
} from "./ui/index.js";
import { RecipeCardSkeleton } from "./ui/Skeleton.js";
import {
  EmptyCollectionArt,
  RecipeFallbackArt
} from "./Visuals.js";

interface FeaturedRecipesProps {
  readonly canManage: boolean;
  readonly state: FeaturedState;
  readonly onRetry: () => void;
}

function recipeMinutes(
  recipe: RecipeListItemClient
): number | undefined {
  if (recipe.timing?.totalMinutes !== undefined) {
    return recipe.timing.totalMinutes;
  }

  const prep = recipe.timing?.prepMinutes ?? 0;
  const cook = recipe.timing?.cookMinutes ?? 0;
  const sum = prep + cook;
  return sum > 0 ? sum : undefined;
}

function recipeInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export function RecipeImage({
  recipe
}: {
  readonly recipe: RecipeListItemClient;
}) {
  const [failed, setFailed] = useState(false);

  if (recipe.image === undefined || failed) {
    return (
      <RecipeFallbackArt
        label={
          failed
            ? `Image unavailable for ${recipe.title}`
            : `Illustrated placeholder for ${recipe.title}`
        }
      />
    );
  }

  return (
    <img
      alt={`${recipe.title} recipe`}
      height={recipe.image.height}
      loading="lazy"
      onError={() => setFailed(true)}
      src={`/api/recipes/${encodeURIComponent(recipe.id)}/image`}
      width={recipe.image.width}
    />
  );
}

export function RecipeCard({
  recipe
}: {
  readonly recipe: RecipeListItemClient;
}) {
  const minutes = recipeMinutes(recipe);
  const primaryCategory = recipe.categories.at(0);

  return (
    <Card className="recipe-card" interactive>
      <a
        aria-label={`View ${recipe.title}`}
        className="recipe-card__image-link"
        href={`/recipes/${encodeURIComponent(recipe.id)}`}
        tabIndex={-1}
      >
        <div className="recipe-card__media">
          <RecipeImage recipe={recipe} />
          <span className="recipe-card__open">
            View recipe <ArrowRightIcon />
          </span>
        </div>
      </a>
      <div className="recipe-card__body">
        <div className="recipe-card__kicker">
          {primaryCategory === undefined ? (
            <Badge tone="green">Family favorite</Badge>
          ) : (
            <Badge tone="green">{primaryCategory}</Badge>
          )}
          {minutes === undefined ? null : (
            <span className="recipe-card__time">
              <ClockIcon />
              {minutes} min
            </span>
          )}
          {recipe.isOwner && recipe.visibility === "private" ? (
            <Badge tone="neutral">Private</Badge>
          ) : null}
        </div>
        <h3>
          <a href={`/recipes/${encodeURIComponent(recipe.id)}`}>
            {recipe.title}
          </a>
        </h3>
        {recipe.description === undefined ? (
          <p className="recipe-card__description recipe-card__description--muted">
            A saved favorite, ready whenever inspiration strikes.
          </p>
        ) : (
          <p className="recipe-card__description">{recipe.description}</p>
        )}
        <div className="recipe-card__footer">
          <span aria-hidden="true" className="recipe-card__avatar">
            {recipeInitials(recipe.ownerDisplayName)}
          </span>
          <span className="recipe-card__owner">
            <span>From</span>
            <strong>{recipe.ownerDisplayName}</strong>
          </span>
          {recipe.servings === undefined ? null : (
            <span className="recipe-card__servings">
              Serves {recipe.servings}
            </span>
          )}
        </div>
      </div>
    </Card>
  );
}

function FeaturedLoading() {
  return (
    <>
      <p className="sr-only" role="status">
        Loading featured recipes…
      </p>
      <div aria-hidden="true" className="recipe-grid">
        {Array.from({ length: 6 }, (_, index) => (
          <RecipeCardSkeleton key={index} />
        ))}
      </div>
    </>
  );
}

function EmptyFeatured({ canManage }: { readonly canManage: boolean }) {
  return (
    <div className="featured-empty">
      <EmptyCollectionArt />
      <div className="featured-empty__copy">
        <p className="eyebrow">The recipe box is ready</p>
        <h3>
          {canManage
            ? "Make room for the first favorite."
            : "No public recipes yet."}
        </h3>
        <p>
          {canManage
            ? "Published recipes will appear here in a fresh, stable daily selection. Capture a handwritten card or start with a recipe of your own to get things cooking."
            : "When an owner shares a recipe publicly, it will appear here for everyone to cook from."}
        </p>
        {canManage ? (
          <a className="button button--primary" href="/drafts/new">
            <PlusIcon />
            <span className="button__label">Add the first recipe</span>
          </a>
        ) : null}
      </div>
    </div>
  );
}

function FeaturedError({
  error,
  onRetry
}: {
  readonly error: Extract<FeaturedState, { status: "error" }>["error"];
  readonly onRetry: () => void;
}) {
  const title =
    error.status === 401
      ? "Sign in to reveal today’s picks"
      : "Today’s picks are taking a moment";

  return (
    <div className="featured-error">
      <InlineNotice
        action={
          <Button
            icon={<RefreshIcon />}
            iconPosition="start"
            onClick={onRetry}
            variant="secondary"
          >
            Try again
          </Button>
        }
        title={apiErrorTitle(error, title)}
        variant="error"
      >
        <ApiErrorMessage error={error} />
      </InlineNotice>
    </div>
  );
}

export function FeaturedRecipes({
  canManage,
  onRetry,
  state
}: FeaturedRecipesProps) {
  return (
    <section
      aria-busy={state.status === "loading"}
      aria-labelledby="featured-heading"
      className="featured-section"
      id="featured"
    >
      <div className="section-heading">
        <div>
          <p className="eyebrow">
            <SparkIcon />
            From the recipe box
          </p>
          <h2 id="featured-heading">A few favorites for today.</h2>
          <p>
            A daily mix from the collection, chosen fresh and kept
            steady while you cook.
          </p>
        </div>
        <Badge tone="cream">Refreshed daily</Badge>
      </div>

      {state.status === "loading" ? <FeaturedLoading /> : null}
      {state.status === "error" ? (
        <FeaturedError error={state.error} onRetry={onRetry} />
      ) : null}
      {state.status === "ready" && state.items.length === 0 ? (
        <EmptyFeatured canManage={canManage} />
      ) : null}
      {state.status === "ready" && state.items.length > 0 ? (
        <div className="recipe-grid">
          {state.items.map((recipe) => (
            <RecipeCard key={recipe.id} recipe={recipe} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
