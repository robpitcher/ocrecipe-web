import { expect, test } from "@playwright/test";
import { createPng } from "../../server/src/test/image-fixtures.js";

test("uploads, edits, publishes and browses a local recipe without API mocks", async ({
  page
}) => {
  await page.goto("/drafts/new");
  await page
    .getByRole("button", { name: "Recipe image", exact: true })
    .setInputFiles({
      name: "local-recipe.png",
      mimeType: "image/png",
      buffer: createPng()
    });
  await page.getByRole("button", { name: "Upload and read recipe" }).click();
  await expect(page.getByLabel("Recipe title")).toHaveValue(
    "Local sample garden soup"
  );
  await expect(page.getByRole("img", {
    name: "Current recipe draft image"
  })).toBeVisible();
  const draftPath = new URL(page.url()).pathname;

  await page.getByLabel("Recipe title").fill("Locally reviewed soup");
  await page.getByRole("button", { name: "Save draft", exact: true }).first().click();
  await expect(page.getByText("Draft saved as version 2.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Recipe title")).toHaveValue("Locally reviewed soup");

  await page.getByRole("button", { name: "Publish recipe", exact: true }).first().click();
  await expect(page.getByText("Recipe published", { exact: true })).toBeVisible();
  await page.goto(draftPath.replace("/drafts/", "/recipes/"));
  await expect(page.getByRole("heading", {
    level: 1,
    name: "Locally reviewed soup"
  })).toBeVisible();
  await page.goto("/recipes?query=Locally");
  await expect(page.getByRole("link", {
    name: /Locally reviewed soup/
  }).first()).toBeVisible();
});
