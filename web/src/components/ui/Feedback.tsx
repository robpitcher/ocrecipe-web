import type { ReactNode } from "react";
import { CloseIcon } from "../icons.js";
import {
  isThrottledApiError,
  type ApiErrorLike
} from "./apiErrors.js";

interface InlineNoticeProps {
  readonly action?: ReactNode;
  readonly children: ReactNode;
  readonly title: string;
  readonly variant?: "error" | "info" | "success";
}

export function ApiErrorMessage({
  error
}: {
  readonly error: ApiErrorLike;
}) {
  const retryAfter =
    error.retryAfterSeconds === undefined
      ? null
      : `Try again in ${error.retryAfterSeconds} second${
          error.retryAfterSeconds === 1 ? "" : "s"
        }.`;

  return (
    <>
      <p>
        {isThrottledApiError(error)
          ? "OCRecipe is temporarily limiting requests. Your current page and edits are still here."
          : error.message}
      </p>
      {retryAfter === null ? null : <p>{retryAfter}</p>}
    </>
  );
}

export function InlineNotice({
  action,
  children,
  title,
  variant = "info"
}: InlineNoticeProps) {
  return (
    <div
      className={`inline-notice inline-notice--${variant}`}
      role={variant === "error" ? "alert" : "status"}
    >
      <span aria-hidden="true" className="inline-notice__symbol">
        {variant === "success" ? "✓" : variant === "error" ? "!" : "i"}
      </span>
      <div className="inline-notice__content">
        <p className="inline-notice__title">{title}</p>
        <div className="inline-notice__body">{children}</div>
      </div>
      {action === undefined ? null : (
        <div className="inline-notice__action">{action}</div>
      )}
    </div>
  );
}

interface ToastProps {
  readonly children: ReactNode;
  readonly onDismiss?: () => void;
  readonly tone?: "error" | "neutral" | "success";
}

export function Toast({
  children,
  onDismiss,
  tone = "neutral"
}: ToastProps) {
  return (
    <div
      aria-live={tone === "error" ? "assertive" : "polite"}
      className={`toast toast--${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      <span className="toast__message">{children}</span>
      {onDismiss === undefined ? null : (
        <button
          aria-label="Dismiss notification"
          className="toast__dismiss"
          onClick={onDismiss}
          type="button"
        >
          <CloseIcon />
        </button>
      )}
    </div>
  );
}
