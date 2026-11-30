import type { HTMLAttributes } from "react";

interface SkeletonProps extends HTMLAttributes<HTMLSpanElement> {
  readonly shape?: "block" | "circle" | "line";
}

export function Skeleton({
  className = "",
  shape = "block",
  ...props
}: SkeletonProps) {
  return (
    <span
      {...props}
      aria-hidden="true"
      className={["skeleton", `skeleton--${shape}`, className]
        .filter(Boolean)
        .join(" ")}
    />
  );
}

export function RecipeCardSkeleton() {
  return (
    <div aria-hidden="true" className="card recipe-card recipe-card--skeleton">
      <Skeleton className="recipe-card__skeleton-media" />
      <div className="recipe-card__body">
        <Skeleton
          className="recipe-card__skeleton-kicker"
          shape="line"
        />
        <Skeleton className="recipe-card__skeleton-title" shape="line" />
        <Skeleton className="recipe-card__skeleton-copy" shape="line" />
        <Skeleton className="recipe-card__skeleton-copy-short" shape="line" />
        <div className="recipe-card__skeleton-footer">
          <Skeleton className="recipe-card__skeleton-avatar" shape="circle" />
          <Skeleton className="recipe-card__skeleton-name" shape="line" />
        </div>
      </div>
    </div>
  );
}
