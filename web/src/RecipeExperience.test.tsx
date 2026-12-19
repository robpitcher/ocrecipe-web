import {
  fireEvent,
  render,
  screen,
  waitFor
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DraftRecipeClient,
  DraftRecipeListItem,
  PublishedRecipeClient,
  RecipeListItemClient,
  RecipeListResponse
} from "@ocrecipe/shared";
import { App } from "./App.js";
import {
  deleteDraft,
  deletePublishedRecipe,
  fetchAuthenticatedSession,
  fetchDraft,
  fetchDrafts,
  fetchFeaturedRecipes,
  fetchPublishedRecipe,
  fetchRecipes,
  RecipeApiError,
  replacePublishedImage,
  savePublishedRecipe
} from "./api/client.js";

vi.mock("./api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api/client.js")>();
  return {
    ...actual,
    deleteDraft: vi.fn(),
    deletePublishedRecipe: vi.fn(),
    fetchAuthenticatedSession: vi.fn(),
    fetchDraft: vi.fn(),
    fetchDrafts: vi.fn(),
    fetchFeaturedRecipes: vi.fn(),
    fetchPublishedRecipe: vi.fn(),
    fetchRecipes: vi.fn(),
    replacePublishedImage: vi.fn(),
    savePublishedRecipe: vi.fn()
  };
});

const recipeId = "22222222-2222-4222-8222-222222222222";
const draftId = "77777777-7777-4777-8777-777777777777";
const createdAt = "2026-11-20T12:00:00.000Z";
const updatedAt = "2026-11-20T12:05:00.000Z";
const expiresAt = "2026-12-20T12:05:00.000Z";
const image = {
  id: "33333333-3333-4333-8333-333333333333",
  contentType: "image/png" as const,
  byteLength: 1_200,
  width: 960,
  height: 720,
  uploadedAt: createdAt
};

function listRecipe(
  overrides: Partial<RecipeListItemClient> = {}
): RecipeListItemClient {
  return {
    id: recipeId,
    title: "Sunday Tomato Tart",
    description: "A flaky tart for a slow table.",
    categories: ["Dinner"],
    tags: ["vegetarian"],
    timing: {
      prepMinutes: 20,
      cookMinutes: 35,
      totalMinutes: 55
    },
    servings: 6,
    ownerDisplayName: "RTL Local Fixture",
    isOwner: true,
    visibility: "private",
    image,
    firstLetter: "S",
    publishedAt: createdAt,
    updatedAt,
    version: 1,
    searchSync: { status: "synced" },
    ...overrides
  };
}

function publishedRecipe(
  overrides: Partial<PublishedRecipeClient> = {}
): PublishedRecipeClient {
  return {
    id: recipeId,
    ownerDisplayName: "RTL Local Fixture",
    isOwner: true,
    visibility: "private",
    createdAt,
    updatedAt,
    version: 1,
    status: "published",
    title: "Sunday Tomato Tart",
    description: "A flaky tart for a slow table.",
    ingredients: ["1 sheet pastry", "4 ripe tomatoes"],
    instructions: [
      "Layer the tomatoes over the pastry.",
      "Bake until deeply golden."
    ],
    categories: ["Dinner"],
    tags: ["vegetarian", "weekend"],
    timing: {
      prepMinutes: 20,
      cookMinutes: 35,
      totalMinutes: 55
    },
    servings: 6,
    notes: "Let it stand for ten minutes before slicing.",
    source: "Family recipe box",
    image,
    publishedAt: createdAt,
    searchSync: { status: "synced" },
    ...overrides
  };
}

function response(
  items: readonly RecipeListItemClient[],
  options: {
    readonly hasMore?: boolean;
    readonly token?: string;
    readonly totalCount?: number;
  } = {}
): RecipeListResponse {
  return {
    items: [...items],
    facets: {
      categories: [
        { value: "Dinner", count: 2 },
        { value: "Breakfast", count: 1 }
      ],
      tags: [{ value: "vegetarian", count: 1 }]
    },
    pagination: {
      pageSize: 12,
      itemCount: items.length,
      totalCount: options.totalCount ?? items.length,
      hasMore: options.hasMore ?? false,
      ...(options.token === undefined
        ? {}
        : { nextContinuationToken: options.token })
    }
  };
}

