import { useCallback, useEffect, useRef, useState } from "react";
import type {
  DraftListResponse,
  DraftRecipeListItem
} from "@ocrecipe/shared";
import {
  deleteDraft,
  fetchDraft,
  fetchDrafts,
  RecipeApiError
} from "../../api/client.js";
import {
  ArrowRightIcon,
  ClockIcon,
  PlusIcon,
  RefreshIcon,
  SparkIcon
} from "../icons.js";
import {
  apiErrorTitle,
  ApiErrorMessage,
  Button,
  ConfirmDialog,
  InlineNotice
} from "../ui/index.js";
import { RecipeCardSkeleton } from "../ui/Skeleton.js";
import { RecipeFallbackArt } from "../Visuals.js";

type DraftListState =
  | { readonly status: "loading" }
  | { readonly error: RecipeApiError; readonly status: "error" }
  | {
      readonly items: readonly DraftRecipeListItem[];
      readonly response: DraftListResponse;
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
        message: "Your drafts could not be loaded right now."
      });
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric"
      }).format(date);
}

function expiryLabel(value: string): string {
  const remaining = Date.parse(value) - Date.now();
  if (!Number.isFinite(remaining)) {
    return `Expires ${formatDate(value)}`;
  }
  const days = Math.ceil(remaining / 86_400_000);
  if (days <= 0) {
    return `Expired ${formatDate(value)}`;
  }
  return `Expires in ${days} day${days === 1 ? "" : "s"}`;
}

function DraftImage({ draft }: { readonly draft: DraftRecipeListItem }) {
  const [failed, setFailed] = useState(false);
  if (draft.image === undefined || failed) {
    return (
      <RecipeFallbackArt
        label={
          failed
            ? `Image unavailable for ${draft.title || "this draft"}`
            : `Illustrated placeholder for ${draft.title || "untitled draft"}`
        }
      />
    );
  }
  return (
    <img
      alt={`${draft.title || "Untitled recipe"} draft`}
      height={draft.image.height}
      loading="lazy"
      onError={() => setFailed(true)}
      src={`/api/drafts/${encodeURIComponent(draft.id)}/image`}
      width={draft.image.width}
    />
  );
}

function DraftCard({
  draft,
  onDiscard
}: {
  readonly draft: DraftRecipeListItem;
  readonly onDiscard: (draft: DraftRecipeListItem) => void;
}) {
  const title = draft.title.trim() || "Untitled recipe draft";
  const remaining = Date.parse(draft.expiresAt) - Date.now();
  const urgent = Number.isFinite(remaining) && remaining <= 7 * 86_400_000;

  return (
    <article className={`draft-list-card card${urgent ? " draft-list-card--urgent" : ""}`}>
      <a
        aria-label={`Resume ${title}`}
        className="draft-list-card__image-link"
        href={`/drafts/${encodeURIComponent(draft.id)}`}
        tabIndex={-1}
      >
        <div className="draft-list-card__media">
          <DraftImage draft={draft} />
          <span className="draft-list-card__resume">
            Resume editing <ArrowRightIcon />
          </span>
        </div>
      </a>
      <div className="draft-list-card__body">
        <div className="draft-list-card__status">
          <span className={`draft-expiry${urgent ? " draft-expiry--urgent" : ""}`}>
            <ClockIcon />
            {expiryLabel(draft.expiresAt)}
          </span>
          <span>Private draft</span>
        </div>
        <h3>
          <a href={`/drafts/${encodeURIComponent(draft.id)}`}>{title}</a>
        </h3>
        <p>
          Last edited{" "}
          <time dateTime={draft.updatedAt}>{formatDate(draft.updatedAt)}</time>.
          Expires{" "}
          <time dateTime={draft.expiresAt}>{formatDate(draft.expiresAt)}</time>.
        </p>
        <div className="draft-list-card__actions">
          <a
            className="button button--primary button--compact"
            href={`/drafts/${encodeURIComponent(draft.id)}`}
          >
            Resume draft
            <ArrowRightIcon />
          </a>
          <Button
            onClick={() => onDiscard(draft)}
            size="compact"
            variant="ghost"
          >
            Discard
          </Button>
        </div>
      </div>
    </article>
  );
}

function DraftListLoading() {
  return (
    <>
      <p className="sr-only" role="status">
        Loading your private drafts…
      </p>
      <div aria-hidden="true" className="draft-list-grid">
        {Array.from({ length: 3 }, (_, index) => (
          <RecipeCardSkeleton key={index} />
        ))}
      </div>
    </>
  );
}

