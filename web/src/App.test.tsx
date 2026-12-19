import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RecipeListItemClient } from "@ocrecipe/shared";
import { App } from "./App.js";
import { RecipePhotoDemo } from "./components/RecipePhotoDemo.js";

const sessionPayload = {
  user: {
    objectId: "11111111-1111-4111-8111-111111111111",
    displayName: "Local Test User"
  }
};

const imageMetadata = {
  id: "33333333-3333-4333-8333-333333333333",
  contentType: "image/png" as const,
  byteLength: 16_200,
  width: 1_200,
  height: 800,
  uploadedAt: "2026-11-20T12:00:00.000Z"
};

const recipe: RecipeListItemClient = {
  id: "22222222-2222-4222-8222-222222222222",
  title: "Sunday Tomato Tart",
  description:
    "A flaky, herby tart built for a slow table and a second helping.",
  categories: ["Dinner"],
  tags: ["vegetarian", "weekend"],
  timing: {
    prepMinutes: 20,
    cookMinutes: 35,
    totalMinutes: 55
  },
  servings: 6,
  ownerDisplayName: "Local Test User",
  isOwner: true,
  visibility: "public",
  image: imageMetadata,
  firstLetter: "S",
  publishedAt: "2026-11-20T12:00:00.000Z",
  updatedAt: "2026-11-20T12:05:00.000Z",
  version: 1,
  searchSync: {
    status: "synced"
  }
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: {
      "Content-Type": "application/json"
    },
    status
  });
}

function requestPath(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
}

function unavailableEnvelope() {
  return {
    error: {
      code: "SEARCH_UNAVAILABLE",
      message: "Recipe Search is temporarily unavailable.",
      details: {
        retryAfterSeconds: 1
      }
    },
    requestId: "55555555-5555-4555-8555-555555555555"
  };
}

