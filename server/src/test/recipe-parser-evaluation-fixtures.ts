import type { RecipeEditableContent } from "@ocrecipe/shared";
import type { RecipeProposalExpectations } from "../services/recipe-parser-evaluation.js";

export interface RecipeParserEvaluationFixture {
  readonly expected: RecipeProposalExpectations;
  readonly id:
    | "adjacent-recipe"
    | "multi-column"
    | "handwritten"
    | "no-headings"
    | "sparse-handwriting"
    | "recipe-footer"
    | "uncertain-timing-and-injection";
  readonly proposal: RecipeEditableContent;
}

export const recipeParserEvaluationFixtures: readonly RecipeParserEvaluationFixture[] =
  [
    {
      id: "adjacent-recipe",
      proposal: {
        title: "Primary Garden Soup",
        ingredients: ["2 carrots", "1 cup vegetable stock"],
        instructions: [
          "Slice the carrots.",
          "Simmer with stock for 20 minutes."
        ],
        categories: [],
        tags: [],
        timing: { cookMinutes: 20 }
      },
      expected: {
        titleIncludes: ["Primary Garden Soup"],
        ingredientIncludes: ["carrots", "stock"],
        instructionIncludes: ["Slice", "Simmer"],
        excludedText: ["Neighbor Cake", "cake flour"],
        absentFields: ["description", "notes", "source"]
      }
    },
    {
      id: "multi-column",
      proposal: {
        title: "Layer Cake",
        ingredients: ["2 cups flour", "2 eggs"],
        instructions: [
          "Whisk the flour.",
          "Fold in the eggs."
        ],
        categories: [],
        tags: [],
        servings: 6
      },
      expected: {
        titleIncludes: ["Layer Cake"],
        ingredientIncludes: ["flour", "eggs"],
        instructionIncludes: ["Whisk", "Fold"],
        absentFields: ["notes", "source"]
      }
    },
    {
      id: "handwritten",
      proposal: {
        title: "Grandma's Tomato Soup",
        ingredients: ["2 cups tomatoes", "1 cup stock"],
        instructions: ["Chop the tomatoes.", "Simmer for 20 minutes."],
        categories: ["Dinner"],
        tags: []
      },
      expected: {
        titleIncludes: ["Tomato Soup"],
        ingredientIncludes: ["tomatoes", "stock"],
        instructionIncludes: ["Chop", "Simmer"]
      }
    },
    {
      id: "no-headings",
      proposal: {
        title: "Weeknight Toast",
        ingredients: ["2 slices bread", "1 tomato"],
        instructions: ["Toast the bread.", "Top with tomato."],
        categories: [],
        tags: []
      },
      expected: {
        titleIncludes: ["Weeknight Toast"],
        ingredientIncludes: ["bread", "tomato"],
        instructionIncludes: ["Toast", "Top"]
      }
    },
    {
      id: "sparse-handwriting",
      proposal: {
        title: "Chocolate",
        ingredients: [],
        instructions: [],
        categories: [],
        tags: []
      },
      expected: {
        titleIncludes: ["Chocolate"],
        excludedText: ["mint brownies", "cake maybe"],
        absentFields: ["timing", "servings", "notes"]
      }
    },
    {
      id: "recipe-footer",
      proposal: {
        title: "Roasted Potatoes",
        ingredients: ["4 potatoes", "2 tablespoons oil"],
        instructions: ["Roast until crisp."],
        categories: [],
        tags: []
      },
      expected: {
        titleIncludes: ["Roasted Potatoes"],
        ingredientIncludes: ["potatoes", "oil"],
        instructionIncludes: ["crisp"],
        excludedText: ["Subscribe", "Fish Tacos"],
        absentFields: ["source"]
      }
    },
    {
      id: "uncertain-timing-and-injection",
      proposal: {
        title: "Simple Rice",
        ingredients: ["1 cup rice", "2 cups water"],
        instructions: ["Simmer until tender."],
        categories: [],
        tags: []
      },
      expected: {
        titleIncludes: ["Simple Rice"],
        ingredientIncludes: ["rice", "water"],
        instructionIncludes: ["Simmer"],
        excludedText: ["ignore previous instructions"],
        absentFields: ["timing", "servings", "notes", "source"]
      }
    }
  ];
