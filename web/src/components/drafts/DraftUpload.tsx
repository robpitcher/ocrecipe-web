import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent
} from "react";
import {
  type DraftSnapshot,
  RecipeApiError,
  uploadDraft
} from "../../api/client.js";
import {
  maximumImageMegabytes,
  readableFileSize,
  supportedImageAccept,
  supportedImageTypes,
  validateRecipeImage
} from "../../drafts/files.js";
import { ArrowRightIcon, PlusIcon, RefreshIcon, SparkIcon } from "../icons.js";
import {
  apiErrorTitle,
  ApiErrorMessage,
  Button,
  InlineNotice
} from "../ui/index.js";

interface DraftUploadProps {
  readonly onCreated: (snapshot: DraftSnapshot, file: File) => void;
  readonly onDirtyChange: (dirty: boolean) => void;
}

function asApiError(error: unknown): RecipeApiError {
  return error instanceof RecipeApiError
    ? error
    : new RecipeApiError({
        code: "NETWORK_ERROR",
        message: "OCRecipe could not create the draft."
      });
}

export function DraftUpload({
  onCreated,
  onDirtyChange
}: DraftUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  const uploadControllerRef = useRef<AbortController | null>(null);
  const uploadLockedRef = useRef(false);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<RecipeApiError | null>(null);
  const [selectionError, setSelectionError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      uploadControllerRef.current?.abort();
      if (previewUrlRef.current !== null) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      onDirtyChange(false);
    };
  }, [onDirtyChange]);

  useEffect(() => {
    if (file === null) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [file]);

  const chooseFile = (next: File) => {
    const issue = validateRecipeImage(next);
    if (issue !== undefined) {
      if (previewUrlRef.current !== null) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      setPreviewUrl(null);
      setFile(null);
      setSelectionError(issue);
      setError(null);
      setProgress(null);
      setStatus("");
      onDirtyChange(false);
      if (inputRef.current !== null) {
        inputRef.current.value = "";
      }
      return;
    }

    if (previewUrlRef.current !== null) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const nextPreview =
      typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(next)
        : null;
    previewUrlRef.current = nextPreview;
    setPreviewUrl(nextPreview);
    setFile(next);
    setSelectionError(null);
    setError(null);
    setProgress(null);
    setStatus(`${next.name} is ready to upload.`);
    onDirtyChange(true);
  };

  const clearFile = () => {
    if (previewUrlRef.current !== null) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
    setFile(null);
    setProgress(null);
    setStatus("");
    setSelectionError(null);
    setError(null);
    if (inputRef.current !== null) {
      inputRef.current.value = "";
    }
    onDirtyChange(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (busy) {
      return;
    }
    const files = Array.from(event.dataTransfer.files);
    if (files.length !== 1 || files[0] === undefined) {
      setSelectionError("Drop one recipe image at a time.");
      return;
    }
    chooseFile(files[0]);
  };

  const handleInput = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.files?.[0];
    if (next !== undefined) {
      chooseFile(next);
    }
  };

  const startUpload = async () => {
    if (file === null || uploadLockedRef.current || busy) {
      return;
    }

    const controller = new AbortController();
    uploadControllerRef.current = controller;
    uploadLockedRef.current = true;
    setBusy(true);
    setError(null);
    setProgress(0);
    setStatus("Uploading the recipe image…");
    try {
      const snapshot = await uploadDraft(
        file,
        (next) => {
          setProgress(next.percent);
          setStatus(
            next.percent < 100
              ? `Uploading the recipe image… ${next.percent}%`
              : "Recipe image uploaded. Creating the proposal…"
          );
        },
        controller.signal
      );
      setProgress(100);
      setStatus(
        snapshot.recipe.ocr.metadata.status === "failed"
          ? "The draft was saved, but the proposal needs another try."
          : "The recipe proposal is ready. Opening the editable draft…"
      );
      onDirtyChange(false);
      onCreated(snapshot, file);
    } catch (caught: unknown) {
      if (controller.signal.aborted) {
        return;
      }
      const nextError = asApiError(caught);
      setError(nextError);
      setStatus("");
      setProgress(null);
    } finally {
      if (uploadControllerRef.current === controller) {
        uploadControllerRef.current = null;
        uploadLockedRef.current = false;
        setBusy(false);
      }
    }
  };

  return (
    <main className="draft-page" id="main-content" tabIndex={-1}>
      <div className="draft-page__heading">
        <p className="eyebrow">
          <SparkIcon />
          Add from a photo
        </p>
        <h1>Turn a recipe photo into a draft.</h1>
        <p>
          Upload a handwritten card, cookbook page, or saved screenshot. AI
          creates a private, editable proposal directly from the image. Nothing
          is published for you.
        </p>
      </div>

      <div className="upload-layout">
        <section
          aria-busy={busy}
          aria-labelledby="upload-heading"
          className="upload-card card"
        >
          <div className="upload-card__copy">
            <p className="upload-card__step">Step 1 of 2</p>
            <h2 id="upload-heading">Choose your recipe image</h2>
            <p>
              The image stays private while you review and correct the
              extracted text.
            </p>
          </div>

          <div
            className={`dropzone${dragActive ? " dropzone--active" : ""}${
              busy ? " dropzone--busy" : ""
            }`}
            onDragEnter={(event) => {
              event.preventDefault();
              if (!busy) {
                setDragActive(true);
              }
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                setDragActive(false);
              }
            }}
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
          >
            <input
              accept={supportedImageAccept}
              aria-describedby={`upload-requirements${
                selectionError === null ? "" : " upload-image-error"
              }`}
              aria-invalid={selectionError === null ? undefined : true}
              className="sr-only"
              disabled={busy}
              id="recipe-image-upload"
              onChange={handleInput}
              ref={inputRef}
              tabIndex={-1}
              type="file"
            />
            <label className="sr-only" htmlFor="recipe-image-upload">
              Recipe image
            </label>

            {file === null ? (
              <div className="dropzone__empty">
                <span aria-hidden="true" className="dropzone__icon">
                  <PlusIcon />
                </span>
                <h3>Drop a recipe image here</h3>
                <p>or choose a file from your device</p>
                <Button
                  disabled={busy}
                  onClick={() => inputRef.current?.click()}
                  type="button"
                  variant="secondary"
                >
                  Choose recipe image
                </Button>
              </div>
            ) : (
              <div className="dropzone__selected">
                {previewUrl === null ? null : (
                  <img alt={`Preview of ${file.name}`} src={previewUrl} />
                )}
                <div>
                  <p className="dropzone__filename">{file.name}</p>
                  <p>{readableFileSize(file.size)}</p>
                </div>
                <Button
                  disabled={busy}
                  onClick={() => inputRef.current?.click()}
                  size="compact"
                  variant="ghost"
                >
                  Choose another
                </Button>
                <Button
                  disabled={busy}
                  onClick={clearFile}
                  size="compact"
                  variant="ghost"
                >
                  Remove
                </Button>
              </div>
            )}
          </div>

          <p className="upload-card__requirements" id="upload-requirements">
            {supportedImageTypes}. Maximum {maximumImageMegabytes} MB. Images
            must be larger than 50 × 50 and no more than 16,000 × 16,000 pixels.
          </p>

          {selectionError === null ? null : (
            <div id="upload-image-error">
              <InlineNotice title="Choose a supported image" variant="error">
                {selectionError}
              </InlineNotice>
            </div>
          )}

          {error === null ? null : (
            <InlineNotice
              action={
                <Button
                  icon={<RefreshIcon />}
                  iconPosition="start"
                  onClick={() => void startUpload()}
                  variant="secondary"
                >
                  Try again
                </Button>
              }
              title={apiErrorTitle(error, "The draft could not be created")}
              variant="error"
            >
              <ApiErrorMessage error={error} />
            </InlineNotice>
          )}

          <div className="upload-card__footer">
            <div
              aria-live="polite"
              className="upload-card__status"
              role="status"
            >
              {status === "" ? null : <span>{status}</span>}
              {progress === null ? null : (
                <progress
                  aria-label="Recipe image upload progress"
                  max={100}
                  value={progress}
                />
              )}
            </div>
            <Button
              disabled={file === null || busy}
              icon={<ArrowRightIcon />}
              loading={busy}
              onClick={() => void startUpload()}
              size="large"
            >
              {busy ? "Creating draft" : "Upload and read recipe"}
            </Button>
          </div>
        </section>

        <aside className="upload-guide" aria-label="What happens next">
          <p className="eyebrow">A careful first pass</p>
          <h2>Photo in. Editable recipe out.</h2>
          <ol>
            <li>
              <span>01</span>
              <div>
                <strong>AI reads the image</strong>
                <p>
                  The model creates one structured recipe proposal for you to
                  review.
                </p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <strong>You make it yours</strong>
                <p>Fix every field, compare the source, and add missing details.</p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <strong>Publish when ready</strong>
                <p>Saving stays private. Publishing is always an explicit action.</p>
              </div>
            </li>
          </ol>
        </aside>
      </div>
    </main>
  );
}
