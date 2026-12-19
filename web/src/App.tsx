import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent
} from "react";
import type { DraftSnapshot } from "./api/client.js";
import { signInUrl } from "./auth-navigation.js";
import { AppHeader } from "./components/AppHeader.js";
import {
  DraftEditor,
  type DraftEditorSeed
} from "./components/drafts/DraftEditor.js";
import { DraftUpload } from "./components/drafts/DraftUpload.js";
import { MyDrafts } from "./components/drafts/MyDrafts.js";
import { FeaturedRecipes } from "./components/FeaturedRecipes.js";
import { HomeHero } from "./components/HomeHero.js";
import { LeafIcon } from "./components/icons.js";
import { RecipeBrowse } from "./components/recipes/RecipeBrowse.js";
import { RecipeDetailPage } from "./components/recipes/RecipeDetail.js";
import { PublishedRecipeEditor } from "./components/recipes/PublishedRecipeEditor.js";
import {
  useClientRouter,
  isAppRoute,
  type AppRoute
} from "./hooks/useClientRouter.js";
import {
  useFeaturedRecipes,
  useSession
} from "./hooks/useHomeData.js";

function HomeExperience({
  canManage,
  route,
  featured
}: {
  readonly route: AppRoute;
  readonly canManage: boolean;
  readonly featured: ReturnType<typeof useFeaturedRecipes>;
}) {
  return (
    <>
      <main id="main-content" tabIndex={-1}>
        <div className="page-shell">
          <HomeHero canManage={canManage} />
          <FeaturedRecipes
            canManage={canManage}
            onRetry={featured.retry}
            state={featured.state}
          />
        </div>
      </main>
      {route.kind === "unsupported" ? (
        <p className="sr-only" role="status">
          This part of OCRecipe is not available yet.
        </p>
      ) : null}
    </>
  );
}

function SiteFooter() {
  const buildCommit: unknown = import.meta.env.VITE_BUILD_COMMIT_SHA;
  const buildRepository: unknown = import.meta.env.VITE_BUILD_REPOSITORY_URL;

  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <div className="site-footer__brand">
          <LeafIcon />
          <strong>OCRecipe</strong>
          <span>A quieter place to keep what tastes like home.</span>
        </div>
        <p>
          Shared favorites, private drafts, and something for the next meal.
          {typeof buildCommit === "string" && buildCommit &&
          typeof buildRepository === "string" && buildRepository ? (
            <>
              <br />
              <a href={`${buildRepository}/tree/${buildCommit}`}>
                Build: <code>{buildCommit.slice(0, 12)}</code>
              </a>
            </>
          ) : null}
        </p>
      </div>
    </footer>
  );
}

