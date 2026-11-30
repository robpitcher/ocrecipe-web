import sharp from "sharp";
import {
  ContentFilterFinishReasonError,
  LengthFinishReasonError
} from "openai/error";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { createRecipeImageFixtures } from "../test/image-fixtures.js";
import {
  AzureRecipeProposalParser,
  normalizeRecipeImageForModel,
  recipeProposalErrorFallbackCode,
  type RecipeProposalModelRequest,
  type RecipeProposalModelRequestPort,
  type RecipeProposalModelResponse
} from "./recipe-proposal-parser.js";

class QueueRequestPort implements RecipeProposalModelRequestPort {
  readonly requests: RecipeProposalModelRequest[] = [];
  readonly #outcomes: (RecipeProposalModelResponse | Error)[];

  constructor(
    outcomes: (RecipeProposalModelResponse | Error)[]
  ) {
    this.#outcomes = [...outcomes];
  }

  parse(
    request: RecipeProposalModelRequest
  ): Promise<RecipeProposalModelResponse> {
    this.requests.push(request);
    const outcome = this.#outcomes.shift();
    if (outcome === undefined) {
      throw new Error("No model response was queued.");
    }
    if (outcome instanceof Error) {
      return Promise.reject(outcome);
    }
    return Promise.resolve(outcome);
  }
}

const modelProposal = {
  title: "Primary Soup",
  description: null,
  ingredients: ["2 carrots"],
  instructions: ["Slice the carrots."],
  categories: ["Dinner"],
  tags: [],
  timing: {
    prepMinutes: 5,
    cookMinutes: 10,
    totalMinutes: null
  },
  servings: 2,
  notes: null,
  source: null,
  reviewFields: ["ingredients", "instructions"]
};

function parseInput(abortSignal = new AbortController().signal) {
  return {
    abortSignal,
    bytes: Uint8Array.of(1, 2, 3),
    declaredContentType: "image/png"
  } as const;
}

