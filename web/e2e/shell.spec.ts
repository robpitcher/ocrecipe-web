import { expect, test, type Route } from "@playwright/test";

const recipeId = "22222222-2222-4222-8222-222222222222";

const featuredRecipe = {
  id: recipeId,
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
  ownerDisplayName: "E2E Local Fixture",
  isOwner: true,
  visibility: "private",
  image: {
    id: "33333333-3333-4333-8333-333333333333",
    contentType: "image/png",
    byteLength: 16_200,
    width: 1_200,
    height: 800,
    uploadedAt: "2026-11-20T12:00:00.000Z"
  },
  firstLetter: "S",
  publishedAt: "2026-11-20T12:00:00.000Z",
  updatedAt: "2026-11-20T12:05:00.000Z",
  version: 1,
  searchSync: {
    status: "synced"
  }
};

async function fulfillJson(
  route: Route,
  body: unknown,
  status = 200
): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: "application/json",
    status
  });
}

test("home loads the local session and transitions to the useful empty state", async ({
  page,
  request
}) => {
  await expect
    .poll(async () => (await request.get("/api/auth/session")).status(), {
      timeout: 10_000
    })
    .toBe(200);
  const sessionResponse = await request.get("/api/auth/session");

  expect(sessionResponse.status()).toBe(200);
  await expect(sessionResponse.json()).resolves.toEqual({
    user: {
      objectId: "11111111-1111-4111-8111-111111111111",
      displayName: "E2E Local Fixture"
    }
  });

  let releaseFeatured: (() => void) | undefined;
  const featuredGate = new Promise<void>((resolve) => {
    releaseFeatured = resolve;
  });
  await page.route("**/api/recipes/featured?**", async (route) => {
    await featuredGate;
    await fulfillJson(route, { items: [] });
  });

  await page.goto("/");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Keep the recipes worth passing down."
    })
  ).toBeVisible();
  await expect(
    page.getByLabel(
      "Session status: signed in as E2E Local Fixture"
    )
  ).toBeVisible();
  const accountSummary = page.getByLabel(
    "Session status: signed in as E2E Local Fixture"
  );
  await accountSummary.click();
  await expect(
    page.getByRole("link", { name: "Sign out" })
  ).toHaveAttribute("href", "/.auth/logout");
  await expect(page.getByText("Loading featured recipes…")).toBeAttached();

  releaseFeatured?.();

  await expect(
    page.getByRole("heading", {
      level: 3,
      name: "Make room for the first favorite."
    })
  ).toBeVisible();
  await expect(page.getByRole("search")).toHaveAttribute(
    "action",
    "/recipes"
  );
});

test("featured cards use the server image route and a branded failure fallback", async ({
  page
}) => {
  await page.route("**/api/recipes/featured?**", async (route) => {
    await fulfillJson(route, { items: [featuredRecipe] });
  });
  await page.route(`**/api/recipes/${recipeId}/image`, async (route) => {
    await route.abort("failed");
  });

  await page.goto("/");

  await expect(
    page.getByRole("heading", {
      level: 3,
      name: featuredRecipe.title
    })
  ).toBeVisible();
  await expect(
    page.getByRole("img", {
      name: `Image unavailable for ${featuredRecipe.title}`
    })
  ).toBeVisible();
});

test("featured errors retry in place without losing the home shell", async ({
  page
}) => {
  let calls = 0;
  let featuredShouldFail = true;
  await page.route("**/api/recipes/featured?**", async (route) => {
    calls += 1;
    if (featuredShouldFail) {
      await fulfillJson(
        route,
        {
          error: {
            code: "SEARCH_UNAVAILABLE",
            message: "Recipe Search is temporarily unavailable.",
            details: {
              retryAfterSeconds: 1
            }
          },
          requestId: "55555555-5555-4555-8555-555555555555"
        },
        503
      );
      return;
    }

    await fulfillJson(route, { items: [featuredRecipe] });
  });

  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "Today’s picks are taking a moment"
  );

  const callsBeforeRetry = calls;
  featuredShouldFail = false;
  await page.getByRole("button", { name: "Try again" }).click();

  await expect(
    page.getByRole("heading", {
      level: 3,
      name: featuredRecipe.title
    })
  ).toBeVisible();
  expect(calls).toBeGreaterThan(callsBeforeRetry);
});

test("home keeps navigation and controls usable across screen widths", async ({
  page,
  request
}) => {
  await expect
    .poll(async () => (await request.get("/api/auth/session")).status(), {
      timeout: 10_000
    })
    .toBe(200);
  await page.route("**/api/recipes/featured?**", async (route) => {
    await fulfillJson(route, { items: [] });
  });

  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const colors: string[] = [];
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto("/");

      await expect(
        page.getByRole("navigation", { name: "Primary navigation" })
      ).toBeVisible();
      await expect(page.getByLabel("Search saved recipes")).toBeVisible();
      await expect(page.getByRole("button", { name: "Search" })).toBeVisible();
      const github = page.getByRole("link", { name: "View OCRecipe on GitHub" });
      const session = page.getByLabel("Session status: signed in as E2E Local Fixture");
      await expect(github).toBeVisible();
      await expect(github).toHaveAttribute("href", "https://github.com/robpitcher/ocrecipe-web");
      const controls = [
        page.getByRole("link", { name: "OCRecipe home" }),
        page.getByRole("link", { name: "Add recipe" }),
        session,
        github
      ];
      const boxes = await Promise.all(controls.map((control) => control.boundingBox()));
      for (const box of boxes) {
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      }
      for (let index = 1; index < boxes.length; index += 1) {
        expect(boxes[index]!.x).toBeGreaterThanOrEqual(boxes[index - 1]!.x + boxes[index - 1]!.width);
      }
      expect(boxes[3]!.width).toBeGreaterThanOrEqual(44);
      expect(boxes[3]!.height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      )).toBe(false);
      for (const name of ["Home", "All recipes", "My drafts"]) {
        const box = await page.getByRole("link", { name, exact: true }).boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(44);
      }

      await session.focus();
      await page.keyboard.press("Tab");
      await expect(github).toBeFocused();
      const style = await github.evaluate((element) => {
        const computed = getComputedStyle(element);
        return { color: computed.color, outline: computed.outlineStyle };
      });
      expect(style.outline).not.toBe("none");
      colors.push(style.color);
    }
    expect(colors[0]).not.toBe(colors[1]);
  }
});

test("the GitHub link preserves the browser warning for an unsaved upload", async ({
  page
}) => {
  await page.route("https://github.com/**", async (route) => {
    await route.fulfill({ body: "External navigation intercepted for the test." });
  });
  await page.goto("/drafts/new");
  await page.getByRole("button", { name: "Recipe image", exact: true }).setInputFiles({
    name: "recipe.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64"
    )
  });
  await expect(page.getByText("recipe.png is ready to upload.")).toBeVisible();

  const warning = page.waitForEvent("dialog").then(async (dialog) => {
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
  });
  await page.getByRole("link", { name: "View OCRecipe on GitHub" }).click();
  await warning;
  await expect(page).toHaveURL("/drafts/new");
  await expect(page.getByText("recipe.png is ready to upload.")).toBeVisible();
});
