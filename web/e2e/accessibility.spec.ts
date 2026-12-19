import { Buffer } from "node:buffer";
import {
  expect,
  test,
  type Locator,
  type Page,
  type Route
} from "@playwright/test";

const recipeId = "22222222-2222-4222-8222-222222222222";
const draftId = "77777777-7777-4777-8777-777777777777";
const imageId = "88888888-8888-4888-8888-888888888888";
const createdAt = "2026-11-20T12:00:00.000Z";
const updatedAt = "2026-11-20T12:05:00.000Z";
const expiresAt = "2026-12-20T12:05:00.000Z";
const apiRoute = /^http:\/\/127\.0\.0\.1:5173\/api\//u;
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

const image = {
  id: imageId,
  contentType: "image/png",
  byteLength: tinyPng.byteLength,
  width: 96,
  height: 64,
  uploadedAt: createdAt
};

const title =
  "Sunday Tomato Tart with herbs, flaky pastry, and family-table notes";

function listRecipe() {
  return {
    id: recipeId,
    title,
    description:
      "A deliberately long description that proves cards wrap cleanly without horizontal scrolling at narrow widths.",
    categories: ["Dinner", "Weekend cooking"],
    tags: ["vegetarian", "family-favorite"],
    timing: {
      prepMinutes: 20,
      cookMinutes: 35,
      totalMinutes: 55
    },
    servings: 6,
    ownerDisplayName: "Local Accessibility Fixture",
    isOwner: true,
    visibility: "private",
    image,
    firstLetter: "S",
    publishedAt: createdAt,
    updatedAt,
    version: 1,
    searchSync: { status: "synced" }
  };
}

function publishedRecipe() {
  return {
    id: recipeId,
    ownerDisplayName: "Local Accessibility Fixture",
    isOwner: true,
    visibility: "private",
    createdAt,
    updatedAt,
    version: 1,
    status: "published",
    title,
    description:
      "A deliberately long description that proves the detail view remains readable at narrow widths.",
    ingredients: [
      "1 sheet of all-butter pastry",
      "4 ripe tomatoes, sliced and patted dry"
    ],
    instructions: [
      "Layer the tomatoes over the pastry and season generously.",
      "Bake until the base is crisp and the edges are deeply golden."
    ],
    categories: ["Dinner", "Weekend cooking"],
    tags: ["vegetarian", "family-favorite"],
    timing: {
      prepMinutes: 20,
      cookMinutes: 35,
      totalMinutes: 55
    },
    servings: 6,
    notes: "Let the tart stand before slicing so every piece stays together.",
    source: "Family recipe box",
    image,
    publishedAt: createdAt,
    searchSync: { status: "pending" }
  };
}

function colorChannels(value: string): [number, number, number] {
  const channels = value.match(/[\d.]+/gu)?.slice(0, 3).map(Number);
  if (channels === undefined || channels.length !== 3) {
    throw new Error(`Expected an RGB color, received: ${value}`);
  }
  return channels as [number, number, number];
}

