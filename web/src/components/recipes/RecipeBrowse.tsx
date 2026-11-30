import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent
} from "react";
import {
  recipeListSortSchema,
  type RecipeFacets,
  type RecipeListItemClient,
  type RecipeListResponse
} from "@ocrecipe/shared";
import {
  fetchRecipes,
  RecipeApiError,
  type RecipeListRequest
} from "../../api/client.js";
import { signInUrl } from "../../auth-navigation.js";
import type { AppNavigate } from "../../hooks/useClientRouter.js";
import { RecipeCard } from "../FeaturedRecipes.js";
import {
  CloseIcon,
  RefreshIcon,
  SearchIcon,
  SparkIcon
} from "../icons.js";
import {
  apiErrorTitle,
  ApiErrorMessage,
  Button,
  InlineNotice
} from "../ui/index.js";
import { RecipeCardSkeleton } from "../ui/Skeleton.js";

interface RecipeBrowseProps {
  readonly canManage: boolean;
  readonly navigate: AppNavigate;
  readonly search: string;
}

interface BrowseFilters {
  readonly category?: string | undefined;
  readonly letter?: string | undefined;
  readonly query: string;
  readonly sort: "relevance" | "title-asc" | "title-desc" | "updated-desc";
  readonly tag?: string | undefined;
}

type BrowseState =
  | { readonly status: "loading" }
  | { readonly error: RecipeApiError; readonly status: "error" }
  | {
      readonly facets: RecipeFacets | undefined;
      readonly items: readonly RecipeListItemClient[];
      readonly response: RecipeListResponse;
      readonly status: "ready";
    };

const pageSize = 12;
const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function asApiError(error: unknown): RecipeApiError {
  return error instanceof RecipeApiError
    ? error
    : new RecipeApiError({
        code: "NETWORK_ERROR",
        message: "Recipes could not be loaded right now."
      });
}

function parseRecipeBrowseFilters(search: string): BrowseFilters {
  const params = new URLSearchParams(search);
  const parsedSort = recipeListSortSchema.safeParse(params.get("sort"));
  const rawLetter = params.get("letter")?.toUpperCase();
  const letter =
    rawLetter !== undefined && /^[A-Z]$/u.test(rawLetter)
      ? rawLetter
      : undefined;
  const category = params.get("category")?.trim();
  const tag = params.get("tag")?.trim();

  return {
    ...(category === undefined || category === ""
      ? {}
      : { category }),
    ...(letter === undefined ? {} : { letter }),
    query: (params.get("query") ?? "").slice(0, 200),
    sort: parsedSort.success ? parsedSort.data : "relevance",
    ...(tag === undefined || tag === "" ? {} : { tag })
  };
}

function hrefForFilters(filters: BrowseFilters): string {
  const params = new URLSearchParams();
  if (filters.query.trim() !== "") {
    params.set("query", filters.query.trim());
  }
  if (filters.category !== undefined && filters.category !== "") {
    params.set("category", filters.category);
  }
  if (filters.tag !== undefined && filters.tag !== "") {
    params.set("tag", filters.tag);
  }
  if (filters.letter !== undefined) {
    params.set("letter", filters.letter);
  }
  if (filters.sort !== "relevance") {
    params.set("sort", filters.sort);
  }
  const suffix = params.toString();
  return suffix === "" ? "/recipes" : `/recipes?${suffix}`;
}

function requestFromFilters(filters: BrowseFilters): RecipeListRequest {
  return {
    ...(filters.category === undefined ? {} : { category: filters.category }),
    ...(filters.letter === undefined ? {} : { letter: filters.letter }),
    pageSize,
    query: filters.query,
    sort: filters.sort,
    ...(filters.tag === undefined ? {} : { tag: filters.tag })
  };
}

function FilterChip({
  href,
  label,
  onLabel
}: {
  readonly href: string;
  readonly label: string;
  readonly onLabel: string;
}) {
  return (
    <a
      aria-label={`Remove ${onLabel} filter: ${label}`}
      className="filter-chip filter-chip--active"
      href={href}
    >
      {label}
      <CloseIcon />
    </a>
  );
}

function FacetLinks({
  filters,
  items,
  kind
}: {
  readonly filters: BrowseFilters;
  readonly items: readonly {
    readonly count: number;
    readonly value: string;
  }[];
  readonly kind: "category" | "tag";
}) {
  if (items.length === 0) {
    return null;
  }

  const title = kind === "category" ? "Categories" : "Tags";
  return (
    <div aria-label={`${title} filters`} className="facet-group">
      <span className="facet-group__label">{title}</span>
      <div className="facet-group__links">
        {items.map((item) => {
          const selected = filters[kind] === item.value;
          const href = hrefForFilters({
            ...filters,
            [kind]: selected ? undefined : item.value
          });
          return (
            <a
              aria-label={`${item.value}, ${item.count} recipe${
                item.count === 1 ? "" : "s"
              }`}
              aria-current={selected ? "true" : undefined}
              className={`filter-chip${selected ? " filter-chip--selected" : ""}`}
              href={href}
              key={item.value}
            >
              <span>{item.value}</span>
              <span className="filter-chip__count">{item.count}</span>
            </a>
          );
        })}
      </div>
    </div>
  );
}

