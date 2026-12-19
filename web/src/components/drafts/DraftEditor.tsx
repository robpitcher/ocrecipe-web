import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent
} from "react";
import type {
  DraftRecipeClient,
  PublishRecipeResponse,
  RecipeVisibility
} from "@ocrecipe/shared";
import {
  type DraftSnapshot,
  fetchDraft,
  publishDraft,
  RecipeApiError,
  replaceDraftImage,
  saveDraft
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
  parseDraftContent,
  parsePublishContent,
  type DraftFieldErrors,
  type DraftFormState
} from "../../drafts/form.js";
import {
  ArrowRightIcon,
  RefreshIcon,
  SparkIcon
} from "../icons.js";
import {
  apiErrorTitle,
  ApiErrorMessage,
  Button,
  InlineNotice
} from "../ui/index.js";
import {
  DraftFormFields,
  RecipeVisibilityField
} from "./DraftFormFields.js";

export interface DraftEditorSeed {
  readonly file: File;
  readonly snapshot: DraftSnapshot;
}

interface DraftEditorProps {
  readonly id: string;
  readonly initialSeed?: DraftEditorSeed;
  readonly onDirtyChange: (dirty: boolean) => void;
  readonly onInitialSeedConsumed: () => void;
}

type BusyAction = "load" | "publish" | "replace" | "save" | null;

const reviewLabels: Record<string, string> = {
  title: "Title",
  description: "Description",
  ingredients: "Ingredients",
  instructions: "Method",
  categories: "Categories",
  tags: "Tags",
  timing: "Timing",
  servings: "Servings",
  notes: "Notes",
  source: "Source"
};

function asApiError(error: unknown): RecipeApiError {
  return error instanceof RecipeApiError
    ? error
    : new RecipeApiError({
        code: "NETWORK_ERROR",
        message: "OCRecipe could not complete that request."
      });
}