function contrastRatio(foreground: string, background: string): number {
  const luminance = (color: string) => {
    const [red, green, blue] = colorChannels(color).map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return red! * 0.2126 + green! * 0.7152 + blue! * 0.0722;
  };
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function draftRecipe(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    id: draftId,
    ownerDisplayName: "Local Accessibility Fixture",
    isOwner: true,
    createdAt,
    updatedAt,
    version: 1,
    status: "draft",
    title: "Unfinished garden soup for a busy weeknight",
    description: "A draft with enough copy to exercise responsive wrapping.",
    ingredients: ["2 carrots", "4 tomatoes"],
    instructions: ["Simmer until tender."],
    categories: ["Soup"],
    tags: ["weeknight"],
    timing: { prepMinutes: 10, cookMinutes: 25, totalMinutes: 35 },
    servings: 4,
    notes: "Finish with olive oil.",
    source: "Family recipe card",
    image,
    ocr: {
      metadata: {
        provider: "azure-openai",
        status: "succeeded",
        requestedAt: createdAt,
        completedAt: createdAt,
        modelVersion: "fixture-v1"
      },
      proposal: {
        title: "Garden soup proposal",
        description: "A proposal that must remain distinct from current edits.",
        ingredients: ["2 carrots", "4 tomatoes"],
        instructions: ["Simmer until tender."],
        categories: ["Soup"],
        tags: ["family"],
        timing: { prepMinutes: 10, cookMinutes: 25, totalMinutes: 35 },
        servings: 4,
        notes: "Serve hot.",
        source: "Recipe card"
      },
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

async function installFixtures(
  page: Page,
  options: {
    readonly onRecipeList?: (route: Route) => Promise<void>;
    readonly sessionGate?: Promise<void>;
    readonly signedOut?: boolean;
  } = {}
): Promise<void> {
  await page.route(apiRoute, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/session") {
      await options.sessionGate;
      await fulfillJson(route, {
        user: options.signedOut ? null : {
          objectId: "11111111-1111-4111-8111-111111111111",
          displayName: "Local Accessibility Fixture"
        }
      });
      return;
    }
    if (url.pathname === "/api/recipes/featured") {
      await fulfillJson(route, { items: [listRecipe()] });
      return;
    }
    if (url.pathname === "/api/recipes") {
      if (options.onRecipeList !== undefined) {
        await options.onRecipeList(route);
        return;
      }
      await fulfillJson(route, {
        items: [listRecipe()],
        facets: {
          categories: [{ value: "Dinner", count: 1 }],
          tags: [{ value: "vegetarian", count: 1 }]
        },
        pagination: {
          pageSize: 12,
          itemCount: 1,
          totalCount: 1,
          hasMore: false
        }
      });
      return;
    }
    if (url.pathname === `/api/recipes/${recipeId}/image`) {
      await route.fulfill({ body: tinyPng, contentType: "image/png" });
      return;
    }
    if (url.pathname === `/api/recipes/${recipeId}`) {
      await fulfillJson(
        route,
        { recipe: publishedRecipe() },
        200,
        { ETag: '"recipe-version-1"' }
      );
      return;
    }
    if (url.pathname === "/api/drafts") {
      await fulfillJson(route, {
        items: [
          {
            id: draftId,
            title: draftRecipe().title,
            ownerDisplayName: "Local Accessibility Fixture",
            isOwner: true,
            image,
            version: 1,
            updatedAt,
            expiresAt,
            draftRetentionDays: 30
          }
        ],
        pagination: {
          pageSize: 12,
          itemCount: 1,
          hasMore: false
        }
      });
      return;
    }
    if (url.pathname === `/api/drafts/${draftId}/image`) {
      await route.fulfill({ body: tinyPng, contentType: "image/png" });
      return;
    }
    if (url.pathname === `/api/drafts/${draftId}`) {
      await fulfillJson(
        route,
        { recipe: draftRecipe() },
        200,
        { ETag: '"draft-version-1"' }
      );
      return;
    }

    await fulfillJson(
      route,
      {
        error: {
          code: "NOT_FOUND",
          message: "Fixture route not found."
        },
        requestId: "99999999-9999-4999-8999-999999999999"
      },
      404
    );
  });
}

async function expectVisibleFocus(locator: Locator): Promise<void> {
  await expect(locator).toBeFocused();
  const indicator = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outlineStyle: style.outlineStyle,
      outlineWidth: Number.parseFloat(style.outlineWidth)
    };
  });
  expect(indicator.outlineStyle).not.toBe("none");
  expect(indicator.outlineWidth).toBeGreaterThanOrEqual(3);
}

const smokeRoutes = [
  {
    path: "/",
    ready: (page: Page) =>
      page.getByRole("heading", { level: 3, name: title })
  },
  {
    path: "/drafts/new",
    ready: (page: Page) =>
      page.getByRole("heading", {
        level: 1,
        name: "Turn a recipe photo into a draft."
      })
  },
  {
    path: `/drafts/${draftId}`,
    ready: (page: Page) => page.getByLabel(/^Recipe title/)
  },
  {
    path: "/recipes?query=tomato",
    ready: (page: Page) =>
      page.getByRole("heading", { level: 3, name: title })
  },
  {
    path: `/recipes/${recipeId}`,
    ready: (page: Page) =>
      page.getByRole("heading", { level: 1, name: title })
  },
  {
    path: `/recipes/${recipeId}/edit`,
    ready: (page: Page) => page.getByLabel(/^Recipe title/)
  },
  {
    path: "/drafts",
    ready: (page: Page) =>
      page.getByRole("link", { name: "Resume draft" })
  }
] as const;

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [320, 375, 768, 1440]) {
    test(`primary routes stay structured in ${colorScheme} at ${width}px`, async ({
      page
    }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      await installFixtures(page);

      for (const entry of smokeRoutes) {
        await page.goto(entry.path);
        await expect(entry.ready(page)).toBeVisible();

        await expect(page.locator("main#main-content")).toHaveCount(1);
        await expect(page.locator("main h1")).toHaveCount(1);
        expect(await page.title()).toMatch(/OCRecipe/u);
        if (entry.path === `/recipes/${recipeId}`) {
          await expect(page.getByText("Indexing pending")).toBeVisible();
        }

        const structure = await page.evaluate(() => {
          const ids = [...document.querySelectorAll<HTMLElement>("[id]")]
            .map((element) => element.id)
            .filter(Boolean);
          const duplicateIds = ids.filter(
            (id, index) => ids.indexOf(id) !== index
          );
          const headings = [
            ...document.querySelectorAll<HTMLElement>(
              "h1, h2, h3, h4, h5, h6"
            )
          ]
            .filter(
              (element) =>
                !element.closest("dialog:not([open])") &&
                element.getClientRects().length > 0
            )
            .map((element) => Number(element.tagName.slice(1)));
          const skippedHeadings = headings.slice(1).filter(
            (level, index) => level > headings[index]! + 1
          );
          const unnamedImages = [
            ...document.querySelectorAll<HTMLImageElement>("img")
          ]
            .filter(
              (image) =>
                !image.alt.trim() &&
                !image.closest("[aria-hidden='true']")
            )
            .map((image) => image.outerHTML);

          return {
            duplicateIds: [...new Set(duplicateIds)],
            hasOverflow:
              document.documentElement.scrollWidth >
              document.documentElement.clientWidth + 1,
            skippedHeadings,
            unnamedImages
          };
        });

        expect(structure.duplicateIds).toEqual([]);
        expect(structure.skippedHeadings).toEqual([]);
        expect(structure.unnamedImages).toEqual([]);
        expect(structure.hasOverflow).toBe(false);
      }
    });
  }
}