function BrowseLoading() {
  return (
    <>
      <p className="sr-only" role="status">
        Loading recipes…
      </p>
      <div aria-hidden="true" className="recipe-grid">
        {Array.from({ length: 6 }, (_, index) => (
          <RecipeCardSkeleton key={index} />
        ))}
      </div>
    </>
  );
}

export function RecipeBrowse({
  canManage,
  navigate,
  search
}: RecipeBrowseProps) {
  const filters = useMemo(() => parseRecipeBrowseFilters(search), [search]);
  const filterKey = hrefForFilters(filters);
  const [query, setQuery] = useState(filters.query);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<BrowseState>({ status: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] =
    useState<RecipeApiError | null>(null);
  const moreControllerRef = useRef<AbortController | null>(null);
  const activeFilterKey = useRef(filterKey);

  useEffect(() => {
    setQuery(filters.query);
  }, [filters.query]);

  useEffect(() => {
    activeFilterKey.current = filterKey;
    moreControllerRef.current?.abort();
    const controller = new AbortController();
    setState({ status: "loading" });
    setLoadingMore(false);
    setLoadMoreError(null);

    void fetchRecipes(
      requestFromFilters(filters),
      controller.signal
    )
      .then((response) => {
        if (!controller.signal.aborted) {
          setState({
            facets: response.facets,
            items: response.items,
            response,
            status: "ready"
          });
        }
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isAbort(caught)) {
          return;
        }
        setState({ error: asApiError(caught), status: "error" });
      });

    return () => {
      controller.abort();
      moreControllerRef.current?.abort();
    };
  }, [filterKey, filters, revision]);

  const retry = useCallback(() => {
    setRevision((current) => current + 1);
  }, []);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    navigate(hrefForFilters({ ...filters, query }));
  };

  const loadMore = async () => {
    if (state.status !== "ready") {
      return;
    }
    const continuation =
      state.response.pagination.nextContinuationToken;
    if (continuation === undefined || loadingMore) {
      return;
    }

    const controller = new AbortController();
    const requestedFilterKey = filterKey;
    moreControllerRef.current?.abort();
    moreControllerRef.current = controller;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const response = await fetchRecipes(
        {
          ...requestFromFilters(filters),
          continuation
        },
        controller.signal
      );
      if (
        controller.signal.aborted ||
        activeFilterKey.current !== requestedFilterKey
      ) {
        return;
      }
      setState((current) => {
        if (current.status !== "ready") {
          return current;
        }
        const known = new Set(current.items.map((item) => item.id));
        return {
          ...current,
          facets: current.facets ?? response.facets,
          items: [
            ...current.items,
            ...response.items.filter((item) => !known.has(item.id))
          ],
          response
        };
      });
    } catch (caught: unknown) {
      if (!controller.signal.aborted && !isAbort(caught)) {
        setLoadMoreError(asApiError(caught));
      }
    } finally {
      if (moreControllerRef.current === controller) {
        moreControllerRef.current = null;
        if (!controller.signal.aborted) {
          setLoadingMore(false);
        }
      }
    }
  };

  const activeFilters: readonly {
    readonly href: string;
    readonly label: string;
    readonly onLabel: string;
  }[] = [
    ...(filters.query === ""
      ? []
      : [{
          href: hrefForFilters({ ...filters, query: "" }),
          label: `“${filters.query}”`,
          onLabel: "search"
        }]),
    ...(filters.category === undefined
      ? []
      : [{
          href: hrefForFilters({ ...filters, category: undefined }),
          label: filters.category,
          onLabel: "category"
        }]),
    ...(filters.tag === undefined
      ? []
      : [{
          href: hrefForFilters({ ...filters, tag: undefined }),
          label: filters.tag,
          onLabel: "tag"
        }]),
    ...(filters.letter === undefined
      ? []
      : [{
          href: hrefForFilters({ ...filters, letter: undefined }),
          label: `Starts with ${filters.letter}`,
          onLabel: "A-Z"
        }])
  ];

  return (
    <main className="collection-page" id="main-content" tabIndex={-1}>
      <header className="collection-hero">
        <p className="eyebrow">
          <SparkIcon />
          The whole collection
        </p>
        <div className="collection-hero__heading">
          <div>
            <h1>Find something worth cooking.</h1>
            <p>
              Search the recipes available to you, then narrow the table by
              category, tag, or first letter.
            </p>
          </div>
          {canManage ? (
            <a className="button button--secondary" href="/drafts/new">
              Add a recipe
            </a>
          ) : (
            <a
              className="button button--secondary"
              href={signInUrl("/drafts/new")}
            >
              Sign in to add a recipe
            </a>
          )}
        </div>
        <form
          className="collection-search"
          onSubmit={submitSearch}
          role="search"
        >
          <label className="sr-only" htmlFor="collection-recipe-search">
            Search recipes
          </label>
          <SearchIcon />
          <input
            autoComplete="off"
            id="collection-recipe-search"
            maxLength={200}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search titles, ingredients, notes, and tags"
            type="search"
            value={query}
          />
          <Button size="large" type="submit">
            Search
          </Button>
        </form>
      </header>

      <section aria-label="Recipe filters" className="collection-filters">
        <div className="collection-filters__toolbar">
          <label className="sort-control">
            <span>Sort recipes</span>
            <select
              onChange={(event) => {
                const parsed = recipeListSortSchema.safeParse(
                  event.target.value
                );
                navigate(
                  hrefForFilters({
                    ...filters,
                    sort: parsed.success ? parsed.data : "relevance"
                  })
                );
              }}
              value={filters.sort}
            >
              <option value="relevance">Best match</option>
              <option value="updated-desc">Recently updated</option>
              <option value="title-asc">Title A-Z</option>
              <option value="title-desc">Title Z-A</option>
            </select>
          </label>
          <a className="clear-filters" href="/recipes">
            Clear filters
          </a>
        </div>

        {activeFilters.length === 0 ? null : (
          <div aria-label="Active filters" className="active-filters">
            {activeFilters.map((filter) => (
              <FilterChip key={`${filter.onLabel}-${filter.label}`} {...filter} />
            ))}
          </div>
        )}

        {state.status === "ready" ? (
          <>
            <FacetLinks
              filters={filters}
              items={state.facets?.categories ?? []}
              kind="category"
            />
            <FacetLinks
              filters={filters}
              items={state.facets?.tags ?? []}
              kind="tag"
            />
          </>
        ) : null}

        <nav aria-label="Browse recipes by first letter" className="letter-strip">
          <a
            aria-current={filters.letter === undefined ? "true" : undefined}
            href={hrefForFilters({ ...filters, letter: undefined })}
          >
            All
          </a>
          {letters.map((letter) => (
            <a
              aria-current={filters.letter === letter ? "true" : undefined}
              href={hrefForFilters({ ...filters, letter })}
              key={letter}
            >
              {letter}
            </a>
          ))}
        </nav>
      </section>

      <section
        aria-busy={state.status === "loading"}
        aria-labelledby="recipe-results-heading"
        className="collection-results"
      >
        <div className="collection-results__heading">
          <div>
            <p className="eyebrow">Recipe results</p>
            <h2 id="recipe-results-heading">
              {filters.query === ""
                ? "The saved favorites"
                : `Results for “${filters.query}”`}
            </h2>
          </div>
          {state.status === "ready" ? (
            <p aria-live="polite" className="collection-results__count">
              Showing {state.items.length}
              {state.response.pagination.totalCount === undefined
                ? ""
                : ` of ${state.response.pagination.totalCount}`}
            </p>
          ) : null}
        </div>

        {state.status === "loading" ? <BrowseLoading /> : null}
        {state.status === "error" ? (
          <InlineNotice
            action={
              state.error.status === 403 || state.error.status === 404 ? undefined : (
                <Button
                  icon={<RefreshIcon />}
                  iconPosition="start"
                  onClick={retry}
                  variant="secondary"
                >
                  Try again
                </Button>
              )
            }
            title={apiErrorTitle(
              state.error,
              state.error.status === 401
                ? "Sign in to view the collection"
                : state.error.status === 403 || state.error.status === 404
                  ? "Collection unavailable"
                  : "Recipes are taking a moment"
            )}
            variant="error"
          >
            {state.error.status === 403 || state.error.status === 404
              ? "This collection is not available here."
              : <ApiErrorMessage error={state.error} />}
          </InlineNotice>
        ) : null}
        {state.status === "ready" && state.items.length === 0 ? (
          <div className="collection-empty">
            <SparkIcon />
            <h3>No recipes match those filters.</h3>
            <p>Try a broader search, or clear one of the selected filters.</p>
            <a className="button button--secondary" href="/recipes">
              View all recipes
            </a>
          </div>
        ) : null}
        {state.status === "ready" && state.items.length > 0 ? (
          <div className="recipe-grid">
            {state.items.map((recipe) => (
              <RecipeCard key={recipe.id} recipe={recipe} />
            ))}
          </div>
        ) : null}

        {state.status === "ready" &&
        state.response.pagination.nextContinuationToken !== undefined ? (
          <div className="collection-load-more">
            <Button
              loading={loadingMore}
              onClick={() => void loadMore()}
              variant="secondary"
            >
              Load more recipes
            </Button>
          </div>
        ) : null}
        {loadMoreError === null ? null : (
          <InlineNotice
            action={
              <Button
                icon={<RefreshIcon />}
                iconPosition="start"
                onClick={() => void loadMore()}
                variant="secondary"
              >
                Retry
              </Button>
            }
            title={apiErrorTitle(
              loadMoreError,
              "The next recipes could not be loaded"
            )}
            variant="error"
          >
            <ApiErrorMessage error={loadMoreError} />
          </InlineNotice>
        )}
      </section>
    </main>
  );
}
