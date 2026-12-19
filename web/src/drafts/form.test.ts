import { describe, expect, it } from "vitest";
import {
  formFromContent,
  parseDraftContent,
  type DraftFormState
} from "./form.js";

const baseForm: DraftFormState = {
  categories: "",
  cookMinutes: "",
  description: "",
  ingredients: [""],
  instructions: [""],
  notes: "",
  prepMinutes: "",
  servings: "",
  source: "",
  tags: "",
  title: "Recipe",
  totalMinutes: ""
};

describe("recipe form taxonomy values", () => {
  it("round-trips taxonomy values containing commas and quotes", () => {
    const form = formFromContent({
      title: "Bread",
      ingredients: [],
      instructions: [],
      categories: ['Bread, rolls', 'Baker\'s "weekend"'],
      tags: ["make-ahead, freezer"]
    });

    const parsed = parseDraftContent(form);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.content.categories).toEqual([
      "Bread, rolls",
      "Baker's \"weekend\""
    ]);
    expect(parsed.content.tags).toEqual(["make-ahead, freezer"]);
  });

  it("keeps ordinary comma-separated taxonomy entry convenient", () => {
    const parsed = parseDraftContent({
      ...baseForm,
      categories: "Dinner, Soup",
      tags: "quick, weeknight"
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.content.categories).toEqual(["Dinner", "Soup"]);
    expect(parsed.content.tags).toEqual(["quick", "weeknight"]);
  });
});
