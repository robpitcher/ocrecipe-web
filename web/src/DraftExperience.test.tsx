import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DraftRecipeClient,
  PublishRecipeResponse,
  PublishedRecipeClient
} from "@ocrecipe/shared";
import { App } from "./App.js";
import {
  type DraftSnapshot,
  fetchAuthenticatedSession,
  fetchDraft,
  fetchFeaturedRecipes,
  publishDraft,
  RecipeApiError,
  replaceDraftImage,
  saveDraft,
  uploadDraft
} from "./api/client.js";

vi.mock("./api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api/client.js")>();
  return {
    ...actual,
    fetchAuthenticatedSession: vi.fn(),
    fetchDraft: vi.fn(),
    fetchFeaturedRecipes: vi.fn(),
    publishDraft: vi.fn(),
    replaceDraftImage: vi.fn(),
    saveDraft: vi.fn(),
    uploadDraft: vi.fn()
  };
});

const draftId = "77777777-7777-4777-8777-777777777777";
const imageId = "88888888-8888-4888-8888-888888888888";
const requestedAt = "2026-11-20T12:00:00.000Z";
const updatedAt = "2026-11-20T12:05:00.000Z";
const expiresAt = "2026-12-20T12:05:00.000Z";

const proposal = {
  title: "Tomato Soup Proposal",
  description: "A bright soup from the photographed card.",
  ingredients: ["2 carrots", "4 tomatoes"],
  instructions: ["Simmer until tender."],
  categories: ["Soup"],
  tags: ["family"],
  timing: { prepMinutes: 10, cookMinutes: 25, totalMinutes: 35 },
  servings: 4,
  notes: "Serve with toast.",
  source: "A family recipe card"
};