function installFetch(
  featured: () => Response | Promise<Response> = () =>
    jsonResponse({ items: [] }),
  session: () => Response | Promise<Response> = () =>
    jsonResponse(sessionPayload)
) {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(
    (input) => {
      const path = requestPath(input);
      if (path === "/api/auth/session") {
        return Promise.resolve(session());
      }
      if (path.startsWith("/api/recipes/featured?")) {
        return Promise.resolve(featured());
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    }
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("home experience", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("links the abbreviated build commit to the full Git tree", async () => {
    const commit = "a1b2c3d4e5f61234567890123456789012345678";
    const repository = "https://github.com/example/recipe-fork";
    vi.stubEnv("VITE_BUILD_COMMIT_SHA", commit);
    vi.stubEnv("VITE_BUILD_REPOSITORY_URL", repository);
    installFetch();
    render(<App />);

    const footer = within(screen.getByRole("contentinfo"));
    expect(footer.getByRole("link", { name: "Build: a1b2c3d4e5f6" }))
      .toHaveAttribute("href", `${repository}/tree/${commit}`);
    await screen.findByLabelText("Session status: signed in as Local Test User");
  });

  it("omits the build label when no commit was provided", async () => {
    vi.stubEnv("VITE_BUILD_COMMIT_SHA", undefined);
    vi.stubEnv("VITE_BUILD_REPOSITORY_URL", "https://github.com/example/recipe-fork");
    installFetch();
    render(<App />);

    expect(screen.getByRole("contentinfo")).not.toHaveTextContent("Build:");
    await screen.findByLabelText("Session status: signed in as Local Test User");
  });

  it("keeps the shell useful while session and featured data are loading", () => {
    const never = new Promise<Response>(() => undefined);
    const fetchMock = vi.fn<typeof fetch>().mockReturnValue(never);
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Keep the recipes worth passing down."
      })
    ).toBeInTheDocument();
    expect(screen.getByRole("search")).toHaveAttribute(
      "action",
      "/recipes"
    );
    expect(screen.getByLabelText(/Session status: Checking/)).toBeInTheDocument();
    const repositoryLink = screen.getByRole("link", {
      name: "View OCRecipe on GitHub"
    });
    expect(repositoryLink).toHaveAttribute(
      "href",
      "https://github.com/robpitcher/ocrecipe-web"
    );
    expect(repositoryLink.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(
      screen.queryByRole("link", { name: "Sign out" })
    ).not.toBeInTheDocument();
    expect(screen.getByText("Loading featured recipes…")).toBeInTheDocument();
    expect(
      document.querySelector("[aria-busy='true']#featured")
    ).toBeInTheDocument();
  });

  it("puts the demo before search for signed-out visitors", async () => {
    installFetch(undefined, () => jsonResponse({ user: null }));
    render(<App />);

    const hero = await screen.findByRole("region", {
      name: "Keep the recipes worth passing down."
    });
    const children = Array.from(hero.children, (child) =>
      child.classList.item(0)
    );

    expect(hero).toHaveClass("home-hero--guest");
    expect(children).toEqual([
      "home-hero__copy",
      "recipe-photo-demo",
      "home-hero__actions"
    ]);
    expect(hero.querySelector(".home-hero__actions")).toHaveClass(
      "home-hero__guest-actions"
    );
    expect(
      screen.getByRole("link", { name: "Start with your first recipe" })
    ).toHaveAttribute(
      "href",
      "/.auth/login/aad?post_login_redirect_uri=%2Fdrafts%2Fnew"
    );
    expect(
      screen.getByText(
        "Illustrated demo. AI prepares a private recipe proposal for you to review and edit before saving or publishing."
      )
    ).toBeInTheDocument();
  });

  it("preserves the in-progress search and focus when session resolution changes the layout", async () => {
    let resolveSession!: (response: Response) => void;
    const pendingSession = new Promise<Response>((resolve) => {
      resolveSession = resolve;
    });
    installFetch(undefined, () => pendingSession);
    render(<App />);

    const search = await screen.findByRole("searchbox", {
      name: "Search saved recipes"
    });
    fireEvent.change(search, { target: { value: "lemon loaf" } });
    search.focus();

    act(() => {
      resolveSession(jsonResponse(sessionPayload));
    });
    await screen.findByLabelText("Session status: signed in as Local Test User");

    expect(document.querySelector(".home-hero")).toHaveClass("home-hero--member");
    expect(screen.getByRole("searchbox", { name: "Search saved recipes" })).toBe(search);
    expect(search).toHaveValue("lemon loaf");
    expect(search).toHaveFocus();
  });

  it("plays the story in order and cancels the previous timeline on restart", async () => {
    vi.useFakeTimers();
    render(<RecipePhotoDemo canManage />);

    try {
      fireEvent.click(screen.getByRole("button", { name: "Play demo" }));
      expect(document.querySelector(".recipe-photo-demo__scene")).toHaveAttribute("data-phase", "uploading");
      expect(screen.getByRole("status")).toHaveTextContent("A recipe photo is dragged into the upload area.");

      await act(() => vi.advanceTimersByTimeAsync(1_000));
      const previousStage = document.querySelector(".recipe-photo-demo__stage");
      fireEvent.click(screen.getByRole("button", { name: "Restart demo" }));
      expect(document.querySelector(".recipe-photo-demo__stage")).not.toBe(previousStage);
      await act(() => vi.advanceTimersByTimeAsync(1_500));
      expect(document.querySelector(".recipe-photo-demo__scene")).toHaveAttribute("data-phase", "uploading");
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(screen.getByRole("status")).toHaveTextContent("The recipe photo is being scanned.");
      await act(() => vi.advanceTimersByTimeAsync(2_500));
      expect(screen.getByRole("status")).toHaveTextContent("AI is analyzing the recipe photo.");
      await act(() => vi.advanceTimersByTimeAsync(1_700));
      expect(screen.getByRole("status")).toHaveTextContent("The photo becomes an AI-assisted recipe proposal.");
      await act(() => vi.advanceTimersByTimeAsync(2_800));
      expect(screen.getByRole("status")).toHaveTextContent("The proposal says four eggs; the original says three.");
      expect(document.querySelector(".recipe-photo-demo__egg-field")).toHaveTextContent("4 eggs");
      await act(() => vi.advanceTimersByTimeAsync(2_700));
      expect(document.querySelector(".recipe-photo-demo__egg-field")).toHaveTextContent("3 eggs");
      expect(document.querySelector(".recipe-photo-demo__draft-label")).toHaveTextContent("Editable draft");
      await act(() => vi.advanceTimersByTimeAsync(1_100));
      expect(document.querySelector(".recipe-photo-demo__scene")).toHaveAttribute("data-phase", "saving");
      await act(() => vi.advanceTimersByTimeAsync(2_499));
      expect(screen.queryByRole("button", { name: "Play again" })).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(screen.getByRole("status")).toHaveTextContent("The reviewed lemon loaf draft is saved privately.");
      expect(screen.getByRole("link", { name: "Preserve your first recipe" }))
        .toHaveAttribute("href", "/drafts/new");
      fireEvent.click(screen.getByRole("button", { name: "Play again" }));
      expect(document.querySelector(".recipe-photo-demo__egg-field")).toHaveTextContent("4 eggs");
      expect(document.querySelector(".recipe-photo-demo__scene")).toHaveAttribute("data-phase", "uploading");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the completed story immediately for reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    render(<RecipePhotoDemo canManage={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Play demo" }));

    expect(screen.getByRole("status")).toHaveTextContent("The reviewed lemon loaf draft is saved privately.");
    expect(document.querySelector(".recipe-photo-demo__egg-field")).toHaveTextContent("3 eggs");
    expect(screen.getByRole("link", { name: "Preserve your first recipe" }))
      .toHaveAttribute("href", "/.auth/login/aad?post_login_redirect_uri=%2Fdrafts%2Fnew");
    expect(screen.getByRole("button", { name: "Play again" })).toBeInTheDocument();
  });

  it("shows the authenticated display name and featured recipe projection", async () => {
    const fetchMock = installFetch(() => jsonResponse({ items: [recipe] }));

    render(<App />);

    expect(
      await screen.findByLabelText(
        "Session status: signed in as Local Test User"
      )
    ).toBeInTheDocument();
    const hero = document.querySelector(".home-hero");
    expect(hero).toHaveClass("home-hero--member");
    expect(hero?.firstElementChild).toHaveClass("home-hero__copy");
    expect(hero?.querySelector(".home-hero__actions .recipe-search")).not.toBeNull();
    expect(hero?.children[1]).toHaveClass("home-hero__actions");
    expect(hero?.children[2]).toHaveClass("recipe-photo-demo");
    const account = screen.getByLabelText(
      "Session status: signed in as Local Test User"
    );
    fireEvent.click(account);
    expect(account.closest("details")).toHaveAttribute("open");
    expect(screen.getByRole("link", { name: "Sign out" })).toHaveAttribute(
      "href",
      "/.auth/logout"
    );
    expect(
      screen.getByRole("heading", { level: 3, name: recipe.title })
    ).toBeInTheDocument();
    expect(screen.getByText("Dinner")).toBeInTheDocument();
    expect(screen.getByText("55 min")).toBeInTheDocument();
    expect(screen.getByText("Serves 6")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([path]) => requestPath(path))).toEqual([
      "/api/auth/session",
      "/api/recipes/featured?count=6"
    ]);
    expect(
      screen.getByRole("img", { name: `${recipe.title} recipe` })
    ).toHaveAttribute("src", `/api/recipes/${recipe.id}/image`);
  });

  it("replaces a failed recipe image with the branded original fallback", async () => {
    installFetch(() => jsonResponse({ items: [recipe] }));
    render(<App />);

    fireEvent.error(
      await screen.findByRole("img", {
        name: `${recipe.title} recipe`
      })
    );

    expect(
      screen.getByRole("img", {
        name: `Image unavailable for ${recipe.title}`
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: `${recipe.title} recipe` })
    ).not.toBeInTheDocument();
  });

  it("offers a useful first-recipe state instead of invented featured content", async () => {
    installFetch();
    render(<App />);

    expect(
      await screen.findByRole("heading", {
        level: 3,
        name: "Make room for the first favorite."
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Add the first recipe" })
    ).toHaveAttribute("href", "/drafts/new");
    expect(screen.queryByRole("heading", { name: "Example recipe" }))
      .not.toBeInTheDocument();
  });

  it("surfaces featured errors and retries without discarding the shell", async () => {
    let featuredCalls = 0;
    installFetch(() => {
      featuredCalls += 1;
      return featuredCalls === 1
        ? jsonResponse(unavailableEnvelope(), 503)
        : jsonResponse({ items: [recipe] });
    });
    render(<App />);

    expect(
      await screen.findByRole("alert")
    ).toHaveTextContent("Today’s picks are taking a moment");
    expect(screen.getByText(unavailableEnvelope().error.message))
      .toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(screen.getByText("Loading featured recipes…")).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", {
        level: 3,
        name: recipe.title
      })
    ).toBeInTheDocument();
    expect(featuredCalls).toBe(2);
  });

  it("keeps the home content visible when authentication is required", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation((input) => {
        if (requestPath(input) === "/api/auth/session") {
          return Promise.resolve(jsonResponse({ user: null }));
        }
        return Promise.resolve(jsonResponse({ items: [recipe] }));
      });
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    expect(
      await screen.findByLabelText("Sign in to add and manage recipes")
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Sign out" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "My drafts" })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Add recipe" })
    ).toHaveAttribute(
      "href",
      "/.auth/login/aad?post_login_redirect_uri=%2Fdrafts%2Fnew"
    );
    expect(
      screen.getByRole("link", {
        name: "Sign in to add and manage recipes"
      })
    ).toHaveAttribute(
      "href",
      "/.auth/login/aad?post_login_redirect_uri=%2F"
    );
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Keep the recipes worth passing down."
      })
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", {
        level: 3,
        name: recipe.title
      })
    ).toBeInTheDocument();
  });

  it("does not expose account logout when the session is unavailable", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      return Promise.resolve(
        requestPath(input) === "/api/auth/session"
          ? jsonResponse(unavailableEnvelope(), 503)
          : jsonResponse({ items: [] })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    expect(
      await screen.findByLabelText("Session status: Session unavailable")
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Sign out" })
    ).not.toBeInTheDocument();
  });
});
