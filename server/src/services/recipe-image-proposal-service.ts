import {
  draftOcrSchema,
  recipeProposalFallbackCodeSchema,
  type DraftOcr,
  type OcrMetadata,
  type RecipeProposalFallbackCode
} from "@ocrecipe/shared";
import type {
  RecipeImageUpload,
  RecipeProposalParser,
  RecipeProposalService
} from "../app-dependencies.js";
import { recipeProposalErrorFallbackCode } from "./recipe-proposal-parser.js";

type FailedProposalMetadata = Extract<
  OcrMetadata,
  { readonly status: "failed" }
>;

/** Carries a retryable replacement failure without changing the current draft. */
export class RecipeProposalReplacementFailedError extends Error {
  readonly metadata: FailedProposalMetadata;

  constructor(metadata: FailedProposalMetadata) {
    super("The replacement image could not be analyzed.");
    this.name = "RecipeProposalReplacementFailedError";
    this.metadata = metadata;
  }
}

/** Controls proposal-service dependencies and the full operation deadline. */
export interface RecipeImageProposalServiceDependencies {
  readonly now?: () => Date;
  readonly timeoutMilliseconds?: number;
}

function readClock(now: () => Date): Date {
  const value = now();
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error("Recipe proposal clock is invalid.");
  }
  return value;
}

function failedProposal(
  requestedAt: Date,
  errorCode: RecipeProposalFallbackCode,
  now: () => Date
): DraftOcr {
  const requestedAtMilliseconds = requestedAt.getTime();
  const completedAtMilliseconds = Math.max(
    requestedAtMilliseconds,
    readClock(now).getTime()
  );
  return draftOcrSchema.parse({
    metadata: {
      provider: "azure-openai",
      status: "failed",
      requestedAt: requestedAt.toISOString(),
      completedAt: new Date(completedAtMilliseconds).toISOString(),
      errorCode: recipeProposalFallbackCodeSchema.parse(errorCode)
    }
  });
}

/**
 * Converts one image-only model parse into the persisted draft proposal envelope.
 *
 * @remarks
 * The caller supplies image bytes already validated by the upload middleware.
 * The service aborts the parser at the configured deadline and never falls back
 * to a deterministic proposal.
 */
export class RecipeImageProposalService
  implements RecipeProposalService
{
  readonly #now: () => Date;
  readonly #parser: RecipeProposalParser;
  readonly #timeoutMilliseconds: number;

  constructor(
    parser: RecipeProposalParser,
    dependencies: RecipeImageProposalServiceDependencies = {}
  ) {
    const timeoutMilliseconds =
      dependencies.timeoutMilliseconds ?? 30_000;
    if (
      !Number.isSafeInteger(timeoutMilliseconds) ||
      timeoutMilliseconds < 1
    ) {
      throw new Error("Recipe proposal timeout is invalid.");
    }
    this.#now = dependencies.now ?? (() => new Date());
    this.#parser = parser;
    this.#timeoutMilliseconds = timeoutMilliseconds;
  }

  async analyze(input: RecipeImageUpload): Promise<DraftOcr> {
    const requestedAt = readClock(this.#now);
    const controller = new AbortController();
    let timedOut = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timeoutResult = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new Error("Recipe proposal parsing timed out."));
      }, this.#timeoutMilliseconds);
    });

    try {
      const parsed = await Promise.race([
        this.#parser.parse({
          abortSignal: controller.signal,
          bytes: input.bytes,
          declaredContentType: input.declaredContentType
        }),
        timeoutResult
      ]);
      if (parsed.kind === "fallback") {
        return failedProposal(
          requestedAt,
          parsed.provenance.errorCode,
          this.#now
        );
      }
      if (parsed.kind !== "succeeded") {
        throw new SyntaxError("Recipe proposal result is invalid.");
      }

      const completedAt = Math.max(
        requestedAt.getTime(),
        readClock(this.#now).getTime()
      );
      return draftOcrSchema.parse({
        metadata: {
          provider: "azure-openai",
          status: "succeeded",
          requestedAt: requestedAt.toISOString(),
          completedAt: new Date(completedAt).toISOString(),
          ...(parsed.provenance.modelVersion === undefined
            ? {}
            : {
                modelVersion: parsed.provenance.modelVersion
              })
        },
        proposal: parsed.proposal,
        ...(parsed.reviewWarnings === undefined
          ? {}
          : { reviewWarnings: parsed.reviewWarnings }),
        proposalProvenance: parsed.provenance
      });
    } catch (error: unknown) {
      return failedProposal(
        requestedAt,
        timedOut
          ? "PARSER_TIMEOUT"
          : recipeProposalErrorFallbackCode(
              error,
              controller.signal
            ),
        this.#now
      );
    } finally {
      if (timeout !== undefined) {
        clearTimeout(timeout);
      }
    }
  }
}
