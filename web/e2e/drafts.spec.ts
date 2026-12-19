import { Buffer } from "node:buffer";
import { expect, test, type Route } from "@playwright/test";

const draftId = "99999999-9999-4999-8999-999999999999";
const imageId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const requestedAt = "2026-11-20T12:00:00.000Z";
const updatedAt = "2026-11-20T12:05:00.000Z";
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

function draftFixture(options: {
  readonly proposalTitle?: string;
  readonly title?: string;
  readonly version?: number;
} = {}) {
  const version = options.version ?? 1;
  return {
    id: draftId,
    ownerDisplayName: "E2E Local Fixture",
    isOwner: true,
    createdAt: requestedAt,
    updatedAt,
    version,
    status: "draft",
    title: options.title ?? "Garden Soup",
    description: "A carefully edited weeknight soup.",
    ingredients: ["2 carrots", "4 tomatoes"],
    instructions: ["Simmer until tender."],
    categories: ["Soup"],
    tags: ["weeknight"],
    timing: {
      prepMinutes: 10,
      cookMinutes: 25,
      totalMinutes: 35
    },
    servings: 4,
    notes: "Finish with olive oil.",
    source: "Family recipe card",
    image: {
      id: imageId,
      contentType: "image/png",
      byteLength: tinyPng.byteLength,
      width: 96,
      height: 64,
      uploadedAt: requestedAt
    },
    ocr: {
      metadata: {
        provider: "azure-openai",
        status: "succeeded",
        requestedAt,
        completedAt: requestedAt,
        modelVersion: "fixture-v1"
      },
      proposal: {
        title: options.proposalTitle ?? "Garden Soup Proposal",
        description: "A recipe proposal read from the image.",
        ingredients: ["2 carrots", "4 tomatoes"],
        instructions: ["Simmer until tender."],
        categories: ["Soup"],
        tags: ["family"],
        timing: {
          prepMinutes: 10,
          cookMinutes: 25,
          totalMinutes: 35
        },
        servings: 4,
        notes: "Serve hot.",
        source: "Recipe card"
      },
      reviewWarnings: {
        fields: ["title", "ingredients"]
      },
      proposalProvenance: {
        provider: "azure-openai",
        status: "succeeded",
        deployment: "recipe-parser",
        modelVersion: "2026-09-22",
        inputTokens: 2_106
      }
    },
    searchSync: {
      status: "notRequired"
    },
    draftRetentionDays: 30,
    expiresAt: "2026-12-20T12:05:00.000Z"
  };
}

function publishedFixture(title: string) {
  const draft = draftFixture({ title, version: 4 });
  return {
    id: draft.id,
    ownerDisplayName: draft.ownerDisplayName,
    isOwner: draft.isOwner,
    visibility: "private",
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
    version: draft.version,
    status: "published",
    title: draft.title,
    description: draft.description,
    ingredients: draft.ingredients,
    instructions: draft.instructions,
    categories: draft.categories,
    tags: draft.tags,
    timing: draft.timing,
    servings: draft.servings,
    notes: draft.notes,
    source: draft.source,
    image: draft.image,
    publishedAt: updatedAt,
    searchSync: { status: "pending" }
  };
}

async function fulfillDraft(
  route: Route,
  recipe: ReturnType<typeof draftFixture>,
  etag: string,
  status = 200
): Promise<void> {
  await route.fulfill({
    body: JSON.stringify({ recipe }),
    headers: {
      "Content-Type": "application/json",
      ETag: etag
    },
    status
  });
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/auth/session", async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        user: {
          objectId: "11111111-1111-4111-8111-111111111111",
          displayName: "E2E Local Fixture"
        }
      }),
      contentType: "application/json"
    });
  });
});

