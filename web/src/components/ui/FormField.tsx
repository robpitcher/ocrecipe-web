import {
  useId,
  type InputHTMLAttributes,
  type ReactNode
} from "react";

interface TextFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  readonly error?: string | undefined;
  readonly hint?: ReactNode;
  readonly icon?: ReactNode;
  readonly id?: string;
  readonly label: ReactNode;
  readonly labelMode?: "sr-only" | "visible";
}

export function TextField({
  className = "",
  error,
  hint,
  icon,
  id: suppliedId,
  label,
  labelMode = "visible",
  required,
  ...props
}: TextFieldProps) {
  const generatedId = useId();
  const id = suppliedId ?? `field-${generatedId}`;
  const hintId = hint === undefined ? undefined : `${id}-hint`;
  const errorId = error === undefined ? undefined : `${id}-error`;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div
      className={[
        "field",
        error === undefined ? "" : "field--invalid",
        className
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <label
        className={
          labelMode === "sr-only" ? "sr-only" : "field__label"
        }
        htmlFor={id}
      >
        {label}
        {required ? (
          <span aria-hidden="true" className="field__required">
            {" "}*
          </span>
        ) : null}
      </label>
      <div className="field__control">
        {icon === undefined ? null : (
          <span aria-hidden="true" className="field__icon">
            {icon}
          </span>
        )}
        <input
          {...props}
          aria-describedby={describedBy}
          aria-invalid={error === undefined ? undefined : true}
          id={id}
          required={required}
        />
      </div>
      {hint === undefined ? null : (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      )}
      {error === undefined ? null : (
        <p className="field__error" id={errorId}>
          {error}
        </p>
      )}
    </div>
  );
}