test("keyboard navigation exposes focus, moves it to the route, and honors reduced motion", async ({
  page
}) => {
  await installFixtures(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");

  const skipLink = page.getByRole("link", { name: "Skip to main content" });
  await page.keyboard.press("Tab");
  await expectVisibleFocus(skipLink);

  await page.keyboard.press("Tab");
  await expectVisibleFocus(
    page.getByRole("link", { name: "OCRecipe home" })
  );
  await page.keyboard.press("Tab");
  await expectVisibleFocus(page.getByRole("link", { name: "Home", exact: true }));

  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await skipLink.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await page.keyboard.press("Tab");
  await expectVisibleFocus(page.getByLabel("Search saved recipes"));

  const motion = await page.locator(".home-hero").evaluate((element) => ({
    animationDuration:
      Number.parseFloat(getComputedStyle(element).animationDuration) || 0,
    scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior
  }));
  expect(motion.animationDuration).toBeLessThanOrEqual(0.01);
  expect(motion.scrollBehavior).toBe("auto");

  const allRecipes = page.getByRole("link", {
    name: "All recipes",
    exact: true
  });
  await allRecipes.focus();
  await allRecipes.press("Enter");
  await expect(page).toHaveURL(/\/recipes$/u);
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page).toHaveTitle("All recipes | OCRecipe");

  await page.goto("/drafts/new");
  const nativeInput = page.locator("#recipe-image-upload");
  await expect(nativeInput).toHaveAttribute("tabindex", "-1");
  const chooseButton = page.getByRole("button", {
    name: "Choose recipe image"
  });
  await chooseButton.focus();
  await expectVisibleFocus(chooseButton);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`photo demo focus indicator contrasts with its card in ${colorScheme} mode`, async ({
    page
  }) => {
    await page.emulateMedia({ colorScheme });
    await installFixtures(page);
    await page.goto("/");

    const play = page.getByRole("button", { name: "Play demo" });
    await play.focus();
    await expectVisibleFocus(play);
    const colors = await play.evaluate((button) => {
      const card = button.closest(".recipe-photo-demo");
      if (card === null) {
        throw new Error("Expected the photo demo card.");
      }
      return {
        outline: getComputedStyle(button).outlineColor,
        background: getComputedStyle(card).backgroundColor
      };
    });
    expect(contrastRatio(colors.outline, colors.background)).toBeGreaterThanOrEqual(3);
  });
}

