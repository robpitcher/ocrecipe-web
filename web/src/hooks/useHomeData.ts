import { useCallback, useEffect, useState } from "react";
import type {
  ClientAuthenticatedUser,
  RecipeListItemClient
} from "@ocrecipe/shared";
import {
  fetchAuthenticatedSession,
  fetchFeaturedRecipes,
  RecipeApiError
} from "../api/client.js";

export type SessionState =
  | { readonly status: "loading" }
  | { readonly status: "authenticated"; readonly user: ClientAuthenticatedUser }
  | { readonly status: "required"; readonly message: string }
  | { readonly status: "unavailable"; readonly message: string };

export type FeaturedState =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly items: readonly RecipeListItemClient[];
    }
  | { readonly status: "error"; readonly error: RecipeApiError };

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function useSession(): SessionState {
  const [session, setSession] = useState<SessionState>({
    status: "loading"
  });

  useEffect(() => {
    const controller = new AbortController();

    const load = async (): Promise<void> => {
      try {
        const user = await fetchAuthenticatedSession(controller.signal);
        if (!controller.signal.aborted) {
          setSession(
            user === null
              ? {
                  status: "required",
                  message: "Sign in to manage your recipes."
                }
              : { status: "authenticated", user }
          );
        }
      } catch (error: unknown) {
        if (controller.signal.aborted || isAbort(error)) {
          return;
        }

        const apiError =
          error instanceof RecipeApiError
            ? error
            : new RecipeApiError({
                code: "NETWORK_ERROR",
                message: "OCRecipe could not verify the current sign-in."
              });
        setSession(
          apiError.status === 401
            ? { status: "required", message: apiError.message }
            : { status: "unavailable", message: apiError.message }
        );
      }
    };

    void load();
    return () => controller.abort();
  }, []);

  return session;
}

export function useFeaturedRecipes(count = 6, enabled = true): {
  readonly state: FeaturedState;
  readonly retry: () => void;
} {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<FeaturedState>({
    status: "loading"
  });

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const controller = new AbortController();

    const load = async (): Promise<void> => {
      try {
        const response = await fetchFeaturedRecipes(
          controller.signal,
          count
        );
        if (!controller.signal.aborted) {
          setState({ status: "ready", items: response.items });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted || isAbort(error)) {
          return;
        }

        setState({
          status: "error",
          error:
            error instanceof RecipeApiError
              ? error
              : new RecipeApiError({
                  code: "NETWORK_ERROR",
                  message:
                    "Featured recipes could not be loaded right now."
                })
        });
      }
    };

    void load();
    return () => controller.abort();
  }, [count, enabled, revision]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    setRevision((current) => current + 1);
  }, []);

  return { state, retry };
}