function draft(overrides: Partial<DraftRecipeClient> = {}): DraftRecipeClient {
  return {
    id: draftId,
    ownerDisplayName: "RTL Local Fixture",
    isOwner: true,
    createdAt,
    updatedAt,
    version: 1,
    status: "draft",
    title: "Unfinished Soup",
    description: "",
    ingredients: ["2 carrots"],
    instructions: ["Simmer until tender."],
    categories: ["Soup"],
    tags: [],
    image,
    ocr: {
      metadata: {
        provider: "azure-openai",
        status: "succeeded",
        requestedAt: createdAt,
        completedAt: createdAt
      },
      proposal: {
        title: "Unfinished Soup",
        ingredients: ["2 carrots"],
        instructions: ["Simmer until tender."],
        categories: ["Soup"],
        tags: []
      },
      proposalProvenance: {
        provider: "azure-openai",
        status: "succeeded",
        deployment: "recipe-parser",
        modelVersion: "2026-09-22"
      }
    },
    searchSync: { status: "notRequired" },
    draftRetentionDays: 30,
    expiresAt,
    ...overrides
  };
}

function draftListItem(
  overrides: Partial<DraftRecipeListItem> = {}
): DraftRecipeListItem {
  return {
    id: draftId,
    title: "Unfinished Soup",
    ownerDisplayName: "RTL Local Fixture",
    isOwner: true,
    image,
    version: 1,
    updatedAt,
    expiresAt,
    draftRetentionDays: 30,
    ...overrides
  };
}

