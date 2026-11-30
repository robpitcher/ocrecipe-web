import type {
  RecipeEditableContent,
  RecipeProposalProvenance
} from "@ocrecipe/shared";

export interface RecipeProposalExpectations {
  readonly absentFields?: readonly string[];
  readonly excludedText?: readonly string[];
  readonly ingredientIncludes?: readonly string[];
  readonly instructionIncludes?: readonly string[];
  readonly titleIncludes?: readonly string[];
}

export interface RecipeProposalEvaluationCheck {
  readonly expected: string;
  readonly passed: boolean;
  readonly type:
    | "absent"
    | "excluded"
    | "ingredient"
    | "instruction"
    | "parser"
    | "short-context"
    | "title";
}

export interface RecipeProposalEvaluation {
  readonly checks: readonly RecipeProposalEvaluationCheck[];
  readonly inputTokens?: number;
  readonly passed: boolean;
}

function includesAll(
  values: readonly string[],
  expected: readonly string[] | undefined,
  type: "ingredient" | "instruction" | "title"
): RecipeProposalEvaluationCheck[] {
  return (expected ?? []).map((text) => ({
    expected: text,
    passed: values.some((value) =>
      value
        .toLocaleLowerCase("en-US")
        .includes(text.toLocaleLowerCase("en-US"))
    ),
    type
  }));
}

export function evaluateRecipeProposal(
  proposal: RecipeEditableContent,
  provenance: RecipeProposalProvenance | undefined,
  expectations: RecipeProposalExpectations,
  shortContextMaximumInputTokens?: number
): RecipeProposalEvaluation {
  const originalText = [
    proposal.title,
    proposal.description,
    ...proposal.ingredients,
    ...proposal.instructions,
    ...proposal.categories,
    ...proposal.tags,
    proposal.notes,
    proposal.source
  ]
    .filter((value): value is string => value !== undefined)
    .join("\n")
    .toLocaleLowerCase("en-US");
  const inputTokens =
    provenance?.status === "succeeded"
      ? provenance.inputTokens
      : undefined;
  const checks: RecipeProposalEvaluationCheck[] = [
    {
      expected: "azure-openai succeeded",
      passed:
        provenance?.provider === "azure-openai" &&
        provenance.status === "succeeded",
      type: "parser"
    },
    ...includesAll(
      [proposal.title],
      expectations.titleIncludes,
      "title"
    ),
    ...includesAll(
      proposal.ingredients,
      expectations.ingredientIncludes,
      "ingredient"
    ),
    ...includesAll(
      proposal.instructions,
      expectations.instructionIncludes,
      "instruction"
    ),
    ...(expectations.excludedText ?? []).map((text) => ({
      expected: text,
      passed: !originalText.includes(
        text.toLocaleLowerCase("en-US")
      ),
      type: "excluded" as const
    })),
    ...(expectations.absentFields ?? []).map((field) => ({
      expected: field,
      passed: !Object.hasOwn(proposal, field),
      type: "absent" as const
    }))
  ];
  if (shortContextMaximumInputTokens !== undefined) {
    checks.push({
      expected: `input tokens <= ${shortContextMaximumInputTokens}`,
      passed:
        inputTokens !== undefined &&
        inputTokens <= shortContextMaximumInputTokens,
      type: "short-context"
    });
  }

  return {
    checks,
    passed: checks.every((check) => check.passed),
    ...(inputTokens === undefined ? {} : { inputTokens })
  };
}