function draft(overrides: Partial<DraftRecipeClient> = {}): DraftRecipeClient {
  return {
    id: draftId,
    ownerDisplayName: "RTL Local Fixture",
    isOwner: true,
    createdAt: requestedAt,
    updatedAt,
    version: 1,
    status: "draft",
    title: "Edited Tomato Soup",
    description: "A carefully edited description.",
    ingredients: ["Two carrots", "Four tomatoes"],
    instructions: ["Simmer gently until silky."],
    categories: ["Dinner"],
    tags: ["weeknight"],
    timing: { prepMinutes: 12, cookMinutes: 28, totalMinutes: 40 },
    servings: 5,
    notes: "Finish with olive oil.",
    source: "Family archive",
    image: {
      id: imageId,
      contentType: "image/png",
      byteLength: 5_000,
      width: 640,
      height: 480,
      uploadedAt: requestedAt
    },
    ocr: {
      metadata: {
        provider: "azure-openai",
        status: "succeeded",
        requestedAt,
        completedAt: requestedAt
      },
      proposal,
      reviewWarnings: { fields: ["title", "ingredients"] },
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

function snapshot(
  recipe = draft(),
  etag = '"draft-version-1"'
): DraftSnapshot {
  return { etag, recipe };
}

function publishedResult(
  title: string,
  status: "pending" | "synced" = "synced"
): PublishRecipeResponse {
  const recipe: PublishedRecipeClient = {
    id: draftId,
    ownerDisplayName: "RTL Local Fixture",
    isOwner: true,
    createdAt: requestedAt,
    updatedAt: "2026-11-20T12:10:00.000Z",
    version: 2,
    status: "published",
    visibility: "private",
    title,
    description: "A carefully edited description.",
    ingredients: ["Two carrots", "Four tomatoes"],
    instructions: ["Simmer gently until silky."],
    categories: ["Dinner"],
    tags: ["weeknight"],
    timing: { prepMinutes: 12, cookMinutes: 28, totalMinutes: 40 },
    servings: 5,
    notes: "Finish with olive oil.",
    source: "Family archive",
    image: draft().image,
    publishedAt: "2026-11-20T12:10:00.000Z",
    searchSync: { status }
  };
  return { idempotentReplay: false, recipe };
}

function imageFile(name = "recipe.png") {
  return new File(["fixture-image"], name, { type: "image/png" });
}

beforeEach(() => {
  window.history.replaceState(null, "", "/drafts/new");
  vi.mocked(fetchAuthenticatedSession).mockResolvedValue({
    objectId: "11111111-1111-4111-8111-111111111111",
    displayName: "RTL Local Fixture"
  });
  vi.mocked(fetchFeaturedRecipes).mockResolvedValue({ items: [] });
  vi.mocked(fetchDraft).mockResolvedValue(snapshot());
  vi.mocked(uploadDraft).mockResolvedValue(snapshot());
  vi.mocked(saveDraft).mockResolvedValue(
    snapshot(draft({ version: 2 }), '"draft-version-2"')
  );
  vi.mocked(replaceDraftImage).mockResolvedValue(
    snapshot(draft({ version: 2 }), '"draft-version-2"')
  );
  vi.mocked(publishDraft).mockResolvedValue({
    etag: '"published-version-2"',
    response: publishedResult("Edited Tomato Soup")
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("recipe proposal upload and draft editor", () => {
  it("uploads one supported image and opens the returned editable draft", async () => {
    vi.mocked(uploadDraft).mockImplementation((_file, onProgress) => {
      onProgress?.({ loaded: 80, percent: 100, total: 80 });
      return Promise.resolve(snapshot());
    });
    render(<App />);

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Turn a recipe photo into a draft."
      })
    ).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText("Recipe image"), {
      target: { files: [imageFile()] }
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Upload and read recipe" })
    );

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Edited Tomato Soup"
      })
    ).toBeInTheDocument();
    expect(uploadDraft).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe(`/drafts/${draftId}`);
    expect(screen.getByLabelText(/^Recipe title/)).toHaveValue(
      "Edited Tomato Soup"
    );
    expect(screen.getByText("Recipe proposal", { exact: true }))
      .toBeInTheDocument();
  });

  it("keeps image replacement and proposal application separate from save", async () => {
    window.history.replaceState(null, "", `/drafts/${draftId}`);
    vi.mocked(replaceDraftImage).mockResolvedValue(
      snapshot(
        draft({
          version: 2,
          ocr: {
            ...draft().ocr,
            proposal: {
              ...proposal,
              title: "Fresh replacement proposal"
            }
          }
        }),
        '"draft-version-2"'
      )
    );
    render(<App />);

    const title = await screen.findByLabelText(/^Recipe title/);
    fireEvent.change(title, { target: { value: "My local title" } });
    fireEvent.change(screen.getByLabelText("replacement recipe image", {
      selector: "input",
      exact: false
    }), {
      target: { files: [imageFile("replacement.png")] }
    });

    await waitFor(() => {
      expect(replaceDraftImage).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByLabelText(/^Recipe title/)).toHaveValue(
      "My local title"
    );
    expect(saveDraft).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Apply recipe proposal" })
    );
    expect(screen.getByLabelText(/^Recipe title/)).toHaveValue(
      "Fresh replacement proposal"
    );
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("labels deterministic legacy fallback proposals honestly", async () => {
    window.history.replaceState(null, "", `/drafts/${draftId}`);
    vi.mocked(fetchDraft).mockResolvedValue(
      snapshot(
        draft({
          ocr: {
            metadata: {
              provider: "azure-ai-vision",
              status: "succeeded",
              requestedAt,
              completedAt: requestedAt
            },
            raw: {
              text: "Tomato Soup",
              lines: [{ text: "Tomato Soup" }]
            },
            proposal,
            reviewWarnings: { fields: ["ingredients"] },
            proposalProvenance: {
              provider: "azure-openai",
              status: "fallback",
              deployment: "recipe-parser",
              errorCode: "PARSER_THROTTLED"
            }
          }
        })
      )
    );

    render(<App />);

    expect(
      await screen.findByText(
        /This older proposal uses deterministic text parsing/
      )
    ).toBeInTheDocument();
  });

  it("retries a failed proposal with the retained uploaded image", async () => {
    const file = imageFile("retry-me.png");
    const failedDraft = draft({
      title: "",
      ingredients: [],
      instructions: [],
      ocr: {
        metadata: {
          provider: "azure-openai",
          status: "failed",
          requestedAt,
          completedAt: requestedAt,
          errorCode: "PARSER_TIMEOUT"
        }
      }
    });
    vi.mocked(uploadDraft).mockResolvedValue(snapshot(failedDraft));
    vi.mocked(replaceDraftImage).mockResolvedValue(
      snapshot(draft({ version: 2 }), '"draft-version-2"')
    );
    render(<App />);

    fireEvent.change(await screen.findByLabelText("Recipe image"), {
      target: { files: [file] }
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Upload and read recipe" })
    );
    expect(
      await screen.findByText("Recipe proposal needs another try")
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Retry proposal" })
    );
    await waitFor(() => {
      expect(replaceDraftImage).toHaveBeenCalledTimes(1);
    });
    expect(replaceDraftImage).toHaveBeenCalledWith(
      draftId,
      file,
      1,
      '"draft-version-1"',
      expect.any(Function),
      expect.any(AbortSignal)
    );
    expect(screen.getByText("Recipe proposal ready")).toBeInTheDocument();
  });

  it("saves edited fields with the ETag and current version", async () => {
    window.history.replaceState(null, "", `/drafts/${draftId}`);
    const saved = draft({
      title: "A better saved title",
      version: 2
    });
    vi.mocked(saveDraft).mockResolvedValue(
      snapshot(saved, '"draft-version-2"')
    );
    render(<App />);

    const title = await screen.findByLabelText(/^Recipe title/);
    fireEvent.change(title, {
      target: { value: "A better saved title" }
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Save draft" })[0]!);

    await waitFor(() => {
      expect(saveDraft).toHaveBeenCalledTimes(1);
    });
    expect(saveDraft).toHaveBeenCalledWith(
      draftId,
      expect.objectContaining({ title: "A better saved title" }),
      1,
      '"draft-version-1"',
      expect.any(AbortSignal)
    );
    expect(await screen.findByText("Draft saved as version 2."))
      .toBeInTheDocument();
    expect(screen.getByText("All changes saved")).toBeInTheDocument();
  });

  it("surfaces a 409 conflict without replacing local edits", async () => {
    window.history.replaceState(null, "", `/drafts/${draftId}`);
    vi.mocked(saveDraft).mockRejectedValue(
      new RecipeApiError({
        code: "CONFLICT",
        details: { currentVersion: 3, expectedVersion: 1 },
        message: "The resource changed since it was read.",
        status: 409
      })
    );
    render(<App />);

    fireEvent.change(await screen.findByLabelText(/^Recipe title/), {
      target: { value: "Keep this local edit" }
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Save draft" })[0]!);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This draft changed in another request"
    );
    expect(screen.getByLabelText(/^Recipe title/)).toHaveValue(
      "Keep this local edit"
    );
    expect(
      screen.getByRole("button", { name: "Reload latest draft" })
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Reload latest draft" })
    );
    await waitFor(() => {
      expect(screen.getByLabelText(/^Recipe title/)).toHaveValue(
        "Edited Tomato Soup"
      );
    });
    expect(fetchDraft).toHaveBeenCalledTimes(2);
  });

  it("reports a pending publish as pending, not as a completed success", async () => {
    window.history.replaceState(null, "", `/drafts/${draftId}`);
    vi.mocked(publishDraft).mockResolvedValue({
      etag: '"published-version-2"',
      response: publishedResult("Edited Tomato Soup", "pending")
    });
    render(<App />);

    await screen.findByLabelText(/^Recipe title/);
    fireEvent.click(screen.getByRole("radio", { name: /Public/ }));
    fireEvent.click(
      screen.getAllByRole("button", { name: "Publish recipe" })[0]!
    );

    expect(
      await screen.findByText(
        "Recipe saved; Search indexing is still pending"
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Publication completed, but this recipe is not searchable until indexing catches up."
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText("The published recipe is ready in the collection.")
    ).not.toBeInTheDocument();
    await waitFor(() => {
      expect(publishDraft).toHaveBeenCalledTimes(1);
    });
    expect(publishDraft).toHaveBeenCalledWith(
      draftId,
      expect.objectContaining({
        title: "Edited Tomato Soup",
        visibility: "public"
      }),
      1,
      '"draft-version-1"',
      expect.stringMatching(/^publish-[A-Za-z0-9._:-]+$/),
      expect.any(AbortSignal)
    );
    const confirm = vi.spyOn(window, "confirm");
    fireEvent.click(
      screen.getByRole("link", { name: /Open published recipe/ })
    );
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });
});
