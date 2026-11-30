import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from "react";
import type { PublishedRecipeClient } from "@ocrecipe/shared";
import {
  deletePublishedRecipe,
  fetchPublishedRecipe,
  RecipeApiError,
  type PublishedRecipeSnapshot
} from "../../api/client.js";
import {
  ArrowRightIcon,
  ClockIcon,
  RefreshIcon,
  SparkIcon
} from "../icons.js";
import {
  apiErrorTitle,
  ApiErrorMessage,
  Badge,
  Button,
  ConfirmDialog,
  InlineNotice,
  Skeleton
} from "../ui/index.js";
import { RecipeFallbackArt } from "../Visuals.js";

interface RecipeDetailProps {
  readonly ownerActions?: ReactNode;
  readonly recipe: PublishedRecipeClient;
}

type DetailState =
  | { readonly status: "loading" }
  | { readonly error: RecipeApiError; readonly status: "error" }
  | {
      readonly snapshot: PublishedRecipeSnapshot;
      readonly status: "ready";
    };

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function asApiError(error: unknown): RecipeApiError {
  return error instanceof RecipeApiError
    ? error
    : new RecipeApiError({
        code: "NETWORK_ERROR",
        message: "The recipe could not be opened right now."
      });
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric"
  }).format(date);
}

function recipeMinutes(recipe: PublishedRecipeClient): number | undefined {
  if (recipe.timing?.totalMinutes !== undefined) {
    return recipe.timing.totalMinutes;
  }
  const total =
    (recipe.timing?.prepMinutes ?? 0) + (recipe.timing?.cookMinutes ?? 0);
  return total > 0 ? total : undefined;
}

function recipeInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

function PublishedRecipeImage({
  recipe
}: {
  readonly recipe: PublishedRecipeClient;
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
      onError={() => setFailed(true)}
      src={`/api/recipes/${encodeURIComponent(recipe.id)}/image?v=${encodeURIComponent(
        recipe.image.id
      )}`}
      width={recipe.image.width}
    />
  );
}

