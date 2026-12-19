import { Buffer } from "node:buffer";
import { expect, test, type Route } from "@playwright/test";

const recipeId = "22222222-2222-4222-8222-222222222222";
const secondRecipeId = "55555555-5555-4555-8555-555555555555";
const draftId = "77777777-7777-4777-8777-777777777777";
const createdAt = "2026-11-20T12:00:00.000Z";
const updatedAt = "2026-11-20T12:05:00.000Z";
const deletedAt = "2026-11-20T12:10:00.000Z";
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

const image = {
  id: "33333333-3333-4333-8333-333333333333",
  contentType: "image/png",
  byteLength: tinyPng.byteLength,
  width: 96,
  height: 64,
  uploadedAt: createdAt
};

function listRecipe(id = recipeId, title = "Sunday Tomato Tart") {
  return {
    id,
    title,
    description: "A flaky tart built for a slow table.",
    categories: ["Dinner"],
    tags: ["vegetarian"],
    timing: {
      prepMinutes: 20,
      cookMinutes: 35,
      totalMinutes: 55
    },
    servings: 6,
    ownerDisplayName: "E2E Local Fixture",
    isOwner: true,
    visibility: "private",
    image,
    firstLetter: title.charAt(0).toUpperCase(),
    publishedAt: createdAt,
    updatedAt,
    version: 1,
    searchSync: {
      status: "synced"
    }
  };
}

function publishedRecipe(
  title = "Sunday Tomato Tart",
  version = 1
) {
  return {
    id: recipeId,
    ownerDisplayName: "E2E Local Fixture",
    isOwner: true,
    visibility: "private",
    createdAt,
    updatedAt,
    version,
    status: "published",
    title,
    description: "A flaky tart built for a slow table.",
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
    notes: "Rest for ten minutes before slicing.",
    source: "Family recipe box",
    image,
    publishedAt: createdAt,
    searchSync: {
      status: "synced"
    }
  };
}

function draftRecipe() {
  return {
    id: draftId,
    ownerDisplayName: "E2E Local Fixture",
    isOwner: true,
    createdAt,
    updatedAt,
    version: 1,
    status: "draft",
    title: "Unfinished Garden Soup",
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
        title: "Unfinished Garden Soup",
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
    searchSync: {
      status: "notRequired"
    },
    draftRetentionDays: 30,
    expiresAt: "2026-12-20T12:05:00.000Z"
  };
}

async function fulfillJson(
  route: Route,
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      ...headers
    },
    status
  });
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/auth/session", async (route) => {
    await fulfillJson(route, {
      user: {
        objectId: "11111111-1111-4111-8111-111111111111",
        displayName: "E2E Local Fixture"
      }
    });
  });
});

test("browse filters, continuation, and back-forward state use the route URL", async ({
  page
}) => {
  await page.route("**/api/recipes?**", async (route) => {
    const url = new URL(route.request().url());
    const continuation = url.searchParams.get("continuation");
    await fulfillJson(route, {
      items:
        continuation === null
          ? [listRecipe()]
          : [listRecipe(secondRecipeId, "Summer Tomato Tart")],
      facets: {
        categories: [
          { value: "Dinner", count: 2 },
          { value: "Lunch", count: 1 }
        ],
        tags: [{ value: "vegetarian", count: 2 }]
      },
      pagination: {
        pageSize: 12,
        itemCount: 1,
        totalCount: 2,
        hasMore: continuation === null,
        ...(continuation === null
          ? { nextContinuationToken: "next-tomato-page" }
          : {})
      }
    });
  });
  await page.route("**/api/recipes/*/image", async (route) => {
    await route.fulfill({ body: tinyPng, contentType: "image/png" });
  });

  await page.goto("/recipes?query=tomato&sort=title-asc");
  await expect(
    page.getByRole("heading", { level: 1, name: "Find something worth cooking." })
  ).toBeVisible();
  await expect(page.getByLabel("Search recipes")).toHaveValue("tomato");
  await expect(
    page.getByRole("heading", { level: 3, name: "Sunday Tomato Tart" })
  ).toBeVisible();

  await page.getByRole("button", { name: "Load more recipes" }).click();
  await expect(
    page.getByRole("heading", { level: 3, name: "Summer Tomato Tart" })
  ).toBeVisible();

  await page.getByRole("link", { name: "Dinner, 2 recipes" }).click();
  await expect(page).toHaveURL(
    /\/recipes\?query=tomato&category=Dinner&sort=title-asc$/u
  );
  await page.getByRole("link", { name: "S", exact: true }).click();
  await expect(page).toHaveURL(/letter=S/u);
  await page.goBack();
  await expect(page).not.toHaveURL(/letter=S/u);
  await page.goForward();
  await expect(page).toHaveURL(/letter=S/u);
});

