import type { ButtonHTMLAttributes, ReactNode } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly children: ReactNode;
  readonly icon?: ReactNode;
  readonly iconPosition?: "end" | "start";
  readonly loading?: boolean;
  readonly size?: "compact" | "default" | "large";
  readonly variant?: "ghost" | "primary" | "secondary";
}

export function Button({
  children,
  className = "",
  disabled,
  icon,
  iconPosition = "end",
  loading = false,
  size = "default",
  type = "button",
  variant = "primary",
  ...props
}: ButtonProps) {
  const classes = [
    "button",
    `button--${variant}`,
    `button--${size}`,
    loading ? "button--loading" : "",
    className
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      {...props}
      aria-busy={loading || undefined}
      className={classes}
      disabled={disabled || loading}
      type={type}
    >
      {icon !== undefined && iconPosition === "start" ? icon : null}
      <span className="button__label">{children}</span>
      {icon !== undefined && iconPosition === "end" ? icon : null}
      {loading ? <span aria-hidden="true" className="button__spinner" /> : null}
    </button>
  );
}