beforeEach(() => {
  vi.mocked(fetchAuthenticatedSession).mockResolvedValue({
    objectId: "11111111-1111-4111-8111-111111111111",
    displayName: "RTL Local Fixture"
  });
  vi.mocked(fetchFeaturedRecipes).mockResolvedValue({ items: [] });
  vi.mocked(fetchRecipes).mockResolvedValue(response([listRecipe()]));
  vi.mocked(fetchPublishedRecipe).mockResolvedValue({
    etag: '"recipe-version-1"',
    recipe: publishedRecipe()
  });
  vi.mocked(fetchDrafts).mockResolvedValue({
    items: [draftListItem()],
    pagination: {
      pageSize: 12,
      itemCount: 1,
      hasMore: false
    }
  });
  vi.mocked(fetchDraft).mockResolvedValue({
    etag: '"draft-version-1"',
    recipe: draft()
  });
  vi.mocked(deleteDraft).mockResolvedValue({
    recipe: {
      id: draftId,
      ownerDisplayName: "RTL Local Fixture",
      isOwner: true,
      createdAt,
      updatedAt,
      version: 2,
      status: "deleted",
      deletedAt: updatedAt,
      cleanup: { image: "succeeded", search: "notRequired" },
      searchSync: { status: "notRequired" }
    }
  });
  vi.mocked(deletePublishedRecipe).mockResolvedValue({
    recipe: {
      id: recipeId,
      ownerDisplayName: "RTL Local Fixture",
      isOwner: true,
      createdAt,
      updatedAt,
      version: 2,
      status: "deleted",
      publishedAt: createdAt,
      deletedAt: updatedAt,
      cleanup: { image: "succeeded", search: "succeeded" },
      searchSync: { status: "synced" }
    }
  });
  vi.mocked(replacePublishedImage).mockResolvedValue({
    etag: '"recipe-version-2"',
    recipe: publishedRecipe({ version: 2 })
  });
  vi.mocked(savePublishedRecipe).mockResolvedValue({
    etag: '"recipe-version-3"',
    recipe: publishedRecipe({
      title: "Sunday Tomato Tart, revised",
      version: 3
    })
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("recipe browse, detail, and drafts", () => {
  it("keeps browse filters in the URL and loads continuation pages", async () => {
    window.history.replaceState(
      null,
      "",
      "/recipes?query=soup&category=Dinner&sort=title-asc"
    );
    const nextRecipe = listRecipe({
      id: "55555555-5555-4555-8555-555555555555",
      title: "Breakfast Tomato Tart",
      firstLetter: "B",
      categories: ["Breakfast"]
    });
    vi.mocked(fetchRecipes)
      .mockResolvedValueOnce(
        response([listRecipe()], {
          hasMore: true,
          token: "next-recipe-page",
          totalCount: 2
        })
      )
      .mockResolvedValueOnce(response([nextRecipe], { totalCount: 2 }));

    render(<App />);

    expect(
      await screen.findByRole("heading", {
        level: 3,
        name: "Sunday Tomato Tart"
      })
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Search recipes")).toHaveValue("soup");
    expect(screen.getByLabelText("Sort recipes")).toHaveValue("title-asc");
    expect(fetchRecipes).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "Dinner",
        query: "soup",
        sort: "title-asc"
      }),
      expect.any(AbortSignal)
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Load more recipes" })
    );
    expect(
      await screen.findByRole("heading", {
        level: 3,
        name: "Breakfast Tomato Tart"
      })
    ).toBeInTheDocument();
    expect(fetchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        continuation: "next-recipe-page",
        query: "soup"
      }),
      expect.any(AbortSignal)
    );

    fireEvent.click(
      screen.getByRole("link", { name: "Breakfast, 1 recipe" })
    );
    expect(window.location.pathname).toBe("/recipes");
    expect(new URLSearchParams(window.location.search).get("category")).toBe(
      "Breakfast"
    );
    expect(new URLSearchParams(window.location.search).get("sort")).toBe(
      "title-asc"
    );
  });

  it("shows owner actions from server data and confirms published deletion", async () => {
    window.history.replaceState(null, "", `/recipes/${recipeId}`);
    render(<App />);

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Sunday Tomato Tart"
      })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit recipe" })).toHaveAttribute(
      "href",
      `/recipes/${recipeId}/edit`
    );
    expect(
      screen.getByRole("img", { name: "Sunday Tomato Tart recipe" })
    ).toHaveAttribute(
      "src",
      `/api/recipes/${recipeId}/image?v=${image.id}`
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete recipe" }));
    expect(
      await screen.findByRole("heading", {
        name: "Delete this recipe?"
      })
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Delete recipe" }).at(-1)!
    );

    await waitFor(() => {
      expect(deletePublishedRecipe).toHaveBeenCalledWith(
        recipeId,
        1,
        '"recipe-version-1"'
      );
    });
    expect(await screen.findByText("Recipe deleted")).toBeInTheDocument();
  });

  it("does not render published owner controls for a non-owner", async () => {
    window.history.replaceState(null, "", `/recipes/${recipeId}`);
    vi.mocked(fetchPublishedRecipe).mockResolvedValue({
      etag: '"recipe-version-1"',
      recipe: publishedRecipe({ isOwner: false })
    });
    render(<App />);

    await screen.findByRole("heading", {
      level: 1,
      name: "Sunday Tomato Tart"
    });
    expect(
      screen.queryByRole("link", { name: "Edit recipe" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete recipe" })
    ).not.toBeInTheDocument();
  });

  it("supports owner text edits and private image replacement", async () => {
    window.history.replaceState(null, "", `/recipes/${recipeId}/edit`);
    const file = new File(["replacement-image"], "replacement.png", {
      type: "image/png"
    });
    render(<App />);

    await screen.findByLabelText(/^Recipe title/);
    fireEvent.change(
      screen.getByLabelText("Replacement published recipe image"),
      { target: { files: [file] } }
    );
    await waitFor(() => {
      expect(replacePublishedImage).toHaveBeenCalledTimes(1);
    });
    fireEvent.change(screen.getByLabelText(/^Recipe title/), {
      target: { value: "Sunday Tomato Tart, revised" }
    });
    fireEvent.click(screen.getByRole("radio", { name: /Public/ }));
    fireEvent.click(
      screen.getAllByRole("button", { name: "Save changes" })[0]!
    );

    await waitFor(() => {
      expect(savePublishedRecipe).toHaveBeenCalledWith(
        recipeId,
        expect.objectContaining({
          title: "Sunday Tomato Tart, revised",
          visibility: "public"
        }),
        2,
        '"recipe-version-2"',
        expect.any(AbortSignal)
      );
    });
    expect(await screen.findByText("Recipe changes saved."))
      .toBeInTheDocument();
  });

  it("resumes and confirms disposal of private drafts", async () => {
    window.history.replaceState(null, "", "/drafts");
    render(<App />);

    expect(
      await screen.findByRole("link", { name: "Resume draft" })
    ).toHaveAttribute("href", `/drafts/${draftId}`);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(
      await screen.findByRole("heading", {
        name: "Discard this private draft?"
      })
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Discard draft" })
    );

    await waitFor(() => {
      expect(deleteDraft).toHaveBeenCalledWith(
        draftId,
        1,
        '"draft-version-1"'
      );
    });
    expect(await screen.findByText("Draft discarded")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Resume draft" })
    ).not.toBeInTheDocument();
  });

  it("uses the same non-leaking state for unavailable detail routes", async () => {
    window.history.replaceState(null, "", `/recipes/${recipeId}`);
    vi.mocked(fetchPublishedRecipe).mockRejectedValue(
      new RecipeApiError({
        code: "NOT_FOUND",
        message: "Internal identifier belongs to another tenant.",
        status: 404
      })
    );
    render(<App />);

    expect(
      await screen.findByText("Recipe unavailable")
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/belongs to another tenant/i)
    ).not.toBeInTheDocument();
  });

  it("gates draft routes for anonymous users before protected requests", async () => {
    window.history.replaceState(null, "", "/drafts");
    vi.mocked(fetchAuthenticatedSession).mockResolvedValue(null);
    render(<App />);

    expect(
      await screen.findByRole("heading", {
        name: "Sign in to manage recipes"
      })
    ).toBeInTheDocument();
    expect(fetchDrafts).not.toHaveBeenCalled();
    expect(
      screen.getByRole("link", { name: "Sign in" })
    ).toHaveAttribute(
      "href",
      "/.auth/login/aad?post_login_redirect_uri=%2Fdrafts"
    );
  });
});
