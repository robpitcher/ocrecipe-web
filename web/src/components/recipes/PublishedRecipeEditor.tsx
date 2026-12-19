import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent
} from "react";
import type {
  PublishedRecipeClient,
  RecipeEditableContent,
  RecipeVisibility
} from "@ocrecipe/shared";
import {
  fetchPublishedRecipe,
  RecipeApiError,
  replacePublishedImage,
  savePublishedRecipe,
  type PublishedRecipeSnapshot
} from "../../api/client.js";
import {
  maximumImageMegabytes,
  readableFileSize,
  supportedImageAccept,
  supportedImageTypes,
  validateRecipeImage
} from "../../drafts/files.js";
import {
  fieldErrorsFromIssues,
  formFingerprint,
  formFromContent,
  parsePublishContent,
  type DraftFieldErrors,
  type DraftFormState
} from "../../drafts/form.js";
import { ArrowRightIcon, RefreshIcon, SparkIcon } from "../icons.js";
import {
  apiErrorTitle,
  ApiErrorMessage,
  Button,
  InlineNotice
} from "../ui/index.js";
import {
  DraftFormFields,
  RecipeVisibilityField
} from "../drafts/DraftFormFields.js";

interface PublishedRecipeEditorProps {
  readonly id: string;
  readonly onDirtyChange: (dirty: boolean) => void;
}

type BusyAction = "load" | "replace" | "save" | null;

