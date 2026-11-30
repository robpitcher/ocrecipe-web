import {
  publishableRecipeContentSchema,
  recipeEditableContentSchema,
  type PublishableRecipeContent,
  type RecipeVisibility,
  type RecipeEditableContent
} from "@ocrecipe/shared";

export interface DraftFormState {
  readonly categories: string;
  readonly cookMinutes: string;
  readonly description: string;
  readonly ingredients: string[];
  readonly instructions: string[];
  readonly notes: string;
  readonly prepMinutes: string;
  readonly servings: string;
  readonly source: string;
  readonly tags: string;
  readonly title: string;
  readonly totalMinutes: string;
}

export type DraftFieldErrors = Partial<Record<string, string>>;

interface ValidationIssue {
  readonly message: string;
  readonly path: readonly PropertyKey[];
}

export type DraftContentResult =
  | {
      readonly errors: DraftFieldErrors;
      readonly ok: false;
    }
  | {
      readonly content: RecipeEditableContent;
      readonly errors: DraftFieldErrors;
      readonly ok: true;
    };

export type PublishContentResult =
  | {
      readonly errors: DraftFieldErrors;
      readonly ok: false;
    }
  | {
      readonly content: PublishableRecipeContent;
      readonly errors: DraftFieldErrors;
      readonly ok: true;
    };

export function formFromContent(
  content: RecipeEditableContent
): DraftFormState {
  return {
    categories: formatTaxonomyValues(content.categories),
    cookMinutes:
      content.timing?.cookMinutes === undefined
        ? ""
        : String(content.timing.cookMinutes),
    description: content.description ?? "",
    ingredients:
      content.ingredients.length === 0 ? [""] : [...content.ingredients],
    instructions:
      content.instructions.length === 0 ? [""] : [...content.instructions],
    notes: content.notes ?? "",
    prepMinutes:
      content.timing?.prepMinutes === undefined
        ? ""
        : String(content.timing.prepMinutes),
    servings:
      content.servings === undefined ? "" : String(content.servings),
    source: content.source ?? "",
    tags: formatTaxonomyValues(content.tags),
    title: content.title,
    totalMinutes:
      content.timing?.totalMinutes === undefined
        ? ""
        : String(content.timing.totalMinutes)
  };
}

function formatTaxonomyValue(value: string): string {
  return /[",]/u.test(value)
    ? `"${value.replaceAll('"', '""')}"`
    : value;
}

function formatTaxonomyValues(values: readonly string[]): string {
  return values.map(formatTaxonomyValue).join(", ");
}

function taxonomyValues(value: string): string[] {
  const parsed: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index] ?? "";
    if (character === '"') {
      if (quoted && value[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (character === "," && !quoted) {
      const item = current.trim();
      if (item !== "") {
        parsed.push(item);
      }
      current = "";
      continue;
    }
    current += character;
  }
  const item = current.trim();
  if (item !== "") {
    parsed.push(item);
  }
  return [...new Set(parsed)];
}

function rowValues(values: readonly string[]): string[] {
  return values.map((value) => value.trim()).filter(Boolean);
}

function numericValue(value: string): number | undefined {
  if (value.trim() === "") {
    return undefined;
  }
  return Number(value);
}

function contentCandidate(form: DraftFormState): Record<string, unknown> {
  const prepMinutes = numericValue(form.prepMinutes);
  const cookMinutes = numericValue(form.cookMinutes);
  const totalMinutes = numericValue(form.totalMinutes);
  const servings = numericValue(form.servings);
  const timing =
    prepMinutes === undefined &&
    cookMinutes === undefined &&
    totalMinutes === undefined
      ? undefined
      : {
          ...(prepMinutes === undefined ? {} : { prepMinutes }),
          ...(cookMinutes === undefined ? {} : { cookMinutes }),
          ...(totalMinutes === undefined ? {} : { totalMinutes })
        };

  return {
    title: form.title.trim(),
    description: form.description.trim(),
    ingredients: rowValues(form.ingredients),
    instructions: rowValues(form.instructions),
    categories: taxonomyValues(form.categories),
    tags: taxonomyValues(form.tags),
    ...(timing === undefined ? {} : { timing }),
    ...(servings === undefined ? {} : { servings }),
    notes: form.notes.trim(),
    source: form.source.trim()
  };
}

export function fieldErrorsFromIssues(
  issues: readonly ValidationIssue[]
): DraftFieldErrors {
  const errors: DraftFieldErrors = {};
  for (const issue of issues) {
    const parts = issue.path.map(String);
    const path = parts.join(".");
    const parent = parts[0];
    const field =
      path === "timing.prepMinutes"
        ? "prepMinutes"
        : path === "timing.cookMinutes"
          ? "cookMinutes"
          : path === "timing.totalMinutes"
            ? "totalMinutes"
            : parent !== undefined &&
                ["categories", "ingredients", "instructions", "tags"].includes(
                  parent
                )
              ? parent
            : path === ""
              ? "request"
              : path;
    errors[field] ??= issue.message;
  }
  return errors;
}

export function parseDraftContent(
  form: DraftFormState
): DraftContentResult {
  const result = recipeEditableContentSchema.safeParse(contentCandidate(form));
  return result.success
    ? { content: result.data, errors: {}, ok: true }
    : { errors: fieldErrorsFromIssues(result.error.issues), ok: false };
}

export function parsePublishContent(
  form: DraftFormState,
  visibility: RecipeVisibility = "private"
): PublishContentResult {
  const result = publishableRecipeContentSchema.safeParse(
    { ...contentCandidate(form), visibility }
  );
  return result.success
    ? { content: result.data, errors: {}, ok: true }
    : { errors: fieldErrorsFromIssues(result.error.issues), ok: false };
}

export function formFingerprint(form: DraftFormState): string {
  return JSON.stringify(form);
}

export function updateListRow(
  values: readonly string[],
  index: number,
  value: string
): string[] {
  return values.map((current, rowIndex) =>
    rowIndex === index ? value : current
  );
}

export function removeListRow(
  values: readonly string[],
  index: number
): string[] {
  const next = values.filter((_value, rowIndex) => rowIndex !== index);
  return next.length === 0 ? [""] : next;
}