test("photo demo tells the recipe preservation story and can restart", async ({
  page
}) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await installFixtures(page);
  await page.goto("/");

  const scene = page.locator(".recipe-photo-demo__scene");
  const photo = scene.locator(".recipe-photo-demo__photo");
  const upload = scene.locator(".recipe-photo-demo__upload");
  const uploadPointer = scene.locator(".recipe-photo-demo__upload-pointer");
  const analysis = scene.locator(".recipe-photo-demo__analysis");
  const draft = scene.locator(".recipe-photo-demo__draft");
  const final = scene.locator(".recipe-photo-demo__final");
  const eggField = draft.locator(".recipe-photo-demo__egg-field");
  const quantity = draft.locator(".recipe-photo-demo__quantity");
  const play = page.getByRole("button", { name: "Play demo" });
  await expect(scene.locator(".recipe-photo-demo__headline")).toHaveCount(0);
  await expect(draft).toHaveCSS("opacity", "0");
  await play.press("Enter");
  await expect(scene).toHaveAttribute("data-phase", "uploading");
  await expect(upload).toHaveCSS("opacity", "1");
  await expect(uploadPointer).toHaveCSS("opacity", "1");
  const start = await photo.boundingBox();
  expect(start).not.toBeNull();
  if (start !== null) {
    await expect.poll(async () => (await photo.boundingBox())?.x ?? start.x)
      .toBeGreaterThan(start.x + 5);
  }
  await expect(scene).toHaveAttribute("data-phase", "scanning", { timeout: 4_000 });
  await expect(upload).toHaveCSS("opacity", "0");
  await expect.poll(async () => Number(await photo.locator(".recipe-photo-demo__picture")
    .evaluate((element) => getComputedStyle(element, "::after").opacity))).toBeGreaterThan(0.5);
  await expect(scene).toHaveAttribute("data-phase", "analyzing", { timeout: 4_000 });
  await expect(analysis).toHaveCSS("opacity", "1");
  await expect(photo).toHaveCSS("opacity", "0");
  await expect(scene).toHaveAttribute("data-phase", "transform", { timeout: 4_000 });
  await expect(draft).toHaveCSS("opacity", "1");
  await expect(analysis).toHaveCSS("opacity", "0");
  await expect(scene).toHaveAttribute("data-phase", "review", { timeout: 4_000 });
  await expect(eggField).toHaveText("4 eggs");
  await expect(draft.locator(".recipe-photo-demo__edit-pointer")).toHaveCSS("opacity", "1");
  await expect.poll(() => quantity.evaluate((element) => getComputedStyle(element).backgroundColor))
    .not.toBe("rgba(0, 0, 0, 0)");
  await expect(scene).toHaveAttribute("data-phase", "corrected", { timeout: 4_000 });
  await expect(eggField).toHaveText("3 eggs");
  await expect.poll(() => quantity.evaluate((element) => getComputedStyle(element, "::after").content))
    .toBe('""');
  await expect(draft.locator(".recipe-photo-demo__draft-label")).toHaveText("Editable draft");
  await expect(scene).toHaveAttribute("data-phase", "saving", { timeout: 4_000 });
  await expect(draft.locator(".recipe-photo-demo__save-pointer")).toHaveCSS("opacity", "1");
  await expect(eggField).toHaveText("3 eggs");
  await expect(page.getByRole("button", { name: "Play again" })).toBeVisible({ timeout: 4_000 });
  await expect(photo).toHaveCSS("opacity", "0");
  await expect(draft).toHaveCSS("opacity", "0");
  await expect(final).toHaveCSS("opacity", "1");
  await expect(final).toContainText("3 eggs");
  await expect(page.getByRole("link", { name: "Preserve your first recipe" }))
    .toHaveAttribute("href", "/drafts/new");
  const replay = page.getByRole("button", { name: "Play again" });
  await expect(replay).toBeFocused();
  await replay.click();
  await expect(scene).toHaveAttribute("data-phase", "uploading");
  await expect(eggField).toHaveText("4 eggs");
});

test("photo demo shows the completed story immediately with reduced motion", async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installFixtures(page);
  await page.goto("/");

  const scene = page.locator(".recipe-photo-demo__scene");
  await page.getByRole("button", { name: "Play demo" }).click();
  await expect(scene).toHaveAttribute("data-phase", "complete");
  await expect(page.getByRole("button", { name: "Play again" })).toBeVisible();
  await expect(scene.locator(".recipe-photo-demo__final")).toHaveCSS("opacity", "1");
  await expect(scene.locator(".recipe-photo-demo__draft")).toHaveCSS("opacity", "0");
  await expect(scene.locator(".recipe-photo-demo__photo")).toHaveCSS("transition-duration", "0s");
  await expect(scene.locator(".recipe-photo-demo__egg-field")).toHaveText("3 eggs");
  await expect(page.locator(".recipe-photo-demo").getByRole("status")).toHaveText(
    "The reviewed lemon loaf draft is saved privately."
  );
});

test("search query and focus survive session resolution", async ({ page }) => {
  let resolveSession!: () => void;
  const sessionGate = new Promise<void>((resolve) => {
    resolveSession = resolve;
  });
  await installFixtures(page, { sessionGate });
  await page.goto("/");

  const search = page.getByRole("searchbox", { name: "Search saved recipes" });
  await search.fill("lemon loaf");
  await search.focus();
  resolveSession();

  await expect(page.locator(".home-hero")).toHaveClass(/home-hero--member/u);
  await expect(search).toHaveValue("lemon loaf");
  await expect(search).toBeFocused();
});