function asApiError(error: unknown): RecipeApiError {
  return error instanceof RecipeApiError
    ? error
    : new RecipeApiError({
        code: "NETWORK_ERROR",
        message: "OCRecipe could not complete that request."
      });
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function contentFromRecipe(
  recipe: PublishedRecipeClient
): RecipeEditableContent {
  return {
    title: recipe.title,
    ...(recipe.description === undefined
      ? {}
      : { description: recipe.description }),
    ingredients: recipe.ingredients,
    instructions: recipe.instructions,
    categories: recipe.categories,
    tags: recipe.tags,
    ...(recipe.timing === undefined ? {} : { timing: recipe.timing }),
    ...(recipe.servings === undefined ? {} : { servings: recipe.servings }),
    ...(recipe.notes === undefined ? {} : { notes: recipe.notes }),
    ...(recipe.source === undefined ? {} : { source: recipe.source })
  };
}

function errorsFromApi(error: RecipeApiError): DraftFieldErrors {
  const fields = error.details?.fields;
  return fields === undefined
    ? {}
    : fieldErrorsFromIssues(
        fields.map((field) => ({
          message: field.message,
          path: field.path.split(".")
        }))
      );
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

function PublishedImage({
  recipe
}: {
  readonly recipe: PublishedRecipeClient;
}) {
  const [failed, setFailed] = useState(false);
  if (recipe.image === undefined || failed) {
    return (
      <div
        aria-label={
          failed
            ? "Published recipe image could not be loaded"
            : "No published recipe image"
        }
        className="draft-image__fallback"
        role="img"
      >
        <span aria-hidden="true">✦</span>
        <p>
          {failed
            ? "The private recipe image could not be loaded."
            : "No image is attached to this recipe."}
        </p>
      </div>
    );
  }
  return (
    <img
      alt="Current published recipe image"
      height={recipe.image.height}
      onError={() => setFailed(true)}
      src={`/api/recipes/${encodeURIComponent(recipe.id)}/image?v=${encodeURIComponent(
        recipe.image.id
      )}`}
      width={recipe.image.width}
    />
  );
}

export function PublishedRecipeEditor({
  id,
  onDirtyChange
}: PublishedRecipeEditorProps) {
  const [snapshot, setSnapshot] =
    useState<PublishedRecipeSnapshot | null>(null);
  const [form, setForm] = useState<DraftFormState | null>(null);
  const [visibility, setVisibility] =
    useState<RecipeVisibility>("private");
  const [baseline, setBaseline] = useState("");
  const [busy, setBusy] = useState<BusyAction>("load");
  const [loadError, setLoadError] =
    useState<RecipeApiError | null>(null);
  const [actionError, setActionError] =
    useState<RecipeApiError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<DraftFieldErrors>({});
  const [status, setStatus] = useState(
    "Loading the published recipe…"
  );
  const [replacementProgress, setReplacementProgress] =
    useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const mutationControllerRef = useRef<AbortController | null>(null);
  const mutationLockedRef = useRef(false);
  const dirty =
    form !== null &&
    baseline !== "" &&
    (formFingerprint(form) !== baseline ||
      visibility !== snapshot?.recipe.visibility);
  const navigationGuarded =
    dirty || busy === "replace" || busy === "save";

  const commitSnapshot = useCallback(
    (next: PublishedRecipeSnapshot, replaceForm = true) => {
      setSnapshot(next);
      if (replaceForm) {
        const nextForm = formFromContent(contentFromRecipe(next.recipe));
        setForm(nextForm);
        setVisibility(next.recipe.visibility);
        setBaseline(formFingerprint(nextForm));
      }
      setFieldErrors({});
      setActionError(null);
      setLoadError(null);
    },
    []
  );

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const next = await fetchPublishedRecipe(id, signal);
      commitSnapshot(next);
      setStatus("The latest published recipe is ready to edit.");
      setBusy(null);
      return next;
    },
    [commitSnapshot, id]
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch((caught: unknown) => {
      if (controller.signal.aborted || isAbort(caught)) {
        return;
      }
      setLoadError(asApiError(caught));
      setStatus("");
      setBusy(null);
    });
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    onDirtyChange(navigationGuarded);
  }, [navigationGuarded, onDirtyChange]);

  useEffect(() => {
    return () => {
      mutationControllerRef.current?.abort();
      onDirtyChange(false);
    };
  }, [onDirtyChange]);

  useEffect(() => {
    if (!navigationGuarded) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [navigationGuarded]);

  const focusErrors = () => {
    window.requestAnimationFrame(() => errorSummaryRef.current?.focus());
  };

  const reloadLatest = async (discardConfirmed = false) => {
    if (
      dirty &&
      !discardConfirmed &&
      !window.confirm(
        "Reload the latest recipe? Your unsaved form edits will be discarded."
      )
    ) {
      return;
    }
    setBusy("load");
    setLoadError(null);
    setStatus("Reloading the latest published recipe…");
    try {
      await load();
    } catch (caught: unknown) {
      if (snapshot === null) {
        setLoadError(asApiError(caught));
      } else {
        setActionError(asApiError(caught));
      }
      setStatus("");
      setBusy(null);
    }
  };

  const handleSave = async (event?: FormEvent) => {
    event?.preventDefault();
    if (
      snapshot === null ||
      form === null ||
      mutationLockedRef.current ||
      busy !== null
    ) {
      return;
    }
    const parsed = parsePublishContent(form, visibility);
    setFieldErrors(parsed.errors);
    if (!parsed.ok) {
      setActionError(
        new RecipeApiError({
          code: "VALIDATION_ERROR",
          message:
            "Fix the highlighted recipe fields before saving."
        })
      );
      focusErrors();
      return;
    }

    const controller = new AbortController();
    mutationControllerRef.current = controller;
    mutationLockedRef.current = true;
    setBusy("save");
    setActionError(null);
    setStatus("Saving the published recipe…");
    try {
      const next = await savePublishedRecipe(
        snapshot.recipe.id,
        parsed.content,
        snapshot.recipe.version,
        snapshot.etag,
        controller.signal
      );
      commitSnapshot(next);
      setStatus(
        next.recipe.searchSync.status === "pending"
          ? "Recipe saved. Search indexing is still pending."
          : "Recipe changes saved."
      );
    } catch (caught: unknown) {
      if (!controller.signal.aborted) {
        const error = asApiError(caught);
        setActionError(error);
        setFieldErrors(errorsFromApi(error));
        setStatus("");
        focusErrors();
      }
    } finally {
      if (mutationControllerRef.current === controller) {
        mutationControllerRef.current = null;
        mutationLockedRef.current = false;
        setBusy(null);
      }
    }
  };

  const replaceImage = async (file: File) => {
    if (
      snapshot === null ||
      mutationLockedRef.current ||
      busy !== null
    ) {
      return;
    }
    const issue = validateRecipeImage(file);
    if (issue !== undefined) {
      setActionError(
        new RecipeApiError({
          code: "UNSUPPORTED_MEDIA_TYPE",
          message: issue
        })
      );
      if (fileInputRef.current !== null) {
        fileInputRef.current.value = "";
      }
      return;
    }

    const controller = new AbortController();
    mutationControllerRef.current = controller;
    mutationLockedRef.current = true;
    setBusy("replace");
    setActionError(null);
    setReplacementProgress(0);
    setStatus("Replacing the published recipe image…");
    try {
      const next = await replacePublishedImage(
        snapshot.recipe.id,
        file,
        snapshot.recipe.version,
        snapshot.etag,
        (progress) => setReplacementProgress(progress.percent),
        controller.signal
      );
      commitSnapshot(next, false);
      setReplacementProgress(null);
      setStatus("Recipe image replaced. Any local text edits are still here.");
    } catch (caught: unknown) {
      if (!controller.signal.aborted) {
        setActionError(asApiError(caught));
        setReplacementProgress(null);
        setStatus("");
      }
    } finally {
      if (mutationControllerRef.current === controller) {
        mutationControllerRef.current = null;
        mutationLockedRef.current = false;
        setBusy(null);
        if (fileInputRef.current !== null) {
          fileInputRef.current.value = "";
        }
      }
    }
  };

  const handleReplacement = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file !== undefined) {
      void replaceImage(file);
    }
  };

  if (snapshot === null || form === null) {
    const hidden =
      loadError?.status === 403 || loadError?.status === 404;
    return (
      <main className="draft-page" id="main-content" tabIndex={-1}>
        <div className="draft-page__heading draft-page__heading--compact">
          <p className="eyebrow">
            <SparkIcon />
            Owner editor
          </p>
          <h1>Opening the published recipe.</h1>
        </div>
        {loadError === null ? (
          <div className="draft-loading card" role="status">
            <span className="button__spinner" />
            <p>Loading the recipe fields…</p>
          </div>
        ) : (
          <div className="draft-page__load-error">
            <InlineNotice
              action={
                hidden ? undefined : (
                  <Button
                    icon={<RefreshIcon />}
                    iconPosition="start"
                    loading={busy === "load"}
                    onClick={() => void reloadLatest()}
                    variant="secondary"
                  >
                    Try again
                  </Button>
                )
              }
              title={apiErrorTitle(
                loadError,
                hidden
                  ? "Recipe unavailable"
                  : "The recipe could not be opened"
              )}
              variant="error"
            >
              {hidden ? (
                "This published recipe is not available to edit."
              ) : (
                <ApiErrorMessage error={loadError} />
              )}
              <p>
                <a className="text-link" href={`/recipes/${encodeURIComponent(id)}`}>
                  Back to recipe
                </a>
              </p>
            </InlineNotice>
          </div>
        )}
      </main>
    );
  }

  const recipe = snapshot.recipe;
  if (!recipe.isOwner) {
    return (
      <main className="draft-page" id="main-content" tabIndex={-1}>
        <h1 className="sr-only">Owner access required</h1>
        <div className="draft-page__load-error">
          <InlineNotice title="Owner access required" variant="error">
            Only the server-authoritative owner can edit this published recipe.
            <p>
              <a
                className="text-link"
                href={`/recipes/${encodeURIComponent(recipe.id)}`}
              >
                Return to the recipe
              </a>
            </p>
          </InlineNotice>
        </div>
      </main>
    );
  }

  const conflict = actionError?.code === "CONFLICT";
  const validationEntries = Object.entries(fieldErrors);
  const actionInProgress = busy !== null;

  return (
    <main
      aria-busy={actionInProgress}
      className="draft-page draft-page--editor"
      id="main-content"
      tabIndex={-1}
    >
      <div className="editor-heading">
        <div>
          <p className="eyebrow">
            <SparkIcon />
            Published recipe editor
          </p>
          <h1>{form.title.trim() || "Edit the published recipe"}</h1>
          <p>
            Update the saved text or replace its private image. Changes become
            part of the published recipe only after you save.
          </p>
        </div>
        <div className="editor-heading__meta">
          <span
            className={`draft-save-state ${
              dirty ? "draft-save-state--dirty" : ""
            }`}
            role="status"
          >
            {dirty ? "Unsaved changes" : "Published recipe saved"}
          </span>
          <span>Version {recipe.version}</span>
          <span>Published {formatDate(recipe.publishedAt)}</span>
        </div>
      </div>

      {recipe.searchSync.status === "pending" ? (
        <div className="editor-publish-result">
          <InlineNotice title="Search indexing is pending">
            The recipe is saved, but recent changes may take a moment to appear
            in search results.
          </InlineNotice>
        </div>
      ) : null}

      {actionError === null ? null : (
        <div
          className="editor-error-summary"
          id="published-action-error"
          ref={errorSummaryRef}
          tabIndex={-1}
        >
          <InlineNotice
            action={
              conflict ? (
                <Button
                  icon={<RefreshIcon />}
                  iconPosition="start"
                  loading={busy === "load"}
                  onClick={() => void reloadLatest(true)}
                  variant="secondary"
                >
                  Reload latest recipe
                </Button>
              ) : undefined
            }
            title={apiErrorTitle(
              actionError,
              conflict
                ? "This recipe changed in another request"
                : actionError.status === 403 || actionError.status === 404
                  ? "Recipe unavailable"
                  : "Those changes need attention"
            )}
            variant="error"
          >
            {actionError.status === 403 ||
            actionError.status === 404 ? (
              <p>This recipe is not available for that action.</p>
            ) : (
              <ApiErrorMessage error={actionError} />
            )}
            {conflict && actionError.details?.currentVersion !== undefined ? (
              <p>
                The latest server version is {actionError.details.currentVersion}.
                Reload it before saving again.
              </p>
            ) : null}
            {validationEntries.length === 0 ? null : (
              <ul>
                {validationEntries.map(([field, message]) => (
                  <li key={field}>{message}</li>
                ))}
              </ul>
            )}
          </InlineNotice>
        </div>
      )}

      <div className="editor-status" aria-live="polite" role="status">
        {status}
        {replacementProgress === null ? null : (
          <progress
            aria-label="Recipe image replacement progress"
            max={100}
            value={replacementProgress}
          />
        )}
      </div>

      <div className="editor-toolbar">
        <div className="editor-toolbar__copy">
          <strong>{dirty ? "You have local edits" : "Published copy is current"}</strong>
          <span>Saving updates the collection and schedules Search indexing.</span>
        </div>
        <div className="editor-toolbar__actions">
          <a
            className="button button--secondary"
            href={`/recipes/${encodeURIComponent(recipe.id)}`}
          >
            Cancel
          </a>
          <Button
            disabled={actionInProgress}
            loading={busy === "save"}
            onClick={() => void handleSave()}
          >
            Save changes
          </Button>
        </div>
      </div>

      <div className="editor-layout">
        <div className="editor-main">
          <form noValidate onSubmit={(event) => void handleSave(event)}>
            <DraftFormFields
              disabled={actionInProgress}
              errors={fieldErrors}
              form={form}
              mode="published"
              onChange={(next) => {
                setForm(next);
                setStatus("");
                setFieldErrors({});
              }}
            />
            <RecipeVisibilityField
              disabled={actionInProgress}
              onChange={setVisibility}
              value={visibility}
            />
            <div className="editor-form-actions">
              <a
                className="button button--secondary"
                href={`/recipes/${encodeURIComponent(recipe.id)}`}
              >
                View recipe
              </a>
              <Button
                disabled={actionInProgress}
                loading={busy === "save"}
                type="submit"
              >
                Save changes
              </Button>
            </div>
          </form>
        </div>

        <aside aria-label="Published recipe image" className="editor-aside published-editor-aside">
          <section className="draft-image-card card">
            <div className="draft-image-card__heading">
              <div>
                <p className="form-section__kicker">Recipe image</p>
                <h2>Keep the photo current</h2>
              </div>
              <span>
                {recipe.image === undefined
                  ? ""
                  : readableFileSize(recipe.image.byteLength)}
              </span>
            </div>
            <div
              className="draft-image"
              key={recipe.image?.id ?? "missing"}
            >
              <PublishedImage recipe={recipe} />
            </div>
            <input
              accept={supportedImageAccept}
              aria-describedby={`published-replacement-help${
                actionError?.code === "UNSUPPORTED_MEDIA_TYPE"
                  ? " published-action-error"
                  : ""
              }`}
              aria-invalid={
                actionError?.code === "UNSUPPORTED_MEDIA_TYPE"
                  ? true
                  : undefined
              }
              className="sr-only"
              disabled={actionInProgress}
              id="published-recipe-image"
              onChange={handleReplacement}
              ref={fileInputRef}
              tabIndex={-1}
              type="file"
            />
            <label className="sr-only" htmlFor="published-recipe-image">
              Replacement published recipe image
            </label>
            <Button
              disabled={actionInProgress}
              loading={busy === "replace"}
              onClick={() => fileInputRef.current?.click()}
              variant="secondary"
            >
              Replace image
            </Button>
            <p
              className="draft-image-card__help"
              id="published-replacement-help"
            >
              {supportedImageTypes}, up to {maximumImageMegabytes} MB. Image
              replacement is owner-only and keeps local text edits intact.
            </p>
          </section>

          <section className="published-editor-result card">
            <p className="form-section__kicker">After saving</p>
            <h2>Review the collection copy</h2>
            <p>
              Open the collection detail view to confirm the final reading
              layout.
            </p>
            <a
              className="button button--secondary"
              href={`/recipes/${encodeURIComponent(recipe.id)}`}
            >
              Open published recipe
              <ArrowRightIcon />
            </a>
          </section>
        </aside>
      </div>
    </main>
  );
}