function contentFromDraft(recipe: DraftRecipeClient) {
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
  if (fields === undefined) {
    return {};
  }
  return fieldErrorsFromIssues(
    fields.map((field) => ({
      message: field.message,
      path: field.path.split(".")
    }))
  );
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

function idempotencyKey(): string {
  const random =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `publish-${random}`.slice(0, 128);
}

function DraftImage({
  recipe
}: {
  readonly recipe: DraftRecipeClient;
}) {
  const [failed, setFailed] = useState(false);
  const image = recipe.image;

  if (image === undefined) {
    return (
      <div className="draft-image__fallback" role="img" aria-label="No recipe image">
        <span aria-hidden="true">✦</span>
        <p>No image is attached to this draft.</p>
      </div>
    );
  }

  if (failed) {
    return (
      <div
        className="draft-image__fallback"
        role="img"
        aria-label="Recipe image could not be loaded"
      >
        <span aria-hidden="true">✦</span>
        <p>The private recipe image could not be loaded.</p>
      </div>
    );
  }

  return (
    <img
      alt="Current recipe draft image"
      height={image.height}
      onError={() => setFailed(true)}
      src={`/api/drafts/${encodeURIComponent(recipe.id)}/image?v=${encodeURIComponent(
        image.id
      )}`}
      width={image.width}
    />
  );
}

function ProposalPreview({
  recipe,
  onApply,
  disabled
}: {
  readonly disabled: boolean;
  readonly onApply: () => void;
  readonly recipe: DraftRecipeClient;
}) {
  const proposal = recipe.ocr.proposal;
  if (proposal === undefined) {
    return (
      <div className="ocr-proposal__empty">
        <p>No recipe proposal is available yet.</p>
      </div>
    );
  }

  const reviewedFields = recipe.ocr.reviewWarnings?.fields ?? [];
  return (
    <>
      <div className="ocr-proposal__header">
        <div>
          <p className="form-section__kicker">Recipe proposal</p>
          <h3>Suggested from the image</h3>
        </div>
        <span className="badge badge--cream">Not saved</span>
      </div>
      <p className="ocr-proposal__intro">
        This is the server’s original suggestion. The current form is never
        replaced until you choose to apply it.
      </p>
      {recipe.ocr.proposalProvenance?.status === "fallback" ? (
        <p className="ocr-proposal__fallback" role="status">
          This older proposal uses deterministic text parsing because AI
          structuring was unavailable. Review the original image carefully.
        </p>
      ) : null}
      <dl className="ocr-proposal__summary">
        <div>
          <dt>Title</dt>
          <dd>{proposal.title || "Not detected"}</dd>
        </div>
        <div>
          <dt>Ingredients</dt>
          <dd>
            {proposal.ingredients.length} item
            {proposal.ingredients.length === 1 ? "" : "s"}
          </dd>
        </div>
        <div>
          <dt>Method</dt>
          <dd>
            {proposal.instructions.length} step
            {proposal.instructions.length === 1 ? "" : "s"}
          </dd>
        </div>
        {proposal.timing === undefined ? null : (
          <div>
            <dt>Timing</dt>
            <dd>
              {proposal.timing.prepMinutes === undefined
                ? ""
                : `Prep ${proposal.timing.prepMinutes}m `}
              {proposal.timing.cookMinutes === undefined
                ? ""
                : `Cook ${proposal.timing.cookMinutes}m `}
              {proposal.timing.totalMinutes === undefined
                ? ""
                : `Total ${proposal.timing.totalMinutes}m`}
            </dd>
          </div>
        )}
      </dl>

      {reviewedFields.length === 0 ? null : (
        <div className="ocr-warning" role="status">
          <strong>Review recommended</strong>
          <p>
            The recipe parser marked these areas for a careful check:{" "}
            {reviewedFields
              .map((field) => reviewLabels[field] ?? field)
              .join(", ")}
            .
          </p>
        </div>
      )}

      <Button
        disabled={disabled}
        onClick={onApply}
        size="large"
        variant="secondary"
      >
        Apply recipe proposal
      </Button>
    </>
  );
}

function ProposalState({
  busy,
  hasRetryFile,
  onReplace,
  onRetry,
  recipe
}: {
  readonly busy: boolean;
  readonly hasRetryFile: boolean;
  readonly onReplace: () => void;
  readonly onRetry: () => void;
  readonly recipe: DraftRecipeClient;
}) {
  const status = recipe.ocr.metadata.status;
  if (status === "failed") {
    const message = (() => {
      switch (recipe.ocr.metadata.errorCode) {
        case "PARSER_THROTTLED":
        case "OCR_THROTTLED":
          return "Recipe proposal creation is temporarily throttled. Please retry.";
        case "PARSER_TIMEOUT":
        case "OCR_TIMEOUT":
          return "Recipe proposal creation timed out. Retry or continue editing manually.";
        case "PARSER_IMAGE_UNSUPPORTED":
        case "PARSER_INPUT_TOO_LARGE":
        case "OCR_NO_TEXT":
          return "This image could not produce a readable proposal. Try a clearer, supported image.";
        default:
          return "Recipe proposal creation is temporarily unavailable. Retry or continue editing manually.";
      }
    })();

    return (
      <InlineNotice
        action={
          <Button
            disabled={busy}
            icon={<RefreshIcon />}
            iconPosition="start"
            onClick={onRetry}
            variant="secondary"
          >
            Retry proposal
          </Button>
        }
        title="Recipe proposal needs another try"
        variant="error"
      >
        {message}{" "}
        {hasRetryFile
          ? "The uploaded file is ready to retry."
          : "Choose the image again to recreate the proposal."}
      </InlineNotice>
    );
  }
  if (status === "pending") {
    return (
      <InlineNotice
        action={
          <Button
            disabled={busy}
            icon={<RefreshIcon />}
            iconPosition="start"
            onClick={onReplace}
            variant="secondary"
          >
            Refresh proposal status
          </Button>
        }
        title="Recipe proposal is still processing"
      >
        Refresh the draft or replace the image to create another proposal.
      </InlineNotice>
    );
  }

  return (
    <div className="ocr-ready" role="status">
      <span aria-hidden="true">✓</span>
      <div>
        <strong>Recipe proposal ready</strong>
        <p>Review every suggestion against the source image.</p>
      </div>
    </div>
  );
}

export function DraftEditor({
  id,
  initialSeed,
  onDirtyChange,
  onInitialSeedConsumed
}: DraftEditorProps) {
  const initialSnapshot =
    initialSeed?.snapshot.recipe.id === id ? initialSeed.snapshot : undefined;
  const initialForm =
    initialSnapshot === undefined
      ? undefined
      : formFromContent(contentFromDraft(initialSnapshot.recipe));
  const [snapshot, setSnapshot] = useState<DraftSnapshot | null>(
    initialSnapshot ?? null
  );
  const [form, setForm] = useState<DraftFormState>(
    initialForm ?? {
      categories: "",
      cookMinutes: "",
      description: "",
      ingredients: [""],
      instructions: [""],
      notes: "",
      prepMinutes: "",
      servings: "",
      source: "",
      tags: "",
      title: "",
      totalMinutes: ""
    }
  );
  const [publishVisibility, setPublishVisibility] =
    useState<RecipeVisibility>("private");
  const [baseline, setBaseline] = useState(
    initialForm === undefined ? "" : formFingerprint(initialForm)
  );
  const [sourceFile, setSourceFile] = useState<File | null>(
    initialSeed?.file ?? null
  );
  const [busy, setBusy] = useState<BusyAction>(
    initialSnapshot === undefined ? "load" : null
  );
  const [loadError, setLoadError] = useState<RecipeApiError | null>(null);
  const [actionError, setActionError] = useState<RecipeApiError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<DraftFieldErrors>({});
  const [status, setStatus] = useState(
    initialSnapshot === undefined
      ? "Loading the private draft…"
      : "The draft is ready to review."
  );
  const [replacementProgress, setReplacementProgress] = useState<number | null>(
    null
  );
  const [published, setPublished] = useState<PublishRecipeResponse | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const publishAttemptRef = useRef<{
    readonly key: string;
    readonly signature: string;
  } | null>(null);
  const mutationControllerRef = useRef<AbortController | null>(null);
  const mutationLockedRef = useRef(false);
  const seedConsumedRef = useRef(false);
  const skipInitialFetchRef = useRef(initialSnapshot !== undefined);
  const dirty =
    published === null &&
    baseline !== "" &&
    (formFingerprint(form) !== baseline ||
      publishVisibility !== "private");
  const actionInProgress = busy !== null;
  const navigationGuarded =
    dirty || busy === "publish" || busy === "replace" || busy === "save";

  const commitLoadedDraft = useCallback((next: DraftSnapshot) => {
    const nextForm = formFromContent(contentFromDraft(next.recipe));
    setSnapshot(next);
    setForm(nextForm);
    setBaseline(formFingerprint(nextForm));
    setFieldErrors({});
    setActionError(null);
    setLoadError(null);
    setStatus("The latest saved draft is ready.");
  }, []);

  useEffect(() => {
    if (skipInitialFetchRef.current) {
      return;
    }
    const controller = new AbortController();
    void fetchDraft(id, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) {
          commitLoadedDraft(next);
          setBusy(null);
        }
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoadError(asApiError(caught));
        setStatus("");
        setBusy(null);
      });
    return () => controller.abort();
  }, [commitLoadedDraft, id]);

  useEffect(() => {
    if (
      initialSnapshot !== undefined &&
      !seedConsumedRef.current
    ) {
      seedConsumedRef.current = true;
      onInitialSeedConsumed();
    }
  }, [initialSnapshot, onInitialSeedConsumed]);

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
      !window.confirm("Reload the latest draft? Your unsaved form edits will be discarded.")
    ) {
      return;
    }
    setBusy("load");
    setLoadError(null);
    setStatus("Reloading the latest saved draft…");
    try {
      commitLoadedDraft(await fetchDraft(id));
    } catch (caught: unknown) {
      const nextError = asApiError(caught);
      if (snapshot === null) {
        setLoadError(nextError);
      } else {
        setActionError(nextError);
      }
      setStatus("");
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async (event?: FormEvent) => {
    event?.preventDefault();
    if (
      snapshot === null ||
      mutationLockedRef.current ||
      busy !== null ||
      published !== null
    ) {
      return;
    }
    const parsed = parseDraftContent(form);
    setFieldErrors(parsed.errors);
    if (!parsed.ok) {
      setActionError(
        new RecipeApiError({
          code: "VALIDATION_ERROR",
          message: "Fix the highlighted draft fields before saving."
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
    setStatus("Saving the private draft…");
    try {
      const next = await saveDraft(
        snapshot.recipe.id,
        parsed.content,
        snapshot.recipe.version,
        snapshot.etag,
        controller.signal
      );
      const savedForm = formFromContent(contentFromDraft(next.recipe));
      setSnapshot(next);
      setForm(savedForm);
      setBaseline(formFingerprint(savedForm));
      setFieldErrors({});
      setStatus(`Draft saved as version ${next.recipe.version}.`);
      publishAttemptRef.current = null;
    } catch (caught: unknown) {
      if (controller.signal.aborted) {
        return;
      }
      const nextError = asApiError(caught);
      setActionError(nextError);
      setFieldErrors(errorsFromApi(nextError));
      setStatus("");
      focusErrors();
    } finally {
      if (mutationControllerRef.current === controller) {
        mutationControllerRef.current = null;
        mutationLockedRef.current = false;
        setBusy(null);
      }
    }
  };

  const handlePublish = async () => {
    if (
      snapshot === null ||
      mutationLockedRef.current ||
      busy !== null ||
      published !== null
    ) {
      return;
    }
    const parsed = parsePublishContent(form, publishVisibility);
    setFieldErrors(parsed.errors);
    if (!parsed.ok) {
      setActionError(
        new RecipeApiError({
          code: "VALIDATION_ERROR",
          message:
            "A title, at least one ingredient, and at least one method step are required to publish."
        })
      );
      focusErrors();
      return;
    }

    const signature = `${snapshot.recipe.id}:${snapshot.recipe.version}:${formFingerprint(
      form
    )}:${publishVisibility}`;
    if (publishAttemptRef.current?.signature !== signature) {
      publishAttemptRef.current = {
        key: idempotencyKey(),
        signature
      };
    }

    const controller = new AbortController();
    mutationControllerRef.current = controller;
    mutationLockedRef.current = true;
    setBusy("publish");
    setActionError(null);
    setStatus("Publishing the reviewed recipe…");
    try {
      const result = await publishDraft(
        snapshot.recipe.id,
        parsed.content,
        snapshot.recipe.version,
        snapshot.etag,
        publishAttemptRef.current.key,
        controller.signal
      );
      setPublished(result.response);
      onDirtyChange(false);
      setBaseline(formFingerprint(form));
      setFieldErrors({});
      setStatus(
        result.response.recipe.searchSync.status === "pending"
          ? "The recipe is saved; Search indexing is still pending."
          : "The recipe is published and ready in the collection."
      );
      publishAttemptRef.current = null;
    } catch (caught: unknown) {
      if (controller.signal.aborted) {
        return;
      }
      const nextError = asApiError(caught);
      setActionError(nextError);
      setFieldErrors(errorsFromApi(nextError));
      setStatus("");
      focusErrors();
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
      busy !== null ||
      published !== null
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
    setSourceFile(file);
    setBusy("replace");
    setActionError(null);
    setReplacementProgress(0);
    setStatus("Replacing the private image and reading new text…");
    try {
      const next = await replaceDraftImage(
        snapshot.recipe.id,
        file,
        snapshot.recipe.version,
        snapshot.etag,
        (progress) => setReplacementProgress(progress.percent),
        controller.signal
      );
      setSnapshot(next);
      setFieldErrors({});
      setReplacementProgress(null);
      setStatus(
        "Image replacement saved. Review the new recipe proposal before applying it."
      );
      publishAttemptRef.current = null;
    } catch (caught: unknown) {
      if (controller.signal.aborted) {
        return;
      }
      setActionError(asApiError(caught));
      setReplacementProgress(null);
      setStatus("");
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

  const applyProposal = () => {
    const proposal = snapshot?.recipe.ocr.proposal;
    if (proposal === undefined || busy !== null || published !== null) {
      return;
    }
    setForm(formFromContent(proposal));
    setFieldErrors({});
    setActionError(null);
    setStatus(
      "Recipe proposal applied to the current form only. Save when the draft looks right."
    );
    publishAttemptRef.current = null;
  };

  if (snapshot === null) {
    const hidden =
      loadError?.status === 403 || loadError?.status === 404;
    return (
      <main
        className="draft-page draft-page--editor"
        id="main-content"
        tabIndex={-1}
      >
        <div className="editor-heading">
          <div>
            <p className="eyebrow">
              <SparkIcon />
              Private draft
            </p>
            <h1>Opening your recipe draft.</h1>
          </div>
          <div aria-hidden="true" className="editor-heading__meta">
            <span>Loading draft</span>
            <span>—</span>
          </div>
        </div>
        {loadError === null ? (
          <div className="draft-loading card" role="status">
            <span className="button__spinner" />
            <p>Loading the image and saved recipe fields…</p>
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
                  ? "Draft unavailable"
                  : "The draft could not be opened"
              )}
              variant="error"
            >
              {hidden
                ? "This draft is not available in your private workspace."
                : <ApiErrorMessage error={loadError} />}
            </InlineNotice>
          </div>
        )}
      </main>
    );
  }

  const recipe = snapshot.recipe;
  const conflict = actionError?.code === "CONFLICT";
  const validationEntries = Object.entries(fieldErrors);
  const publishedPending =
    published?.recipe.searchSync.status === "pending";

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
            Private recipe draft
          </p>
          <h1>{form.title.trim() || "Review your recipe draft"}</h1>
          <p>
            Compare the proposal with the original image, correct anything
            that matters, and save or publish only when you choose.
          </p>
        </div>
        <div className="editor-heading__meta">
          <span
            className={`draft-save-state ${
              dirty ? "draft-save-state--dirty" : ""
            }`}
            role="status"
          >
            {published !== null
              ? publishedPending
                ? "Index pending"
                : "Published"
              : dirty
                ? "Unsaved changes"
                : "All changes saved"}
          </span>
          <span>Version {published?.recipe.version ?? recipe.version}</span>
          <span>Expires {formatDate(recipe.expiresAt)}</span>
        </div>
      </div>

      {published === null ? null : (
        <div className="editor-publish-result">
          <InlineNotice
            title={
              publishedPending
                ? "Recipe saved; Search indexing is still pending"
                : "Recipe published"
            }
            variant={publishedPending ? "info" : "success"}
          >
            <p>
              {publishedPending
                ? "Publication completed, but this recipe is not searchable until indexing catches up."
                : "The published recipe is ready in the collection."}
            </p>
            <a
              className="button button--secondary button--compact"
              href={`/recipes/${encodeURIComponent(published.recipe.id)}`}
            >
              Open published recipe
              <ArrowRightIcon />
            </a>
          </InlineNotice>
        </div>
      )}

      {actionError === null ? null : (
        <div
          className="editor-error-summary"
          id="draft-action-error"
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
                  Reload latest draft
                </Button>
              ) : undefined
            }
            title={apiErrorTitle(
              actionError,
              conflict
                ? "This draft changed in another request"
                : actionError.status === 403 || actionError.status === 404
                  ? "Draft unavailable"
                  : "That action needs attention"
            )}
            variant="error"
          >
            {actionError.status === 403 ||
            actionError.status === 404 ? (
              <p>
                That private draft is not available for this action.
              </p>
            ) : (
              <ApiErrorMessage error={actionError} />
            )}
            {conflict && actionError.details?.currentVersion !== undefined ? (
              <p>
                The latest server version is{" "}
                {actionError.details.currentVersion}. Reload it before trying
                to save again. Reloading replaces unsaved fields in this tab.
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
            aria-label="Replacement image upload progress"
            max={100}
            value={replacementProgress}
          />
        )}
      </div>

      <div className="editor-toolbar">
        <div className="editor-toolbar__copy">
          <strong>{dirty ? "You have local edits" : "Draft saved privately"}</strong>
          <span>
            {dirty
              ? "Save them as a draft, or publish the reviewed version."
              : "Nothing is visible in the collection yet."}
          </span>
        </div>
        <div className="editor-toolbar__actions">
          <Button
            disabled={actionInProgress || published !== null}
            loading={busy === "save"}
            onClick={() => void handleSave()}
            variant="secondary"
          >
            Save draft
          </Button>
          <Button
            disabled={actionInProgress || published !== null}
            icon={<ArrowRightIcon />}
            loading={busy === "publish"}
            onClick={() => void handlePublish()}
          >
            Publish recipe
          </Button>
        </div>
      </div>

      <div className="editor-layout">
        <div className="editor-main">
          <form noValidate onSubmit={(event) => void handleSave(event)}>
            <DraftFormFields
              disabled={actionInProgress || published !== null}
              errors={fieldErrors}
              form={form}
              onChange={(next) => {
                setForm(next);
                setStatus("");
                setFieldErrors({});
              }}
            />
            <RecipeVisibilityField
              disabled={actionInProgress || published !== null}
              onChange={setPublishVisibility}
              value={publishVisibility}
            />
            <div className="editor-form-actions">
              <Button
                disabled={actionInProgress || published !== null}
                loading={busy === "save"}
                type="submit"
                variant="secondary"
              >
                Save draft
              </Button>
              <Button
                disabled={actionInProgress || published !== null}
                loading={busy === "publish"}
                onClick={() => void handlePublish()}
              >
                Publish recipe
              </Button>
            </div>
          </form>
        </div>

        <aside aria-label="Recipe image and proposal review" className="editor-aside">
          <section className="draft-image-card card">
            <div className="draft-image-card__heading">
              <div>
                <p className="form-section__kicker">Source image</p>
                <h2>Keep the original close</h2>
              </div>
              <span>{recipe.image ? readableFileSize(recipe.image.byteLength) : ""}</span>
            </div>
            <div className="draft-image" key={recipe.image?.id ?? "missing"}>
              <DraftImage recipe={recipe} />
            </div>
            <input
              accept={supportedImageAccept}
              aria-describedby={`replacement-image-help${
                actionError?.code === "UNSUPPORTED_MEDIA_TYPE"
                  ? " draft-action-error"
                  : ""
              }`}
              aria-invalid={
                actionError?.code === "UNSUPPORTED_MEDIA_TYPE"
                  ? true
                  : undefined
              }
              className="sr-only"
              disabled={actionInProgress || published !== null}
              id="replacement-recipe-image"
              onChange={handleReplacement}
              ref={fileInputRef}
              tabIndex={-1}
              type="file"
            />
            <label className="sr-only" htmlFor="replacement-recipe-image">
              Replacement recipe image
            </label>
            <Button
              disabled={actionInProgress || published !== null}
              loading={busy === "replace"}
              onClick={() => fileInputRef.current?.click()}
              variant="secondary"
            >
              Replace image and recreate proposal
            </Button>
            <p className="draft-image-card__help" id="replacement-image-help">
              {supportedImageTypes}, up to {maximumImageMegabytes} MB. Current
              form text stays unchanged when the new proposal arrives.
            </p>
          </section>

          <section className="ocr-state-card card">
            <ProposalState
              busy={actionInProgress || published !== null}
              hasRetryFile={sourceFile !== null}
              onReplace={() => void reloadLatest()}
              onRetry={() =>
                sourceFile === null
                  ? fileInputRef.current?.click()
                  : void replaceImage(sourceFile)
              }
              recipe={recipe}
            />
          </section>

          <section className="ocr-proposal card" aria-label="Recipe proposal">
            <ProposalPreview
              disabled={actionInProgress || published !== null}
              onApply={applyProposal}
              recipe={recipe}
            />
          </section>

          {recipe.ocr.raw === undefined ? null : (
            <details className="raw-ocr card">
              <summary>View original text extraction from an older draft</summary>
              <p>
                This is preserved output from an older OCR-based draft. New
                proposals are created directly from the image.
              </p>
              <pre>{recipe.ocr.raw.text}</pre>
            </details>
          )}
        </aside>
      </div>
    </main>
  );
}