export function MyDrafts() {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<DraftListState>({
    status: "loading"
  });
  const [selected, setSelected] =
    useState<DraftRecipeListItem | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] =
    useState<RecipeApiError | null>(null);
  const [notice, setNotice] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] =
    useState<RecipeApiError | null>(null);
  const moreControllerRef = useRef<AbortController | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  const retry = useCallback(() => {
    setRevision((current) => current + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    setLoadMoreError(null);
    setNotice("");
    void fetchDrafts(undefined, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) {
          setState({
            items: response.items,
            response,
            status: "ready"
          });
        }
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted && !isAbort(caught)) {
          setState({ error: asApiError(caught), status: "error" });
        }
      });
    return () => {
      controller.abort();
      moreControllerRef.current?.abort();
    };
  }, [revision]);

  useEffect(() => {
    if (notice !== "") {
      noticeRef.current?.focus();
    }
  }, [notice]);

  const loadMore = async () => {
    if (state.status !== "ready" || loadingMore) {
      return;
    }
    const continuation =
      state.response.pagination.nextContinuationToken;
    if (continuation === undefined) {
      return;
    }
    const controller = new AbortController();
    moreControllerRef.current?.abort();
    moreControllerRef.current = controller;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const response = await fetchDrafts(
        continuation,
        controller.signal
      );
      if (controller.signal.aborted) {
        return;
      }
      setState((current) => {
        if (current.status !== "ready") {
          return current;
        }
        const known = new Set(current.items.map((item) => item.id));
        return {
          items: [
            ...current.items,
            ...response.items.filter((item) => !known.has(item.id))
          ],
          response,
          status: "ready"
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

  const confirmDiscard = async () => {
    if (selected === null || discarding) {
      return;
    }
    setDiscarding(true);
    setDiscardError(null);
    try {
      const latest = await fetchDraft(selected.id);
      await deleteDraft(
        selected.id,
        latest.recipe.version,
        latest.etag
      );
      setState((current) => {
        if (current.status !== "ready") {
          return current;
        }
        return {
          ...current,
          items: current.items.filter((item) => item.id !== selected.id)
        };
      });
      setNotice(`“${selected.title.trim() || "Untitled recipe draft"}” was discarded.`);
      setSelected(null);
    } catch (caught: unknown) {
      setDiscardError(asApiError(caught));
      setSelected(null);
    } finally {
      setDiscarding(false);
    }
  };

  return (
    <main className="drafts-page" id="main-content" tabIndex={-1}>
      <header className="drafts-page__heading">
        <div>
          <p className="eyebrow">
            <SparkIcon />
            Private workspace
          </p>
          <h1>My drafts, ready when you are.</h1>
          <p>
            Only your account can see these recipes. Resume an image draft
            before its 30-day retention window ends, or discard it when it is
            no longer needed.
          </p>
        </div>
        <a className="button button--primary button--large" href="/drafts/new">
          <PlusIcon />
          Add recipe
        </a>
      </header>

      {notice === "" ? null : (
        <div
          className="drafts-page__notice"
          ref={noticeRef}
          tabIndex={-1}
        >
          <InlineNotice title="Draft discarded" variant="success">
            {notice}
          </InlineNotice>
        </div>
      )}
      {discardError === null ? null : (
        <div className="drafts-page__notice">
          <InlineNotice
            action={
              <Button onClick={retry} variant="secondary">
                Refresh drafts
              </Button>
            }
            title={apiErrorTitle(
              discardError,
              discardError.status === 403 || discardError.status === 404
                ? "Draft unavailable"
                : "The draft could not be discarded"
            )}
            variant="error"
          >
            {discardError.status === 403 || discardError.status === 404
              ? "That draft is no longer available in this private workspace."
              : <ApiErrorMessage error={discardError} />}
          </InlineNotice>
        </div>
      )}

      <section aria-busy={state.status === "loading"} aria-labelledby="draft-list-heading">
        <div className="drafts-page__section-heading">
          <div>
            <p className="eyebrow">Your recipes in progress</p>
            <h2 id="draft-list-heading">Private drafts</h2>
          </div>
          {state.status === "ready" ? (
            <p aria-live="polite">
              {state.items.length} draft{state.items.length === 1 ? "" : "s"} shown
            </p>
          ) : null}
        </div>

        {state.status === "loading" ? <DraftListLoading /> : null}
        {state.status === "error" ? (
          <InlineNotice
            action={
              <Button
                icon={<RefreshIcon />}
                iconPosition="start"
                onClick={retry}
                variant="secondary"
              >
                Try again
              </Button>
            }
            title={apiErrorTitle(
              state.error,
              state.error.status === 401
                ? "Sign in to view your drafts"
                : "Drafts are taking a moment"
            )}
            variant="error"
          >
            {state.error.status === 403 || state.error.status === 404
              ? "Your private drafts are not available here."
              : <ApiErrorMessage error={state.error} />}
          </InlineNotice>
        ) : null}
        {state.status === "ready" && state.items.length === 0 ? (
          <div className="drafts-page__empty">
            <div className="drafts-page__empty-mark">
              <SparkIcon />
            </div>
            <h3>Your draft shelf is clear.</h3>
            <p>
              Add a photo of a recipe card, review the recipe proposal, and keep
              the draft private until it is ready to publish.
            </p>
            <a className="button button--primary" href="/drafts/new">
              Add your first draft
              <ArrowRightIcon />
            </a>
          </div>
        ) : null}
        {state.status === "ready" && state.items.length > 0 ? (
          <div className="draft-list-grid">
            {state.items.map((draft) => (
              <DraftCard
                draft={draft}
                key={draft.id}
                onDiscard={(next) => {
                  setDiscardError(null);
                  setSelected(next);
                }}
              />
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
              Load more drafts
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
              "The next drafts could not be loaded"
            )}
            variant="error"
          >
            <ApiErrorMessage error={loadMoreError} />
          </InlineNotice>
        )}
      </section>

      <ConfirmDialog
        busy={discarding}
        confirmLabel="Discard draft"
        destructive
        onCancel={() => setSelected(null)}
        onConfirm={() => void confirmDiscard()}
        open={selected !== null}
        title="Discard this private draft?"
      >
        <p>
          {selected?.title.trim() || "This untitled recipe"} and its private
          image will be removed. This action cannot be undone.
        </p>
      </ConfirmDialog>
    </main>
  );
}