test("detail renders the full private-image layout and confirms owner deletion", async ({
  page
}) => {
  await page.route(`**/api/recipes/${recipeId}`, async (route) => {
    if (route.request().method() === "DELETE") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      expect(body).toEqual({ version: 1 });
      expect(route.request().headers()["if-match"]).toBe(
        '"recipe-version-1"'
      );
      await fulfillJson(route, {
        recipe: {
          id: recipeId,
          ownerDisplayName: "E2E Local Fixture",
          isOwner: true,
          createdAt,
          updatedAt: deletedAt,
          version: 2,
          status: "deleted",
          publishedAt: createdAt,
          deletedAt,
          cleanup: {
            image: "succeeded",
            search: "succeeded"
          },
          searchSync: {
            status: "synced"
          }
        }
      });
      return;
    }
    await fulfillJson(
      route,
      { recipe: publishedRecipe() },
      200,
      { ETag: '"recipe-version-1"' }
    );
  });
  await page.route(`**/api/recipes/${recipeId}/image**`, async (route) => {
    await route.fulfill({ body: tinyPng, contentType: "image/png" });
  });

  await page.goto(`/recipes/${recipeId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Sunday Tomato Tart" })
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Everything you need" })
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Step by step" })).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Sunday Tomato Tart recipe" })
  ).toBeVisible();

  await page.getByRole("button", { name: "Delete recipe" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete this recipe?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("This action cannot be undone.");
  await dialog.getByRole("button", { name: "Delete recipe" }).click();
  await expect(page.getByText("Recipe deleted")).toBeVisible();
});

test("published owner editor saves text and replaces the private image", async ({
  page
}) => {
  let replacementComplete = false;
  await page.route(`**/api/recipes/${recipeId}`, async (route) => {
    if (route.request().method() === "PATCH") {
      expect(replacementComplete).toBe(true);
      expect(route.request().headers()["if-match"]).toBe(
        '"recipe-version-2"'
      );
      expect(route.request().postDataJSON()).toMatchObject({
        title: "Sunday Tomato Tart, revised",
        version: 2
      });
      await fulfillJson(
        route,
        { recipe: publishedRecipe("Sunday Tomato Tart, revised", 3) },
        200,
        { ETag: '"recipe-version-3"' }
      );
      return;
    }
    await fulfillJson(
      route,
      { recipe: publishedRecipe() },
      200,
      { ETag: '"recipe-version-1"' }
    );
  });
  await page.route(`**/api/recipes/${recipeId}/image**`, async (route) => {
    if (route.request().method() === "PUT") {
      expect(route.request().headers()["if-match"]).toBe(
        '"recipe-version-1"'
      );
      replacementComplete = true;
      await fulfillJson(
        route,
        {
          recipe: publishedRecipe("Sunday Tomato Tart", 2)
        },
        200,
        { ETag: '"recipe-version-2"' }
      );
      return;
    }
    await route.fulfill({ body: tinyPng, contentType: "image/png" });
  });

  await page.goto(`/recipes/${recipeId}/edit`);
  await expect(page.getByLabel("Recipe title")).toHaveValue(
    "Sunday Tomato Tart"
  );
  await page
    .getByLabel("Replacement published recipe image")
    .setInputFiles({
      name: "replacement.png",
      mimeType: "image/png",
      buffer: tinyPng
    });
  await expect(page.getByText(/local text edits are still here/i)).toBeVisible();
  await page
    .getByLabel("Recipe title")
    .fill("Sunday Tomato Tart, revised");
  await page
    .getByRole("button", { name: "Save changes", exact: true })
    .first()
    .click();
  await expect(page.getByText("Recipe changes saved.")).toBeVisible();
});

test("draft list resumes and gates discard in an accessible confirmation", async ({
  page
}) => {
  await page.route("**/api/drafts?**", async (route) => {
    await fulfillJson(route, {
      items: [
        {
          id: draftId,
          title: "Unfinished Garden Soup",
          ownerDisplayName: "E2E Local Fixture",
          isOwner: true,
          image,
          version: 1,
          updatedAt,
          expiresAt: "2026-12-20T12:05:00.000Z",
          draftRetentionDays: 30
        }
      ],
      pagination: {
        pageSize: 12,
        itemCount: 1,
        hasMore: false
      }
    });
  });
  await page.route(`**/api/drafts/${draftId}`, async (route) => {
    if (route.request().method() === "DELETE") {
      expect(route.request().headers()["if-match"]).toBe(
        '"draft-version-1"'
      );
      await fulfillJson(route, {
        recipe: {
          id: draftId,
          ownerDisplayName: "E2E Local Fixture",
          isOwner: true,
          createdAt,
          updatedAt: deletedAt,
          version: 2,
          status: "deleted",
          deletedAt,
          cleanup: {
            image: "succeeded",
            search: "notRequired"
          },
          searchSync: {
            status: "notRequired"
          }
        }
      });
      return;
    }
    await fulfillJson(
      route,
      { recipe: draftRecipe() },
      200,
      { ETag: '"draft-version-1"' }
    );
  });
  await page.route(`**/api/drafts/${draftId}/image`, async (route) => {
    await route.fulfill({ body: tinyPng, contentType: "image/png" });
  });

  await page.goto("/drafts");
  await expect(
    page.getByRole("heading", { level: 1, name: "My drafts, ready when you are." })
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Resume draft" })
  ).toHaveAttribute("href", `/drafts/${draftId}`);
  await expect(
    page.locator('time[datetime="2026-12-20T12:05:00.000Z"]')
  ).toBeVisible();

  await page.getByRole("button", { name: "Discard" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Discard this private draft?"
  });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Discard draft" }).click();
  await expect(page.getByText("Draft discarded")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Your draft shelf is clear." })
  ).toBeVisible();
});
