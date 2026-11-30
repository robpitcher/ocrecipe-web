import type { HTMLAttributes, ReactNode } from "react";

interface CardProps extends HTMLAttributes<HTMLElement> {
  readonly children: ReactNode;
  readonly interactive?: boolean;
}

export function Card({
  children,
  className = "",
  interactive = false,
  ...props
}: CardProps) {
  return (
    <article
      {...props}
      className={[
        "card",
        interactive ? "card--interactive" : "",
        className
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </article>
  );
}
