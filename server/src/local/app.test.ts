import {
  draftListResponseSchema,
  draftRecipeClientSchema,
  parseRuntimeConfig,
  publishRecipeResponseSchema,
  recipeListResponseSchema
} from "@ocrecipe/shared";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createPng } from "../test/image-fixtures.js";
import {
  createLocalAuthEnvironment,
  localAuthenticatedUser
} from "../test/server-fixtures.js";
import { createLocalApp } from "./app.js";

const config = parseRuntimeConfig(
  createLocalAuthEnvironment(localAuthenticatedUser)
);

describe("local recipe simulation", () => {
  it("uploads, reviews, saves, publishes and searches without Azure", async () => {
    const app = createLocalApp(config);
    const image = createPng();
    const upload = await request(app)
      .post("/api/drafts")
      .attach("image", image, {
        filename: "recipe.png",
        contentType: "image/png"
      })
      .expect(201);
    const envelope: unknown = upload.body;
    if (typeof envelope !== "object" || envelope === null || !("recipe" in envelope)) {
      throw new Error("Expected an uploaded draft response.");
    }
    const draft = draftRecipeClientSchema.parse(envelope.recipe);
    expect(draft.title).toBe("Local sample garden soup");
    expect(draft.description).toContain("not extracted from your image");
    expect(draft.ocr?.proposalProvenance).toMatchObject({
      deployment: "local-simulation",
      modelVersion: "local-fixture-v1"
    });

    const original = await request(app)
      .get(`/api/drafts/${draft.id}/image`)
      .expect(200)
      .expect("Content-Type", "image/png");
    expect(original.body).toEqual(image);

    const patch = {
      title: "My reviewed local soup",
      version: draft.version
    };
    const saved = await request(app)
      .patch(`/api/drafts/${draft.id}`)
      .set("If-Match", String(upload.headers.etag))
      .send(patch)
      .expect(200);
    await request(app)
      .patch(`/api/drafts/${draft.id}`)
      .set("If-Match", String(upload.headers.etag))
      .send(patch)
      .expect(409);

    const publication = await request(app)
      .post(`/api/drafts/${draft.id}/publish`)
      .set("If-Match", String(saved.headers.etag))
      .set("Idempotency-Key", "local-simulation-publication")
      .send({
        title: patch.title,
        ingredients: draft.ingredients,
        instructions: draft.instructions,
        categories: draft.categories,
        tags: draft.tags,
        version: draft.version + 1
      })
      .expect(200);
    const published = publishRecipeResponseSchema.parse(publication.body);
    expect(published.recipe.title).toBe(patch.title);
    expect(published.recipe.visibility).toBe("private");
    expect(published.recipe.searchSync.status).toBe("synced");
    const browse = await request(app)
      .get("/api/recipes")
      .query({ query: "reviewed" })
      .expect(200);
    expect(recipeListResponseSchema.parse(browse.body).items).toEqual([
      expect.objectContaining({ id: draft.id, title: patch.title })
    ]);
    const publishedImage = await request(app)
      .get(`/api/recipes/${draft.id}/image`)
      .expect(200);
    expect(publishedImage.body).toEqual(image);
    const drafts = await request(app).get("/api/drafts").expect(200);
    expect(draftListResponseSchema.parse(drafts.body).items).toEqual([]);

    const freshApp = createLocalApp(config);
    const freshBrowse = await request(freshApp).get("/api/recipes").expect(200);
    expect(recipeListResponseSchema.parse(freshBrowse.body).items).toEqual([]);
    await request(freshApp).get(`/api/recipes/${draft.id}`).expect(404);
  });

  it("keeps real image validation and configured upload limits", async () => {
    const app = createLocalApp(config);
    await request(app)
      .post("/api/drafts")
      .attach("image", Buffer.from("not an image"), {
        filename: "invalid.png",
        contentType: "image/png"
      })
      .expect(415);
    await request(app)
      .post("/api/drafts")
      .attach("image", createPng(1, 1), {
        filename: "tiny.png",
        contentType: "image/png"
      })
      .expect(400);
    const smallUploadApp = createLocalApp({
      ...config,
      imageMaxBytes: 32
    });
    await request(smallUploadApp)
      .post("/api/drafts")
      .attach("image", createPng(), {
        filename: "large.png",
        contentType: "image/png"
      })
      .expect(413);
    const drafts = await request(app).get("/api/drafts").expect(200);
    expect(draftListResponseSchema.parse(drafts.body).items).toEqual([]);
  });

  it("refuses production, Azure, and non-fixture configurations", () => {
    for (const forbidden of [
      { ...config, nodeEnvironment: "production" as const },
      { ...config, runtimeHost: "azure" as const },
      { ...config, localAuth: { mode: "off" as const } }
    ]) {
      expect(() => createLocalApp(forbidden)).toThrow(
        "Local recipe simulation requires non-production local fixture authentication."
      );
    }
  });
});