test("uploads a private image and opens an editable recipe proposal", async ({
  page
}) => {
  let uploadCalls = 0;
  await page.route("**/api/drafts", async (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().headers()["content-type"]).toContain(
      "multipart/form-data"
    );
    uploadCalls += 1;
    await fulfillDraft(
      route,
      draftFixture(),
      '"draft-version-1"',
      201
    );
  });
  await page.route(`**/api/drafts/${draftId}/image?**`, async (route) => {
    await route.fulfill({
      body: tinyPng,
      contentType: "image/png"
    });
  });

  await page.goto("/drafts/new");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Turn a recipe photo into a draft."
    })
  ).toBeVisible();
  await expect(page.getByText(/JPEG, PNG, GIF, BMP/)).toBeVisible();

  await page
    .getByRole("button", { name: "Recipe image", exact: true })
    .setInputFiles({
      name: "garden-soup.png",
      mimeType: "image/png",
      buffer: tinyPng
    });
  await page
    .getByRole("button", { name: "Upload and read recipe" })
    .click();

  await expect(page).toHaveURL(`/drafts/${draftId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Garden Soup" })
  ).toBeVisible();
  await expect(page.getByLabel("Recipe title")).toHaveValue("Garden Soup");
  await expect(page.getByRole("img", {
    name: "Current recipe draft image"
  })).toBeVisible();
  expect(uploadCalls).toBe(1);
});

test("preserves edits through image replacement, then saves and reports pending publish", async ({
  page
}) => {
  let patchBody: Record<string, unknown> | undefined;
  let publishHeaders: Record<string, string> | undefined;

  await page.route(`**/api/drafts/${draftId}`, async (route) => {
    const method = route.request().method();
    if (method === "GET") {
      await fulfillDraft(
        route,
        draftFixture(),
        '"draft-version-1"'
      );
      return;
    }
    if (method === "PATCH") {
      expect(route.request().headers()["if-match"]).toBe(
        '"draft-version-2"'
      );
      patchBody = route.request().postDataJSON() as Record<string, unknown>;
      await fulfillDraft(
        route,
        draftFixture({
          proposalTitle: "Fresh replacement proposal",
          title: "Fresh replacement proposal",
          version: 3
        }),
        '"draft-version-3"'
      );
      return;
    }
    await route.abort("failed");
  });
  await page.route(`**/api/drafts/${draftId}/image**`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        body: tinyPng,
        contentType: "image/png"
      });
      return;
    }

    expect(route.request().method()).toBe("PUT");
    expect(route.request().headers()["if-match"]).toBe(
      '"draft-version-1"'
    );
    expect(route.request().postDataBuffer()?.toString()).toContain(
      'name="version"'
    );
    await fulfillDraft(
      route,
      draftFixture({
        proposalTitle: "Fresh replacement proposal",
        title: "Garden Soup",
        version: 2
      }),
      '"draft-version-2"'
    );
  });
  await page.route(`**/api/drafts/${draftId}/publish`, async (route) => {
    publishHeaders = route.request().headers();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    expect(body).toMatchObject({
      title: "Fresh replacement proposal",
      version: 3
    });
    await route.fulfill({
      body: JSON.stringify({
        idempotentReplay: false,
        recipe: publishedFixture("Fresh replacement proposal")
      }),
      headers: {
        "Content-Type": "application/json",
        ETag: '"published-version-4"'
      },
      status: 200
    });
  });

  await page.goto(`/drafts/${draftId}`);
  await expect(page.getByLabel("Recipe title")).toHaveValue("Garden Soup");
  await page.getByLabel("Recipe title").fill("My local title");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  const navigationWarning = page.waitForEvent("dialog").then(async (dialog) => {
    expect(dialog.message()).toContain("unsaved recipe changes");
    await dialog.dismiss();
  });
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await navigationWarning;
  await expect(page).toHaveURL(`/drafts/${draftId}`);

  await page.getByLabel("Replacement recipe image").setInputFiles({
    name: "replacement.png",
    mimeType: "image/png",
    buffer: tinyPng
  });
  await expect(page.getByLabel("Recipe title")).toHaveValue("My local title");
  await page
    .getByRole("button", { name: "Apply recipe proposal" })
    .click();
  await expect(page.getByLabel("Recipe title")).toHaveValue(
    "Fresh replacement proposal"
  );

  await page
    .getByRole("button", { name: "Save draft", exact: true })
    .first()
    .click();
  await expect(page.getByText("Draft saved as version 3.")).toBeVisible();
  expect(patchBody).toMatchObject({
    title: "Fresh replacement proposal",
    version: 2
  });

  await page
    .getByRole("button", { name: "Publish recipe", exact: true })
    .first()
    .click();
  await expect(
    page.getByText("Recipe saved; Search indexing is still pending")
  ).toBeVisible();
  await expect(
    page.getByText(
      "Publication completed, but this recipe is not searchable until indexing catches up."
    )
  ).toBeVisible();
  expect(publishHeaders?.["idempotency-key"]).toMatch(
    /^publish-[A-Za-z0-9._:-]+$/u
  );
  expect(publishHeaders?.["if-match"]).toBe('"draft-version-3"');
});
