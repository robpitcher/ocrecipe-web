import { describe, expect, it, vi } from "vitest";
import type {
  RecipeProposalParseInput,
  RecipeProposalParser,
  RecipeProposalParseResult
} from "../app-dependencies.js";
import { RecipeImageProposalService } from "./recipe-image-proposal-service.js";

const input = {
  bytes: Uint8Array.of(1, 2, 3),
  declaredContentType: "image/png"
} as const;

class RecordingParser implements RecipeProposalParser {
  readonly deployment = "recipe-parser";
  readonly inputs: RecipeProposalParseInput[] = [];
  readonly #parse: () => Promise<RecipeProposalParseResult>;

  constructor(parse: () => Promise<RecipeProposalParseResult>) {
    this.#parse = parse;
  }

  parse(
    inputValue: RecipeProposalParseInput
  ): Promise<RecipeProposalParseResult> {
    this.inputs.push(inputValue);
    return this.#parse();
  }
}

describe("recipe image proposal service", () => {
  it("writes one direct OpenAI proposal without raw OCR", async () => {
    const parser = new RecordingParser(() =>
      Promise.resolve({
        kind: "succeeded",
        proposal: {
          title: "Garden Soup",
          ingredients: ["2 carrots"],
          instructions: ["Simmer."],
          categories: [],
          tags: []
        },
        provenance: {
          provider: "azure-openai",
          status: "succeeded",
          deployment: "recipe-parser",
          modelVersion: "2026-09-22",
          inputTokens: 2_106
        },
        reviewWarnings: {
          fields: ["ingredients"]
        }
      })
    );
    const now = () => new Date("2026-03-01T12:00:00.000Z");
    const result = await new RecipeImageProposalService(parser, {
      now,
      timeoutMilliseconds: 1_000
    }).analyze(input);

    expect(parser.inputs).toHaveLength(1);
    expect(parser.inputs[0]).toMatchObject(input);
    expect(result).toMatchObject({
      metadata: {
        provider: "azure-openai",
        status: "succeeded",
        requestedAt: "2026-03-01T12:00:00.000Z",
        completedAt: "2026-03-01T12:00:00.000Z"
      },
      proposal: {
        title: "Garden Soup"
      },
      reviewWarnings: {
        fields: ["ingredients"]
      },
      proposalProvenance: {
        status: "succeeded"
      }
    });
    expect(result).not.toHaveProperty("raw");
  });

  it("maps typed parser fallback to failed proposal metadata", async () => {
    const parser = new RecordingParser(() =>
      Promise.resolve({
        kind: "fallback",
        provenance: {
          provider: "azure-openai",
          status: "fallback",
          deployment: "recipe-parser",
          modelVersion: "2026-09-22",
          errorCode: "PARSER_REFUSED"
        }
      })
    );

    const result = await new RecipeImageProposalService(
      parser,
      { timeoutMilliseconds: 1_000 }
    ).analyze(input);

    expect(result).toMatchObject({
      metadata: {
        provider: "azure-openai",
        status: "failed",
        errorCode: "PARSER_REFUSED"
      }
    });
    expect(result).not.toHaveProperty("proposal");
  });

  it("aborts a hung parser and records a timeout", async () => {
    vi.useFakeTimers();
    try {
      const parser = new RecordingParser(
        async () =>
          await new Promise<RecipeProposalParseResult>(
            () => undefined
          )
      );
      const operation = new RecipeImageProposalService(
        parser,
        { timeoutMilliseconds: 1_000 }
      ).analyze(input);

      await vi.advanceTimersByTimeAsync(1_000);
      const result = await operation;

      expect(parser.inputs).toHaveLength(1);
      expect(parser.inputs[0]?.abortSignal.aborted).toBe(true);
      expect(result).toMatchObject({
        metadata: {
          provider: "azure-openai",
          status: "failed",
          errorCode: "PARSER_TIMEOUT"
        }
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("classifies an invalid parser result as a service failure", async () => {
    const parser = new RecordingParser(
      () =>
        Promise.resolve(
          ({ kind: "invalid" }) as unknown as RecipeProposalParseResult
        )
    );

    const result = await new RecipeImageProposalService(
      parser,
      { timeoutMilliseconds: 1_000 }
    ).analyze(input);

    expect(result).toMatchObject({
      metadata: {
        errorCode: "PARSER_INVALID_RESPONSE"
      }
    });
  });
});
