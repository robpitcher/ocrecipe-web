import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode
} from "react";
import { CloseIcon } from "../icons.js";
import { Button } from "./Button.js";

interface DialogProps {
  readonly children: ReactNode;
  readonly description?: ReactNode;
  readonly onDismiss: () => void;
  readonly open: boolean;
  readonly title: string;
}

export function Dialog({
  children,
  description,
  onDismiss,
  open,
  title
}: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }

    if (open && !dialog.open) {
      const activeElement = document.activeElement;
      returnFocusRef.current =
        activeElement instanceof HTMLElement ? activeElement : null;
      dialog.showModal();
      const initialFocus = dialog.querySelector<HTMLElement>(
        "[data-dialog-initial-focus]"
      );
      initialFocus?.focus({ preventScroll: true });
    } else if (!open && dialog.open) {
      dialog.close();
      const returnTarget = returnFocusRef.current;
      if (returnTarget?.isConnected) {
        returnTarget.focus({ preventScroll: true });
      }
      returnFocusRef.current = null;
    }
  }, [open]);

  const dismissOnBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.currentTarget === event.target) {
      onDismiss();
    }
  };

  const trapFocus = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== "Tab") {
      return;
    }

    const focusable = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
      )
    ].filter(
      (element) =>
        element.getClientRects().length > 0 &&
        element.getAttribute("aria-hidden") !== "true"
    );
    const first = focusable[0];
    const last = focusable.at(-1);
    if (first === undefined || last === undefined) {
      event.preventDefault();
      event.currentTarget.focus();
      return;
    }

    if (
      event.shiftKey &&
      (document.activeElement === first ||
        !event.currentTarget.contains(document.activeElement))
    ) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey &&
      (document.activeElement === last ||
        !event.currentTarget.contains(document.activeElement))
    ) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <dialog
      aria-describedby={description === undefined ? undefined : descriptionId}
      aria-labelledby={titleId}
      className="dialog"
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onClick={dismissOnBackdrop}
      onKeyDown={trapFocus}
      ref={dialogRef}
    >
      <div className="dialog__surface">
        <div className="dialog__header">
          <h2 id={titleId}>{title}</h2>
          <button
            aria-label="Close dialog"
            className="icon-button"
            onClick={onDismiss}
            type="button"
          >
            <CloseIcon />
          </button>
        </div>
        {description === undefined ? null : (
          <div className="dialog__description" id={descriptionId}>
            {description}
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}

interface ConfirmDialogProps {
  readonly busy?: boolean;
  readonly cancelLabel?: string;
  readonly children: ReactNode;
  readonly confirmLabel: string;
  readonly destructive?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly open: boolean;
  readonly title: string;
}

export function ConfirmDialog({
  busy = false,
  cancelLabel = "Cancel",
  children,
  confirmLabel,
  destructive = false,
  onCancel,
  onConfirm,
  open,
  title
}: ConfirmDialogProps) {
  const dismiss = () => {
    if (!busy) {
      onCancel();
    }
  };

  return (
    <Dialog
      description={children}
      onDismiss={dismiss}
      open={open}
      title={title}
    >
      <div className="dialog__actions">
        <Button
          data-dialog-initial-focus
          disabled={busy}
          onClick={onCancel}
          variant="secondary"
        >
          {cancelLabel}
        </Button>
        <Button
          className={destructive ? "button--danger" : ""}
          loading={busy}
          onClick={onConfirm}
          variant="primary"
        >
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}