export function RecipeDetail({
  ownerActions,
  recipe
}: RecipeDetailProps) {
  const minutes = recipeMinutes(recipe);
  const primaryCategory = recipe.categories.at(0);

  return (
    <article className="recipe-detail">
      <header className="recipe-detail__hero">
        <div className="recipe-detail__copy">
          <div className="recipe-detail__badges">
            {primaryCategory === undefined ? (
              <Badge tone="green">Family recipe</Badge>
            ) : (
              <Badge tone="green">{primaryCategory}</Badge>
            )}
            {recipe.searchSync.status === "pending" ? (
              <Badge tone="cream">Indexing pending</Badge>
            ) : null}
            <Badge tone="neutral">
              {recipe.visibility === "public" ? "Public recipe" : "Private recipe"}
            </Badge>
          </div>
          <p className="eyebrow">
            <SparkIcon />
            From the recipe box
          </p>
          <h1>{recipe.title}</h1>
          {recipe.description === undefined || recipe.description === "" ? (
            <p className="recipe-detail__description recipe-detail__description--muted">
              A saved favorite, ready whenever it is needed.
            </p>
          ) : (
            <p className="recipe-detail__description">{recipe.description}</p>
          )}

          <dl className="recipe-detail__facts">
            <div>
              <dt>Time</dt>
              <dd>{minutes === undefined ? "Not listed" : `${minutes} minutes`}</dd>
            </div>
            <div>
              <dt>Servings</dt>
              <dd>
                {recipe.servings === undefined
                  ? "Not listed"
                  : `Makes ${recipe.servings}`}
              </dd>
            </div>
            <div>
              <dt>Published</dt>
              <dd>
                <time dateTime={recipe.publishedAt}>
                  {formatDate(recipe.publishedAt)}
                </time>
              </dd>
            </div>
          </dl>

          <div className="recipe-detail__creator">
            <span aria-hidden="true" className="recipe-card__avatar">
              {recipeInitials(recipe.ownerDisplayName)}
            </span>
            <span>
              <small>Saved by</small>
              <strong>{recipe.ownerDisplayName}</strong>
            </span>
            {recipe.isOwner ? <Badge tone="neutral">You</Badge> : null}
          </div>

          {ownerActions === undefined ? null : (
            <div className="recipe-detail__actions">{ownerActions}</div>
          )}
        </div>
        <div className="recipe-detail__media">
          <PublishedRecipeImage key={`${recipe.id}-${recipe.image?.id ?? ""}`} recipe={recipe} />
          {minutes === undefined ? null : (
            <span className="recipe-detail__media-time">
              <ClockIcon />
              {minutes} min
            </span>
          )}
        </div>
      </header>

      <div className="recipe-detail__body">
        <section aria-labelledby="ingredients-detail-heading" className="recipe-detail__ingredients">
          <p className="form-section__kicker">Ingredients</p>
          <h2 id="ingredients-detail-heading">Everything you need</h2>
          <ul>
            {recipe.ingredients.map((ingredient, index) => (
              <li key={`${ingredient}-${index}`}>{ingredient}</li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="method-detail-heading" className="recipe-detail__method">
          <p className="form-section__kicker">Method</p>
          <h2 id="method-detail-heading">Step by step</h2>
          <ol>
            {recipe.instructions.map((instruction, index) => (
              <li key={`${instruction}-${index}`}>
                <span aria-hidden="true">{index + 1}</span>
                <p>{instruction}</p>
              </li>
            ))}
          </ol>
        </section>

        <aside className="recipe-detail__aside">
          {recipe.notes === undefined || recipe.notes === "" ? null : (
            <section className="recipe-detail__note">
              <p className="form-section__kicker">Recipe notes</p>
              <h2>A little extra context</h2>
              <p>{recipe.notes}</p>
            </section>
          )}
          {recipe.source === undefined || recipe.source === "" ? null : (
            <section className="recipe-detail__source">
              <p className="form-section__kicker">Source</p>
              <h2>Where it came from</h2>
              <p>{recipe.source}</p>
            </section>
          )}
          {recipe.categories.length + recipe.tags.length === 0 ? null : (
            <section className="recipe-detail__taxonomy">
              <p className="form-section__kicker">Filed under</p>
              <h2 className="sr-only">Categories and tags</h2>
              <div className="recipe-detail__tags">
                {recipe.categories.map((category) => (
                  <Badge key={`category-${category}`} tone="green">
                    {category}
                  </Badge>
                ))}
                {recipe.tags.map((tag) => (
                  <Badge key={`tag-${tag}`} tone="cream">
                    {tag}
                  </Badge>
                ))}
              </div>
            </section>
          )}
          <p className="recipe-detail__updated">
            Last updated{" "}
            <time dateTime={recipe.updatedAt}>{formatDate(recipe.updatedAt)}</time>
          </p>
        </aside>
      </div>
    </article>
  );
}

export function RecipeDetailPage({ id }: { readonly id: string }) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<DetailState>({ status: "loading" });
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<RecipeApiError | null>(null);
  const [deleted, setDeleted] = useState(false);
  const deletedHeadingRef = useRef<HTMLHeadingElement>(null);

  const reload = useCallback(() => {
    setRevision((current) => current + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    setDeleted(false);
    void fetchPublishedRecipe(id, controller.signal)
      .then((snapshot) => {
        if (!controller.signal.aborted) {
          setState({ snapshot, status: "ready" });
        }
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted && !isAbort(caught)) {
          setState({ error: asApiError(caught), status: "error" });
        }
      });
    return () => controller.abort();
  }, [id, revision]);

  useEffect(() => {
    if (deleted) {
      deletedHeadingRef.current?.focus();
    }
  }, [deleted]);

  const confirmDelete = async () => {
    if (state.status !== "ready" || deleting) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await deletePublishedRecipe(
        state.snapshot.recipe.id,
        state.snapshot.recipe.version,
        state.snapshot.etag
      );
      setDeleted(true);
      setDeleteOpen(false);
    } catch (caught: unknown) {
      setDeleteError(asApiError(caught));
      setDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  if (deleted) {
    return (
      <main className="recipe-page" id="main-content" tabIndex={-1}>
        <h1 className="sr-only" ref={deletedHeadingRef} tabIndex={-1}>
          Deleted recipe confirmation
        </h1>
        <div className="recipe-page__state">
          <InlineNotice title="Recipe deleted" variant="success">
            <p>
              The recipe was removed from the collection. Search and image
              cleanup will continue if either service is temporarily delayed.
            </p>
            <a className="button button--secondary" href="/recipes">
              Back to all recipes <ArrowRightIcon />
            </a>
          </InlineNotice>
        </div>
      </main>
    );
  }

  if (state.status === "loading") {
    return (
      <main className="recipe-page" id="main-content" tabIndex={-1}>
        <h1 className="sr-only">Loading recipe</h1>
        <a className="back-link" href="/recipes">
          <ArrowRightIcon />
          All recipes
        </a>
        <article
          aria-label="Opening the saved recipe"
          aria-busy="true"
          className="recipe-detail recipe-detail--loading"
        >
          <header className="recipe-detail__hero">
            <div className="recipe-detail__copy">
              <div className="recipe-detail__badges">
                <Skeleton className="recipe-detail__skeleton-badge" shape="line" />
                <Skeleton className="recipe-detail__skeleton-badge" shape="line" />
              </div>
              <Skeleton className="recipe-detail__skeleton-kicker" shape="line" />
              <Skeleton className="recipe-detail__skeleton-title" shape="line" />
              <Skeleton
                className="recipe-detail__skeleton-title recipe-detail__skeleton-title--short"
                shape="line"
              />
              <Skeleton className="recipe-detail__skeleton-copy" shape="line" />
              <Skeleton className="recipe-detail__skeleton-copy" shape="line" />
              <div className="recipe-detail__skeleton-facts">
                <Skeleton />
                <Skeleton />
                <Skeleton />
              </div>
              <Skeleton className="recipe-detail__skeleton-owner" shape="line" />
            </div>
            <div className="recipe-detail__media">
              <Skeleton className="recipe-detail__skeleton-media" />
            </div>
          </header>
        </article>
      </main>
    );
  }

  if (state.status === "error") {
    const hidden =
      state.error.status === 403 || state.error.status === 404;
    return (
      <main className="recipe-page" id="main-content" tabIndex={-1}>
        <h1 className="sr-only">Recipe details unavailable</h1>
        <div className="recipe-page__state">
          <InlineNotice
            action={
              hidden ? undefined : (
                <Button
                  icon={<RefreshIcon />}
                  iconPosition="start"
                  onClick={reload}
                  variant="secondary"
                >
                  Try again
                </Button>
              )
            }
            title={apiErrorTitle(
              state.error,
              hidden ? "Recipe unavailable" : "The recipe could not be opened"
            )}
            variant="error"
          >
            {hidden
              ? "This recipe is not available in your collection."
              : <ApiErrorMessage error={state.error} />}
            <p>
              <a className="text-link" href="/recipes">
                Return to all recipes
              </a>
            </p>
          </InlineNotice>
        </div>
      </main>
    );
  }

  const { recipe } = state.snapshot;
  return (
    <main className="recipe-page" id="main-content" tabIndex={-1}>
      <a className="back-link" href="/recipes">
        <ArrowRightIcon />
        All recipes
      </a>
      {deleteError === null ? null : (
        <div className="recipe-page__notice">
          <InlineNotice
            action={
              deleteError.code === "CONFLICT" ? (
                <Button onClick={reload} variant="secondary">
                  Reload latest
                </Button>
              ) : undefined
            }
            title={apiErrorTitle(
              deleteError,
              deleteError.status === 403 || deleteError.status === 404
                ? "Recipe unavailable"
                : "The recipe could not be deleted"
            )}
            variant="error"
          >
            {deleteError.status === 403 || deleteError.status === 404
              ? "This recipe is not available for that action."
              : <ApiErrorMessage error={deleteError} />}
          </InlineNotice>
        </div>
      )}
      <RecipeDetail
        ownerActions={
          recipe.isOwner ? (
            <>
              <a
                className="button button--primary"
                href={`/recipes/${encodeURIComponent(recipe.id)}/edit`}
              >
                Edit recipe
              </a>
              <Button
                className="button--danger"
                onClick={() => {
                  setDeleteError(null);
                  setDeleteOpen(true);
                }}
              >
                Delete recipe
              </Button>
            </>
          ) : undefined
        }
        recipe={recipe}
      />
      <ConfirmDialog
        busy={deleting}
        confirmLabel="Delete recipe"
        destructive
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void confirmDelete()}
        open={deleteOpen}
        title="Delete this recipe?"
      >
        <p>
          This removes the published recipe, its image, and its Search entry.
          This action cannot be undone.
        </p>
      </ConfirmDialog>
    </main>
  );
}
