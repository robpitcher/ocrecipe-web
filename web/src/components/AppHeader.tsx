import type { SessionState } from "../hooks/useHomeData.js";
import type { AppRoute } from "../hooks/useClientRouter.js";
import { signInUrl } from "../auth-navigation.js";
import { GitHubIcon, LogoMark, PlusIcon, UserIcon } from "./icons.js";

interface AppHeaderProps {
  readonly route: AppRoute;
  readonly session: SessionState;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

function SessionIndicator({
  returnPath,
  session
}: {
  readonly returnPath: string;
  readonly session: SessionState;
}) {
  if (session.status === "authenticated") {
    return (
      <details className="account-menu">
        <summary
          aria-label={`Session status: signed in as ${session.user.displayName}`}
          className="session session--authenticated account-menu__summary"
        >
          <span aria-hidden="true" className="session__avatar">
            {initials(session.user.displayName)}
          </span>
          <span className="session__copy">
            <span className="session__label">Signed in</span>
            <span className="session__name">{session.user.displayName}</span>
          </span>
        </summary>
        <div className="account-menu__panel">
          <a className="account-menu__action" href="/.auth/logout">
            Sign out
          </a>
        </div>
      </details>
    );
  }

  if (session.status === "required") {
    return (
      <a
        aria-label="Sign in to add and manage recipes"
        className="session session--required"
        href={signInUrl(returnPath)}
      >
        <span aria-hidden="true" className="session__avatar">
          <UserIcon />
        </span>
        <span className="session__copy">
          <span className="session__label">Public recipes</span>
          <span className="session__name">Sign in</span>
        </span>
      </a>
    );
  }

  const message =
    session.status === "loading"
      ? "Checking your session…"
      : "Session unavailable";

  return (
    <div
      aria-label={`Session status: ${message}`}
      className={`session session--${session.status}`}
      role="status"
    >
      <span aria-hidden="true" className="session__avatar">
        <UserIcon />
      </span>
      <span className="session__copy">
        <span className="session__label">OCRecipe</span>
        <span className="session__name">{message}</span>
      </span>
    </div>
  );
}

export function AppHeader({ route, session }: AppHeaderProps) {
  const canManage = session.status === "authenticated";
  const returnPath =
    "search" in route
      ? `${route.pathname}${route.search}`
      : route.pathname;
  const recipeRoute =
    route.kind === "recipes" ||
    route.kind === "recipe-detail" ||
    route.kind === "recipe-editor";
  const draftRoute =
    route.kind === "drafts" ||
    route.kind === "draft-editor" ||
    route.kind === "new-draft";
  return (
    <header className="site-header">
      <div className="site-header__inner">
        <a aria-label="OCRecipe home" className="brand" href="/">
          <LogoMark className="brand__mark" />
          <span className="brand__wordmark">OCRecipe</span>
        </a>

        <nav aria-label="Primary navigation" className="primary-nav">
          <a aria-current={route.kind === "home" ? "page" : undefined} href="/">
            Home
          </a>
          <a
            aria-current={recipeRoute ? "page" : undefined}
            href="/recipes"
          >
            All recipes
          </a>
          {canManage ? (
            <a aria-current={draftRoute ? "page" : undefined} href="/drafts">
              My drafts
            </a>
          ) : null}
        </nav>

        <div className="site-header__actions">
          <a
            aria-label="Add recipe"
            className="button button--primary button--compact add-recipe-link"
            href={canManage ? "/drafts/new" : signInUrl("/drafts/new")}
          >
            <PlusIcon />
            <span>Add recipe</span>
          </a>
          <SessionIndicator returnPath={returnPath} session={session} />
          <a
            aria-label="View OCRecipe on GitHub"
            className="github-link"
            href="https://github.com/robpitcher/ocrecipe-web"
          >
            <GitHubIcon />
          </a>
        </div>
      </div>
    </header>
  );
}
