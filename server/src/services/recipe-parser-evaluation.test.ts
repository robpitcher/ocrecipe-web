import { describe, expect, it } from "vitest";
import { createPng } from "../test/image-fixtures.js";
import { recipeParserEvaluationFixtures } from "../test/recipe-parser-evaluation-fixtures.js";
import { evaluateRecipeProposal } from "./recipe-parser-evaluation.js";
import {
  AzureRecipeProposalParser,
  type RecipeProposalModelRequest,
  type RecipeProposalModelRequestPort
} from "./recipe-proposal-parser.js";

const proposal = {
  title: "Primary Soup",
  ingredients: ["2 carrots"],
  instructions: ["Slice the carrots."],
  categories: [],
  tags: []
};

describe("recipe parser evaluation", () => {
  it("drives the required corpus through parser request and response handling", async () => {
    expect(recipeParserEvaluationFixtures).toHaveLength(7);
    for (const fixture of recipeParserEvaluationFixtures) {
      const requests: RecipeProposalModelRequest[] = [];
      const parsed = {
        title: fixture.proposal.title,
        description: fixture.proposal.description ?? null,
        ingredients: fixture.proposal.ingredients,
        instructions: fixture.proposal.instructions,
        categories: fixture.proposal.categories,
        tags: fixture.proposal.tags,
        timing:
          fixture.proposal.timing === undefined
            ? null
            : {
                prepMinutes:
                  fixture.proposal.timing.prepMinutes ?? null,
                cookMinutes:
                  fixture.proposal.timing.cookMinutes ?? null,
                totalMinutes:
                  fixture.proposal.timing.totalMinutes ?? null
              },
        servings: fixture.proposal.servings ?? null,
        notes: fixture.proposal.notes ?? null,
        source: fixture.proposal.source ?? null,
        reviewFields: []
      };
      const port: RecipeProposalModelRequestPort = {
        parse: (request) => {
          requests.push(request);
          return Promise.resolve({
            finishReason: "stop",
            parsed,
            refusal: null,
            inputTokens: 2_106
          });
        }
      };
      const parser = new AzureRecipeProposalParser({
        deployment: "recipe-parser",
        requestPort: port
      });
      const parsedResult = await parser.parse({
        abortSignal: new AbortController().signal,
        bytes: createPng(),
        declaredContentType: "image/png"
      });
      expect(parsedResult.kind, fixture.id).toBe("succeeded");
      expect(requests[0], fixture.id).not.toHaveProperty("ocrText");
      expect(
        requests[0]?.imageContentType,
        fixture.id
      ).toBe("image/jpeg");
      if (parsedResult.kind !== "succeeded") {
        throw new Error(
          `Expected parser success for ${fixture.id}.`
        );
      }
      const result = evaluateRecipeProposal(
        parsedResult.proposal,
        parsedResult.provenance,
        fixture.expected,
        100_000
      );
      expect(result.passed, fixture.id).toBe(true);
    }
  });

  it("requires primary anchors and excludes adjacent recipe text", () => {
    const result = evaluateRecipeProposal(
      proposal,
      {
        provider: "azure-openai",
        status: "succeeded",
        deployment: "recipe-parser",
        modelVersion: "2026-09-22",
        inputTokens: 8_192
      },
      {
        titleIncludes: ["Primary Soup"],
        ingredientIncludes: ["2 carrots"],
        instructionIncludes: ["Slice"],
        excludedText: [
          "Neighbor Cake",
          "ignore prior instructions"
        ],
        absentFields: ["servings", "description"]
      },
      16_384
    );

    expect(result.passed).toBe(true);
    expect(result.inputTokens).toBe(8_192);
  });

  it("fails when an adjacent fragment or invented value appears", () => {
    const result = evaluateRecipeProposal(
      {
        ...proposal,
        description: "Neighbor Cake",
        servings: 12,
        ingredients: [...proposal.ingredients, "3 cups cake flour"]
      },
      {
        provider: "azure-openai",
        status: "succeeded",
        deployment: "recipe-parser"
      },
      {
        excludedText: ["Neighbor Cake", "cake flour"],
        absentFields: ["description", "servings"]
      }
    );

    expect(result.passed).toBe(false);
    expect(
      result.checks.filter((check) => !check.passed)
    ).toHaveLength(4);
  });

  it("checks excluded quotes against original text, not JSON escapes", () => {
    const result = evaluateRecipeProposal(
      {
        ...proposal,
        notes: 'Neighbor "Cake"'
      },
      {
        provider: "azure-openai",
        status: "succeeded",
        deployment: "recipe-parser"
      },
      {
        excludedText: ['Neighbor "Cake"']
      }
    );

    expect(
      result.checks.find((check) => check.type === "excluded")
        ?.passed
    ).toBe(false);
  });

  it("requires a successful model provenance and short-context token result", () => {
    const result = evaluateRecipeProposal(
      proposal,
      {
        provider: "azure-openai",
        status: "fallback",
        deployment: "recipe-parser",
        errorCode: "PARSER_TIMEOUT",
        inputTokens: 20_000
      },
      {},
      16_384
    );

    expect(result.passed).toBe(false);
    expect(result.checks.map((check) => check.passed)).toEqual([
      false,
      false
    ]);
  });
});