describe("recipe proposal parser", () => {
  it("returns a strict primary-recipe proposal and review warnings", async () => {
    const port = new QueueRequestPort([
      {
        finishReason: "stop",
        parsed: modelProposal,
        refusal: null,
        inputTokens: 4_096
      }
    ]);
    const parser = new AzureRecipeProposalParser({
      deployment: "recipe-parser",
      normalizer: () =>
        Promise.resolve(Uint8Array.of(0xff, 0xd8, 0xff)),
      requestPort: port
    });

    const result = await parser.parse(parseInput());

    expect(port.requests).toHaveLength(1);
    expect(port.requests[0]).toMatchObject({
      imageContentType: "image/jpeg",
      image: Uint8Array.of(0xff, 0xd8, 0xff)
    });
    expect(result).toEqual({
      kind: "succeeded",
      proposal: {
        title: "Primary Soup",
        ingredients: ["2 carrots"],
        instructions: ["Slice the carrots."],
        categories: ["Dinner"],
        tags: [],
        timing: {
          prepMinutes: 5,
          cookMinutes: 10
        },
        servings: 2
      },
      reviewWarnings: {
        fields: ["ingredients", "instructions"]
      },
      provenance: {
        provider: "azure-openai",
        status: "succeeded",
        deployment: "recipe-parser",
        modelVersion: "2026-09-22",
        inputTokens: 4_096
      }
    });
  });

  it.each([
    [
      "refusal",
      {
        finishReason: "stop",
        parsed: modelProposal,
        refusal: "Cannot comply."
      },
      "PARSER_REFUSED"
    ],
    [
      "content filter",
      {
        finishReason: "content_filter",
        parsed: null,
        refusal: null
      },
      "PARSER_CONTENT_FILTER"
    ],
    [
      "truncation",
      {
        finishReason: "length",
        parsed: modelProposal,
        refusal: null
      },
      "PARSER_INVALID_RESPONSE"
    ],
    [
      "invalid schema",
      {
        finishReason: "stop",
        parsed: {
          ...modelProposal,
          extra: "not allowed"
        },
        refusal: null
      },
      "PARSER_INVALID_RESPONSE"
    ]
  ] as const)(
    "returns a typed fallback for %s",
    async (_label, response, errorCode) => {
      const port = new QueueRequestPort([response]);
      const result = await new AzureRecipeProposalParser({
        deployment: "recipe-parser",
        normalizer: () => Promise.resolve(Uint8Array.of(1)),
        requestPort: port
      }).parse(parseInput());

      expect(result).toMatchObject({
        kind: "fallback",
        provenance: {
          status: "fallback",
          errorCode
        }
      });
    }
  );

  it.each([
    [
      "length finish reason",
      new LengthFinishReasonError(),
      "PARSER_INVALID_RESPONSE"
    ],
    [
      "content filter finish reason",
      new ContentFilterFinishReasonError(),
      "PARSER_CONTENT_FILTER"
    ]
  ] as const)(
    "classifies SDK %s errors",
    async (_label, error, errorCode) => {
      const parser = new AzureRecipeProposalParser({
        deployment: "recipe-parser",
        normalizer: () =>
          Promise.resolve(Uint8Array.of(1)),
        requestPort: new QueueRequestPort([error])
      });
      const result = await parser.parse(parseInput());
      expect(result).toMatchObject({
        kind: "fallback",
        provenance: { errorCode }
      });
    }
  );

  it("classifies a real Zod schema error", () => {
    expect(
      recipeProposalErrorFallbackCode(
        new z.ZodError([]),
        new AbortController().signal
      )
    ).toBe("PARSER_INVALID_RESPONSE");
  });

  it("classifies throttling and aborts distinctly", async () => {
    const throttled = Object.assign(new Error("Throttled."), {
      status: 429
    });
    const throttledPort = new QueueRequestPort([throttled]);
    const throttledResult =
      await new AzureRecipeProposalParser({
        deployment: "recipe-parser",
        normalizer: () => Promise.resolve(Uint8Array.of(1)),
        requestPort: throttledPort
      }).parse(parseInput());
    expect(throttledResult).toMatchObject({
      provenance: { errorCode: "PARSER_THROTTLED" }
    });

    const controller = new AbortController();
    controller.abort();
    const timeoutPort = new QueueRequestPort([
      new Error("Abort.")
    ]);
    const timeoutResult =
      await new AzureRecipeProposalParser({
        deployment: "recipe-parser",
        normalizer: () => Promise.resolve(Uint8Array.of(1)),
        requestPort: timeoutPort
      }).parse(parseInput(controller.signal));
    expect(timeoutResult).toMatchObject({
      provenance: { errorCode: "PARSER_TIMEOUT" }
    });
  });

  it("rejects oversized normalized image requests", async () => {
    const port = new QueueRequestPort([]);
    const imageParser = new AzureRecipeProposalParser({
      deployment: "recipe-parser",
      maximumImageBytes: 1,
      normalizer: () =>
        Promise.resolve(Uint8Array.of(1, 2)),
      requestPort: port
    });
    const imageResult =
      await imageParser.parse(parseInput());
    expect(imageResult).toMatchObject({
      provenance: {
        errorCode: "PARSER_INPUT_TOO_LARGE"
      }
    });
    expect(port.requests).toHaveLength(0);
  });

  it("normalizes model-supported upload families to JPEG", async () => {
    const fixtures = await createRecipeImageFixtures();

    for (const fixture of fixtures) {
      if (
        fixture.contentType === "image/bmp" ||
        fixture.contentType === "image/x-icon"
      ) {
        continue;
      }
      let normalized;
      try {
        normalized =
          await normalizeRecipeImageForModel(fixture.bytes);
      } catch (error: unknown) {
        throw new Error(
          `Failed to normalize ${fixture.label}.`,
          { cause: error }
        );
      }
      const metadata = await sharp(normalized.bytes).metadata();
      expect(
        fixture.label,
        `Expected ${fixture.label} to normalize.`
      ).toBeTruthy();
      expect(normalized.contentType).toBe("image/jpeg");
      expect(metadata.format).toBe("jpeg");
      expect(metadata.width).toBeLessThanOrEqual(2_048);
      expect(metadata.height).toBeLessThanOrEqual(2_048);
    }
  });

  it("normalizes an MPO without discarding its primary JPEG bytes", async () => {
    const fixture = (await createRecipeImageFixtures()).find(
      (value) => value.contentType === "image/mpo"
    );
    if (fixture === undefined) {
      throw new Error("MPO fixture is unavailable.");
    }
    const app1Payload = Buffer.from([
      0x45, 0x78, 0x69, 0x66, 0, 0, 0xff, 0xd9
    ]);
    const app1Length = Buffer.alloc(2);
    app1Length.writeUInt16BE(app1Payload.byteLength + 2);
    const exifBearingMpo = Buffer.concat([
      fixture.bytes.subarray(0, 2),
      Buffer.from([0xff, 0xe1]),
      app1Length,
      app1Payload,
      fixture.bytes.subarray(2)
    ]);
    const result = await normalizeRecipeImageForModel(
      exifBearingMpo
    );
    expect((await sharp(result.bytes).metadata()).format).toBe(
      "jpeg"
    );
  });

  it("classifies a structured JSON SyntaxError", () => {
    expect(
      recipeProposalErrorFallbackCode(
        new SyntaxError(
          "Error reading response: invalid structured output JSON."
        ),
        new AbortController().signal
      )
    ).toBe("PARSER_INVALID_RESPONSE");
  });

  it("falls back without rejecting BMP or icon uploads", async () => {
    const fixtures = await createRecipeImageFixtures();
    const port = new QueueRequestPort([]);
    const parser = new AzureRecipeProposalParser({
      deployment: "recipe-parser",
      requestPort: port
    });

    for (const fixture of fixtures.filter(
      (value) =>
        value.contentType === "image/bmp" ||
        value.contentType === "image/x-icon"
    )) {
      const result = await parser.parse({
        ...parseInput(),
        bytes: fixture.bytes,
        declaredContentType: fixture.contentType
      });
      expect(result).toMatchObject({
        kind: "fallback",
        provenance: {
          errorCode: "PARSER_IMAGE_UNSUPPORTED"
        }
      });
    }
    expect(port.requests).toHaveLength(0);
  });
});
