import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  imageMimeTypeSchema,
  parseRuntimeConfig,
  type ImageMimeType
} from "@ocrecipe/shared";
import { RecipeImageProposalService } from "../src/services/recipe-image-proposal-service.js";
import {
  createAzureRecipeProposalParser
} from "../src/services/recipe-proposal-parser.js";
import {
  evaluateRecipeProposal,
  type RecipeProposalExpectations
} from "../src/services/recipe-parser-evaluation.js";

interface EvaluationManifestCase {
  readonly contentType: ImageMimeType;
  readonly expected: RecipeProposalExpectations;
  readonly imagePath: string;
  readonly name: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringArray(
  value: unknown,
  field: string
): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (
    !Array.isArray(value) ||
    value.some(
      (entry) => typeof entry !== "string" || entry.length === 0
    )
  ) {
    throw new Error(`${field} must be an array of non-empty strings.`);
  }
  return value as string[];
}

function parseCase(
  value: unknown,
  index: number,
  manifestDirectory: string
): EvaluationManifestCase {
  if (!isRecord(value)) {
    throw new Error(`Case ${index + 1} must be an object.`);
  }
  if (
    typeof value.name !== "string" ||
    typeof value.imagePath !== "string"
  ) {
    throw new Error(
      `Case ${index + 1} requires name and imagePath.`
    );
  }
  const contentType = imageMimeTypeSchema.safeParse(
    value.contentType
  );
  if (!contentType.success || !isRecord(value.expected)) {
    throw new Error(
      `Case ${index + 1} requires a supported contentType and expected object.`
    );
  }
  const expected = value.expected;
  return {
    name: value.name,
    imagePath: path.resolve(
      manifestDirectory,
      value.imagePath
    ),
    contentType: contentType.data,
    expected: {
      ...(stringArray(expected.absentFields, "absentFields") ===
      undefined
        ? {}
        : {
            absentFields:
              stringArray(
                expected.absentFields,
                "absentFields"
              ) ?? []
          }),
      ...(expected.excludedText === undefined
        ? {}
        : {
            excludedText:
              stringArray(
                expected.excludedText,
                "excludedText"
              ) ?? []
          }),
      ...(expected.ingredientIncludes === undefined
        ? {}
        : {
            ingredientIncludes:
              stringArray(
                expected.ingredientIncludes,
                "ingredientIncludes"
              ) ?? []
          }),
      ...(expected.instructionIncludes === undefined
        ? {}
        : {
            instructionIncludes:
              stringArray(
                expected.instructionIncludes,
                "instructionIncludes"
              ) ?? []
          }),
      ...(expected.titleIncludes === undefined
        ? {}
        : {
            titleIncludes:
              stringArray(
                expected.titleIncludes,
                "titleIncludes"
              ) ?? []
          })
    }
  };
}

async function loadManifest(
  manifestPath: string
): Promise<readonly EvaluationManifestCase[]> {
  const parsed: unknown = JSON.parse(
    await readFile(manifestPath, "utf8")
  );
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(
      "The evaluation manifest must contain at least one case."
    );
  }
  const directory = path.dirname(path.resolve(manifestPath));
  return parsed.map((value, index) =>
    parseCase(value, index, directory)
  );
}

function shortContextMaximumInputTokens(): number | undefined {
  const value =
    process.env
      .AZURE_OPENAI_SHORT_CONTEXT_MAX_INPUT_TOKENS;
  if (value === undefined) {
    throw new Error(
      "AZURE_OPENAI_SHORT_CONTEXT_MAX_INPUT_TOKENS is required for acceptance evaluation."
    );
  }
  const parsed = Number(value);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < 1
  ) {
    throw new Error(
      "AZURE_OPENAI_SHORT_CONTEXT_MAX_INPUT_TOKENS must be a positive integer."
    );
  }
  return parsed;
}

export async function runRecipeParserEvaluation(
  manifestPath: string
): Promise<boolean> {
  const manifest = await loadManifest(manifestPath);
  const runtimeConfig = parseRuntimeConfig(process.env);
  const timeoutMilliseconds =
    runtimeConfig.recipeProposalTimeoutSeconds * 1_000;
  const proposalParser =
    createAzureRecipeProposalParser({ runtimeConfig });
  const service = new RecipeImageProposalService(proposalParser, {
    timeoutMilliseconds
  });
  const threshold = shortContextMaximumInputTokens();
  let passed = true;

  for (const item of manifest) {
    const bytes = new Uint8Array(
      await readFile(item.imagePath)
    );
    const ocr = await service.analyze({
      bytes,
      declaredContentType: item.contentType
    });
    const evaluation =
      ocr.proposal === undefined
        ? {
            checks: [
              {
                expected: "proposal available",
                passed: false,
                type: "parser"
              }
            ],
            passed: false
          }
        : evaluateRecipeProposal(
            ocr.proposal,
            ocr.proposalProvenance,
            item.expected,
            threshold
          );
    passed &&= evaluation.passed;
    console.info(
      JSON.stringify({
        name: item.name,
        passed: evaluation.passed,
        parserStatus:
          ocr.metadata.status === "failed"
            ? "fallback"
            : (ocr.proposalProvenance?.status ??
              "unconfigured"),
        parserError:
          ocr.metadata.status === "failed"
            ? ocr.metadata.errorCode
            : ocr.proposalProvenance?.status === "fallback"
              ? ocr.proposalProvenance.errorCode
              : null,
        inputTokens:
          "inputTokens" in evaluation
            ? evaluation.inputTokens
            : null,
        checks: evaluation.checks.map((check) => ({
          type: check.type,
          passed: check.passed
        }))
      })
    );
  }

  return passed;
}

async function main(): Promise<void> {
  const manifestPath = process.argv[2];
  if (
    manifestPath === undefined ||
    process.argv.length > 3
  ) {
    throw new Error(
      "Usage: npm run evaluate:recipe-parser -- <manifest.json>"
    );
  }
  if (!(await runRecipeParserEvaluation(manifestPath))) {
    process.exitCode = 1;
  }
}

const entry = process.argv[1];
if (
  entry !== undefined &&
  import.meta.url === pathToFileURL(entry).href
) {
  void main().catch((error: unknown) => {
    console.error(
      error instanceof Error
        ? error.message
        : "Recipe parser evaluation failed."
    );
    process.exitCode = 1;
  });
}