test("signed-out visitors can follow the completed demo to sign in", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installFixtures(page, { signedOut: true });
  await page.goto("/");
  await expect(page.locator(".home-hero--guest")).toBeVisible();
  await page.getByRole("button", { name: "Play demo" }).click();

  await expect(page.getByRole("link", { name: "Preserve your first recipe" }))
    .toHaveAttribute("href", "/.auth/login/aad?post_login_redirect_uri=%2Fdrafts%2Fnew");
  const cardsFit = await page.locator(".recipe-photo-demo__scene").evaluate((scene) => {
    const bounds = scene.getBoundingClientRect();
    return Array.from(scene.querySelectorAll(".recipe-photo-demo__stage > *")).every((card) => {
      const rect = card.getBoundingClientRect();
      return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 &&
        rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1;
    });
  });
  expect(cardsFit).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
});

for (const width of [320, 375]) {
  test(`recipe photo remains legible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({
      colorScheme: width === 320 ? "light" : "dark",
      reducedMotion: "reduce"
    });
    await installFixtures(page);
    await page.goto("/");
    await page.evaluate(async () => {
      await document.fonts.ready;
    });

    const photo = page.locator(".recipe-photo-demo__handwritten");
    await expect(photo).toBeVisible();
    const rendering = await photo.evaluate((paper) => ({
      fontLoaded: document.fonts.check('16px "Patrick Hand"'),
      overflowingRows: Array.from(
        paper.querySelectorAll<HTMLElement>("strong, span")
      )
        .filter(
          (row) =>
            row.scrollHeight > row.clientHeight + 1 ||
            row.scrollWidth > row.clientWidth + 1
        )
        .map((row) => row.textContent)
    }));

    expect(rendering.fontLoaded).toBe(true);
    expect(rendering.overflowingRows).toEqual([]);
  });
}

for (const width of [320, 390]) {
  test(`account disclosure remains accessible and contained at ${width}px`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await installFixtures(page);
    await page.goto("/");

    const summary = page.getByLabel(
      "Session status: signed in as Local Accessibility Fixture"
    );
    await summary.focus();
    await expectVisibleFocus(summary);
    await summary.press("Enter");
    await expect(summary.locator("..")).toHaveAttribute("open", "");

    const signOut = page.getByRole("link", { name: "Sign out" });
    await expect(signOut).toBeVisible();
    await page.keyboard.press("Tab");
    await expectVisibleFocus(signOut);

    const layout = await page.evaluate(() => {
      const panel = document.querySelector<HTMLElement>(
        ".account-menu__panel"
      );
      const action = document.querySelector<HTMLElement>(
        ".account-menu__action"
      );
      const summary = document.querySelector<HTMLElement>(
        ".account-menu__summary"
      );
      if (panel === null || action === null || summary === null) {
        throw new Error("Account disclosure controls are missing.");
      }

      const panelBounds = panel.getBoundingClientRect();
      const actionBounds = action.getBoundingClientRect();
      return {
        actionHeight: actionBounds.height,
        hasChevron:
          getComputedStyle(summary, "::after").content !== "none",
        hasOverflow:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth + 1,
        panelInsideViewport:
          panelBounds.left >= 0 &&
          panelBounds.right <= document.documentElement.clientWidth
      };
    });

    expect(layout.hasOverflow).toBe(false);
    expect(layout.panelInsideViewport).toBe(true);
    expect(layout.actionHeight).toBeGreaterThanOrEqual(44);
    expect(layout.hasChevron).toBe(true);
  });
}

test("header focus and hovered sign-in text contrast with the teal header", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await installFixtures(page, { signedOut: true });
  await page.goto("/");

  const header = await page.locator(".site-header").evaluate(
    (element) => getComputedStyle(element).backgroundColor
  );
  const brand = page.getByRole("link", { name: "OCRecipe home" });
  await brand.focus();
  await expectVisibleFocus(brand);
  const ring = await brand.evaluate((element) => getComputedStyle(element).outlineColor);
  expect.soft(contrastRatio(ring, header), "brand focus").toBeGreaterThanOrEqual(3);

  const signIn = page.getByRole("link", { name: "Sign in to add and manage recipes" });
  await signIn.hover();
  const label = await signIn.locator(".session__name").evaluate(
    (element) => getComputedStyle(element).color
  );
  expect(contrastRatio(label, header), "sign-in hover").toBeGreaterThanOrEqual(4.5);
});

test("dark mode keeps hovered actions and selected text readable", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await installFixtures(page);
  await page.goto("/");
  await expect(page.locator(".home-hero--member")).toBeVisible();

  for (const name of ["Search", "Play demo"]) {
    const button = page.getByRole("button", { name, exact: true });
    await button.hover();
    const colors = await button.evaluate((element) => {
      const style = getComputedStyle(element);
      return { foreground: style.color, background: style.backgroundColor };
    });
    expect.soft(contrastRatio(colors.foreground, colors.background), `${name} hover`)
      .toBeGreaterThanOrEqual(4.5);
  }

  const selection = await page.locator("#home-heading").evaluate((element) => {
    const style = getComputedStyle(element, "::selection");
    return { foreground: style.color, background: style.backgroundColor };
  });
  expect(contrastRatio(selection.foreground, selection.background), "selected text")
    .toBeGreaterThanOrEqual(4.5);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`core copy retains AA contrast in ${colorScheme}`, async ({
    page
  }) => {
    await page.emulateMedia({ colorScheme });
    await installFixtures(page);
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 3, name: title })
    ).toBeVisible();
    await page.locator(".github-link").hover();

    const ratios = await page.evaluate(() => {
      type Rgba = [number, number, number, number];

    const color = (value: string): Rgba => {
      const channels = value.match(
        /[\d.]+/gu
      )?.map((channel) => Number(channel)) ?? [0, 0, 0, 1];
      return [
        channels[0] ?? 0,
        channels[1] ?? 0,
        channels[2] ?? 0,
        channels[3] ?? 1
      ];
    };
    const composite = (foreground: Rgba, background: Rgba): Rgba => {
      const alpha =
        foreground[3] + background[3] * (1 - foreground[3]);
      return [
        (foreground[0] * foreground[3] +
          background[0] * background[3] * (1 - foreground[3])) /
          alpha,
        (foreground[1] * foreground[3] +
          background[1] * background[3] * (1 - foreground[3])) /
          alpha,
        (foreground[2] * foreground[3] +
          background[2] * background[3] * (1 - foreground[3])) /
          alpha,
        alpha
      ];
    };
    const backgroundFor = (element: Element): Rgba => {
      const ancestors: Element[] = [];
      for (
        let current: Element | null = element;
        current !== null;
        current = current.parentElement
      ) {
        ancestors.unshift(current);
      }
      return ancestors.reduce(
        (background, current) =>
          composite(
            color(getComputedStyle(current).backgroundColor),
            background
          ),
        [255, 255, 255, 1] as Rgba
      );
    };
    const luminance = (value: Rgba): number => {
      const channels = value.slice(0, 3).map((channel) => {
        const normalized = channel / 255;
        return normalized <= 0.04045
          ? normalized / 12.92
          : ((normalized + 0.055) / 1.055) ** 2.4;
      });
      return (
        channels[0]! * 0.2126 +
        channels[1]! * 0.7152 +
        channels[2]! * 0.0722
      );
    };
    const ratio = (first: Rgba, second: Rgba): number => {
      const brighter = Math.max(luminance(first), luminance(second));
      const darker = Math.min(luminance(first), luminance(second));
      return (brighter + 0.05) / (darker + 0.05);
    };
    const cases = [
      {
        label: "hero supporting copy",
        selector: ".home-hero__intro",
        threshold: 4.5
      },
      {
        label: "primary button",
        selector: ".button--primary",
        threshold: 4.5
      },
      {
        label: "session label",
        selector: ".session__label",
        threshold: 4.5
      },
      {
        label: "account chevron",
        selector: ".account-menu__summary",
        pseudo: "::after",
        threshold: 3
      },
      {
        label: "hovered GitHub icon",
        selector: ".github-link",
        threshold: 3
      },
      {
        label: "account initials",
        selector: ".session__avatar",
        threshold: 4.5
      },
      {
        label: "recipe owner initials",
        selector: ".recipe-card__avatar",
        threshold: 4.5
      },
      {
        label: "recipe owner label",
        selector: ".recipe-card__owner span",
        threshold: 4.5
      },
      {
        label: "search placeholder",
        selector: "#recipe-search",
        pseudo: "::placeholder",
        threshold: 4.5
      }
    ] as const;

    return cases.map((entry) => {
      const element = document.querySelector(entry.selector);
      if (element === null) {
        throw new Error(`Missing contrast target: ${entry.label}`);
      }
      const style = getComputedStyle(element);
      const foreground =
        "pseudo" in entry
          ? color(getComputedStyle(element, entry.pseudo).color)
          : color(style.color);
      return {
        label: entry.label,
        ratio: ratio(foreground, backgroundFor(element)),
        threshold: entry.threshold
      };
    });
    });

    for (const result of ratios) {
      expect(
        result.ratio,
        `${result.label} contrast should be at least ${result.threshold}:1`
      ).toBeGreaterThanOrEqual(result.threshold);
    }

    await page.goto(`/recipes/${recipeId}`);
    const deleteButton = page.getByRole("button", { name: "Delete recipe" });
    await expect(deleteButton).toBeVisible();
    const destructive = await deleteButton.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        background: style.backgroundColor,
        foreground: style.color
      };
    });
    expect(
      contrastRatio(destructive.foreground, destructive.background),
      "destructive action contrast should be at least 4.5:1"
    ).toBeGreaterThanOrEqual(4.5);
  });
}

test("system appearance updates page surfaces and browser metadata without reload", async ({
  page
}) => {
  await installFixtures(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 3, name: title })
  ).toBeVisible();

  const light = await page.evaluate(() => ({
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
    pageSurface: getComputedStyle(document.body).backgroundColor,
    themeColor:
      document.querySelector<HTMLMetaElement>(
        'meta[name="theme-color"][media*="light"]'
      )?.content ?? null
  }));
  expect(light.colorScheme).toBe("light");
  expect(light.pageSurface).toBe("rgb(240, 245, 237)");
  expect(light.themeColor).toBe("#f0f5ed");

  await page.emulateMedia({ colorScheme: "dark" });

  const dark = await page.evaluate(() => ({
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
    pageSurface: getComputedStyle(document.body).backgroundColor,
    themeColor:
      document.querySelector<HTMLMetaElement>(
        'meta[name="theme-color"][media*="dark"]'
      )?.content ?? null
  }));
  expect(dark.colorScheme).toBe("dark");
  expect(dark.pageSurface).toBe("rgb(17, 31, 32)");
  expect(dark.themeColor).toBe("#111f20");
  expect(dark.pageSurface).not.toBe(light.pageSurface);
  await expect(page.getByRole("heading", { level: 3, name: title })).toBeVisible();
});

test("home mobile appearance remains visually stable", async ({ page }) => {
  test.skip(
    process.platform !== "darwin" &&
      process.env.OCRECIPE_APPROVE_VISUAL_BASELINES !== "1",
    "Visual baselines are approved on macOS."
  );
  await installFixtures(page);
  await page.setViewportSize({ width: 375, height: 900 });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 3, name: title })).toBeVisible();
    await expect(page).toHaveScreenshot(`home-mobile-${colorScheme}.png`, {
      animations: "disabled",
      caret: "hide",
      maxDiffPixelRatio: 0.001
    });
  }
});

test("representative route appearances remain visually stable", async ({
  page
}) => {
  test.setTimeout(90_000);
  test.skip(
    process.platform !== "darwin" &&
      process.env.OCRECIPE_APPROVE_VISUAL_BASELINES !== "1",
    "Visual baselines are approved on macOS; other hosts keep structural and accessibility checks, or opt in with OCRECIPE_APPROVE_VISUAL_BASELINES=1 after reviewing a --update-snapshots run."
  );
  await installFixtures(page);
  const views = [
    {
      name: "collection-tablet",
      path: "/recipes?query=tomato",
      ready: (current: Page) =>
        current.getByRole("heading", { level: 3, name: title }),
      width: 768
    },
    {
      name: "recipe-detail-desktop",
      path: `/recipes/${recipeId}`,
      ready: (current: Page) =>
        current.getByRole("heading", { level: 1, name: title }),
      width: 1440
    },
    {
      name: "draft-upload-tablet",
      path: "/drafts/new",
      ready: (current: Page) =>
        current.getByRole("heading", {
          level: 1,
          name: "Turn a recipe photo into a draft."
        }),
      width: 768
    }
  ] as const;

  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const view of views) {
      await page.setViewportSize({ width: view.width, height: 900 });
      await page.goto(view.path);
      await expect(view.ready(page)).toBeVisible();
      await expect(page).toHaveScreenshot(
        `${view.name}-${colorScheme}.png`,
        {
          animations: "disabled",
          caret: "hide",
          maxDiffPixelRatio: 0.001
        }
      );
    }
  }
});

test("loading transitions avoid meaningful layout shift", async ({
  page
}) => {
  await installFixtures(page);
  await page.setViewportSize({ width: 375, height: 900 });
  await page.addInitScript(() => {
    const trackedWindow = window as unknown as Window & {
      __ocrecipeLayoutShift: number;
      __ocrecipeLayoutShiftSources: string[];
    };
    trackedWindow.__ocrecipeLayoutShift = 0;
    trackedWindow.__ocrecipeLayoutShiftSources = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & {
          readonly hadRecentInput: boolean;
          readonly sources?: Array<{
            readonly currentRect: DOMRectReadOnly;
            readonly node: Element | null;
            readonly previousRect: DOMRectReadOnly;
          }>;
          readonly value: number;
        };
        if (!shift.hadRecentInput) {
          trackedWindow.__ocrecipeLayoutShift += shift.value;
          for (const source of shift.sources ?? []) {
            const node = source.node;
            trackedWindow.__ocrecipeLayoutShiftSources.push(
              node === null
                ? "detached-node"
                : `${node.tagName.toLowerCase()}.${[...node.classList].join(".")} (${source.previousRect.y}->${source.currentRect.y})`
            );
          }
        }
      }
    }).observe({ type: "layout-shift", buffered: true });
  });

  for (const entry of smokeRoutes.slice(0, 5)) {
    await page.goto(entry.path);
    await expect(entry.ready(page)).toBeVisible();
    await page.waitForTimeout(100);
    const { shift, sources } = await page.evaluate(() => {
      const trackedWindow = window as unknown as Window & {
        __ocrecipeLayoutShift: number;
        __ocrecipeLayoutShiftSources: string[];
      };
      return {
        shift: trackedWindow.__ocrecipeLayoutShift,
        sources: [...new Set(trackedWindow.__ocrecipeLayoutShiftSources)]
      };
    });
    expect(
      shift,
      `${entry.path} should keep cumulative layout shift below 0.1; sources: ${sources.join(", ")}`
    ).toBeLessThan(0.1);
  }
});

test("confirmation dialogs trap focus, close with Escape, and return focus", async ({
  page
}) => {
  await installFixtures(page);
  await page.goto(`/recipes/${recipeId}`);
  const deleteButton = page.getByRole("button", { name: "Delete recipe" });
  await deleteButton.focus();
  await deleteButton.press("Enter");

  const deleteDialog = page.getByRole("dialog", {
    name: "Delete this recipe?"
  });
  await expect(deleteDialog).toBeVisible();
  await expectVisibleFocus(
    deleteDialog.getByRole("button", { name: "Cancel" })
  );
  for (let index = 0; index < 6; index += 1) {
    await page.keyboard.press("Tab");
    expect(
      await deleteDialog.evaluate((dialog) =>
        dialog.contains(document.activeElement)
      )
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(deleteDialog).toBeHidden();
  await expectVisibleFocus(deleteButton);

  await page.goto("/drafts");
  const discardButton = page.getByRole("button", { name: "Discard" });
  await discardButton.focus();
  await discardButton.press("Enter");
  const discardDialog = page.getByRole("dialog", {
    name: "Discard this private draft?"
  });
  await expect(discardDialog).toBeVisible();
  await expectVisibleFocus(
    discardDialog.getByRole("button", { name: "Cancel" })
  );
  await page.keyboard.press("Escape");
  await expect(discardDialog).toBeHidden();
  await expectVisibleFocus(discardButton);
});

test("field errors are associated and focused, while throttling stays retryable", async ({
  page
}) => {
  let recipeCalls = 0;
  let shouldThrottle = true;
  await installFixtures(page, {
    onRecipeList: async (route) => {
      recipeCalls += 1;
      if (shouldThrottle) {
        await fulfillJson(
          route,
          {
            error: {
              code: "SEARCH_UNAVAILABLE",
              message: "Search capacity is temporarily limited.",
              details: { retryAfterSeconds: 7 }
            },
            requestId: "99999999-9999-4999-8999-999999999999"
          },
          429
        );
        return;
      }
      await fulfillJson(route, {
        items: [listRecipe()],
        facets: { categories: [], tags: [] },
        pagination: {
          pageSize: 12,
          itemCount: 1,
          hasMore: false
        }
      });
    }
  });
  await page.route(`**/api/drafts/${draftId}`, async (route) => {
    await fulfillJson(
      route,
      {
        recipe: draftRecipe({
          title: "",
          ingredients: [],
          instructions: []
        })
      },
      200,
      { ETag: '"draft-version-1"' }
    );
  });

  await page.goto(`/drafts/${draftId}`);
  await page
    .getByRole("button", { name: "Publish recipe", exact: true })
    .first()
    .click();

  const errorSummary = page.locator(".editor-error-summary");
  await expect(errorSummary).toBeFocused();
  const titleField = page.getByLabel(/^Recipe title/);
  await expect(titleField).toHaveAttribute("aria-invalid", "true");
  const describedBy = await titleField.getAttribute("aria-describedby");
  expect(describedBy).toBeTruthy();
  expect(await page.locator(`#${describedBy}`).textContent()).toBeTruthy();

  await page.goto("/recipes");
  await expect(
    page.getByText("Too many requests right now", { exact: true })
  ).toBeVisible();
  await expect(page.getByText("Try again in 7 seconds.")).toBeVisible();
  const callsBeforeRetry = recipeCalls;
  shouldThrottle = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("heading", { level: 3, name: title })
  ).toBeVisible();
  expect(recipeCalls).toBeGreaterThan(callsBeforeRetry);
});