export function App() {
  const session = useSession();
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const { navigate, route } = useClientRouter(hasUnsavedChanges);
  const previousPathname = useRef(route.pathname);
  const featured = useFeaturedRecipes(
    6,
    route.kind === "home" || route.kind === "unsupported"
  );
  const [editorSeed, setEditorSeed] = useState<DraftEditorSeed | null>(null);
  const handleDirtyChange = useCallback((dirty: boolean) => {
    setHasUnsavedChanges(dirty);
  }, []);
  const handleInitialSeedConsumed = useCallback(() => {
    setEditorSeed(null);
  }, []);
  const routeName =
    route.kind === "home"
      ? "Home"
      : route.kind === "recipes"
        ? "All recipes"
        : route.kind === "recipe-detail"
          ? "Recipe details"
          : route.kind === "recipe-editor"
            ? "Edit recipe"
            : route.kind === "drafts"
              ? "My drafts"
              : route.kind === "new-draft"
                ? "Add recipe"
                : route.kind === "draft-editor"
                  ? "Review recipe draft"
                  : "Page unavailable";
  const privateRoute =
    route.kind === "recipe-editor" ||
    route.kind === "drafts" ||
    route.kind === "new-draft" ||
    route.kind === "draft-editor";

  useEffect(() => {
    document.title =
      route.kind === "home"
        ? "OCRecipe — Recipes worth sharing"
        : `${routeName} | OCRecipe`;

    if (previousPathname.current === route.pathname) {
      return;
    }
    previousPathname.current = route.pathname;
    document.getElementById("main-content")?.focus();
  }, [route.kind, route.pathname, routeName]);

  const onDraftCreated = (snapshot: DraftSnapshot, file: File) => {
    setEditorSeed({ file, snapshot });
    setHasUnsavedChanges(false);
    navigate(`/drafts/${encodeURIComponent(snapshot.recipe.id)}`, {
      force: true,
      replace: true
    });
  };

  const interceptAppLink = (event: MouseEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !(event.target instanceof Element)
    ) {
      return;
    }
    const anchor = event.target.closest("a[href]");
    if (
      !(anchor instanceof HTMLAnchorElement) ||
      anchor.download ||
      (anchor.target !== "" && anchor.target !== "_self")
    ) {
      return;
    }

    const url = new URL(anchor.href, window.location.href);
    if (
      url.origin !== window.location.origin ||
      url.hash !== "" ||
      !isAppRoute(url.pathname)
    ) {
      return;
    }

    event.preventDefault();
    navigate(`${url.pathname}${url.search}`);
  };

  let content: React.ReactNode;
  if (
    privateRoute &&
    session.status !== "authenticated"
  ) {
    content = (
      <main className="recipe-page" id="main-content" tabIndex={-1}>
        <div className="recipe-page__state">
          <div className="inline-notice inline-notice--info">
            <h1>
              {session.status === "loading"
                ? "Checking your sign-in"
                : "Sign in to manage recipes"}
            </h1>
            {session.status === "loading" ? (
              <p role="status">Checking access to private recipe tools…</p>
            ) : (
              <>
                <p>
                  Browse public recipes without an account. Recipe drafts and
                  owner controls stay private to signed-in users.
                </p>
                <a
                  className="button button--primary"
                  href={signInUrl(
                    "search" in route
                      ? `${route.pathname}${route.search}`
                      : route.pathname
                  )}
                >
                  Sign in
                </a>
              </>
            )}
          </div>
        </div>
      </main>
    );
  } else if (route.kind === "recipes") {
    content = (
      <RecipeBrowse
        canManage={session.status === "authenticated"}
        navigate={navigate}
        search={route.search}
      />
    );
  } else if (route.kind === "recipe-detail") {
    content = <RecipeDetailPage id={route.id} key={route.id} />;
  } else if (route.kind === "recipe-editor") {
    content = (
      <PublishedRecipeEditor
        id={route.id}
        key={route.id}
        onDirtyChange={handleDirtyChange}
      />
    );
  } else if (route.kind === "drafts") {
    content = <MyDrafts />;
  } else if (route.kind === "new-draft") {
    content = (
      <DraftUpload
        onCreated={onDraftCreated}
        onDirtyChange={handleDirtyChange}
      />
    );
  } else if (route.kind === "draft-editor") {
    content = (
      <DraftEditor
        id={route.id}
        {...(editorSeed?.snapshot.recipe.id === route.id
          ? { initialSeed: editorSeed }
          : {})}
        key={route.id}
        onDirtyChange={handleDirtyChange}
        onInitialSeedConsumed={handleInitialSeedConsumed}
      />
    );
  } else {
    content = (
      <HomeExperience
        canManage={session.status === "authenticated"}
        featured={featured}
        route={route}
      />
    );
  }

  return (
    <div className="app" onClickCapture={interceptAppLink}>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <AppHeader route={route} session={session} />
      <p
        aria-atomic="true"
        aria-live="polite"
        className="sr-only"
      >
        {routeName} page
      </p>
      {content}
      <SiteFooter />
    </div>
  );
}
