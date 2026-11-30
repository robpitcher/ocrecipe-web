import { useCallback, useEffect, useRef, useState } from "react";
import { recipeIdSchema } from "@ocrecipe/shared";

export type AppRoute =
  | { readonly kind: "home"; readonly pathname: "/" }
  | {
      readonly kind: "recipes";
      readonly pathname: "/recipes";
      readonly search: string;
    }
  | {
      readonly id: string;
      readonly kind: "recipe-detail";
      readonly pathname: string;
    }
  | {
      readonly id: string;
      readonly kind: "recipe-editor";
      readonly pathname: string;
    }
  | {
      readonly kind: "drafts";
      readonly pathname: "/drafts";
      readonly search: string;
    }
  | { readonly kind: "new-draft"; readonly pathname: "/drafts/new" }
  | {
      readonly id: string;
      readonly kind: "draft-editor";
      readonly pathname: string;
    }
  | { readonly kind: "unsupported"; readonly pathname: string };

export interface NavigateOptions {
  readonly force?: boolean;
  readonly replace?: boolean;
}

export type AppNavigate = (
  pathname: string,
  options?: NavigateOptions
) => boolean;

function decodeRecipeId(value: string): string | undefined {
  try {
    const id = decodeURIComponent(value);
    return recipeIdSchema.safeParse(id).success ? id : undefined;
  } catch {
    return undefined;
  }
}

export function routeForPath(pathname: string, search = ""): AppRoute {
  const normalized =
    pathname.length > 1 ? pathname.replace(/\/+$/u, "") : pathname;
  if (normalized === "/") {
    return { kind: "home", pathname: "/" };
  }
  if (normalized === "/recipes") {
    return { kind: "recipes", pathname: normalized, search };
  }
  if (normalized === "/drafts") {
    return { kind: "drafts", pathname: normalized, search };
  }
  if (normalized === "/drafts/new") {
    return { kind: "new-draft", pathname: normalized };
  }

  const draftMatch = /^\/drafts\/([^/]+)$/u.exec(normalized);
  if (draftMatch?.[1] !== undefined) {
    const id = decodeRecipeId(draftMatch[1]);
    if (id !== undefined) {
      return { id, kind: "draft-editor", pathname: normalized };
    }
  }

  const recipeEditorMatch =
    /^\/recipes\/([^/]+)\/edit$/u.exec(normalized);
  if (recipeEditorMatch?.[1] !== undefined) {
    const id = decodeRecipeId(recipeEditorMatch[1]);
    if (id !== undefined) {
      return { id, kind: "recipe-editor", pathname: normalized };
    }
  }

  const recipeMatch = /^\/recipes\/([^/]+)$/u.exec(normalized);
  if (recipeMatch?.[1] !== undefined) {
    const id = decodeRecipeId(recipeMatch[1]);
    if (id !== undefined) {
      return { id, kind: "recipe-detail", pathname: normalized };
    }
  }

  return { kind: "unsupported", pathname: normalized };
}

export function isAppRoute(pathname: string): boolean {
  const route = routeForPath(pathname);
  return route.kind !== "unsupported";
}

function currentLocation(): string {
  return `${window.location.pathname}${window.location.search}`;
}

const historyIndexKey = "ocrecipeHistoryIndex";

function historyIndex(state: unknown): number | undefined {
  if (
    typeof state === "object" &&
    state !== null
  ) {
    const value = (state as Record<string, unknown>)[historyIndexKey];
    if (typeof value === "number" && Number.isSafeInteger(value)) {
      return value;
    }
  }
  return undefined;
}

export function useClientRouter(hasUnsavedChanges: boolean): {
  readonly navigate: AppNavigate;
  readonly route: AppRoute;
} {
  const [initialHistoryIndex] = useState(() => {
    const index = historyIndex(window.history.state) ?? 0;
    window.history.replaceState(
      {
        ...(typeof window.history.state === "object" &&
        window.history.state !== null
          ? window.history.state
          : {}),
        [historyIndexKey]: index
      },
      "",
      window.location.href
    );
    return index;
  });
  const [location, setLocation] = useState(currentLocation);
  const acceptedLocation = useRef(location);
  const acceptedHistoryIndex = useRef(initialHistoryIndex);
  const restoringHistory = useRef(false);
  const unsaved = useRef(hasUnsavedChanges);
  const parsedLocation = new URL(location, window.location.origin);
  const route = routeForPath(
    parsedLocation.pathname,
    parsedLocation.search
  );

  useEffect(() => {
    unsaved.current = hasUnsavedChanges;
  }, [hasUnsavedChanges]);

  const allowNavigation = useCallback((force: boolean): boolean => {
    return (
      force ||
      !unsaved.current ||
      window.confirm(
        "Leave this page? Your unsaved recipe changes will be lost."
      )
    );
  }, []);

  const navigate = useCallback<AppNavigate>(
    (pathname, options = {}) => {
      if (!allowNavigation(options.force === true)) {
        return false;
      }

      const url = new URL(pathname, window.location.origin);
      if (url.origin !== window.location.origin) {
        return false;
      }

      const next = `${url.pathname}${url.search}${url.hash}`;
      if (options.replace === true) {
        window.history.replaceState(
          { [historyIndexKey]: acceptedHistoryIndex.current },
          "",
          next
        );
      } else {
        acceptedHistoryIndex.current += 1;
        window.history.pushState(
          { [historyIndexKey]: acceptedHistoryIndex.current },
          "",
          next
        );
      }
      acceptedLocation.current = next;
      setLocation(next);
      return true;
    },
    [allowNavigation]
  );

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      if (restoringHistory.current) {
        restoringHistory.current = false;
        return;
      }
      const next = currentLocation();
      const nextHistoryIndex = historyIndex(event.state);
      if (!allowNavigation(false)) {
        if (
          nextHistoryIndex !== undefined &&
          nextHistoryIndex !== acceptedHistoryIndex.current
        ) {
          restoringHistory.current = true;
          window.history.go(
            acceptedHistoryIndex.current - nextHistoryIndex
          );
        }
        return;
      }

      acceptedLocation.current = next;
      acceptedHistoryIndex.current =
        nextHistoryIndex ?? acceptedHistoryIndex.current;
      setLocation(next);
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [allowNavigation]);

  return { navigate, route };
}
