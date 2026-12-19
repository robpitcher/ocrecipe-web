import type { ChangeEvent } from "react";
import type { RecipeVisibility } from "@ocrecipe/shared";
import {
  removeListRow,
  updateListRow,
  type DraftFieldErrors,
  type DraftFormState
} from "../../drafts/form.js";
import { CloseIcon, PlusIcon } from "../icons.js";
import { Button, TextField } from "../ui/index.js";

interface DraftFormFieldsProps {
  readonly disabled: boolean;
  readonly errors: DraftFieldErrors;
  readonly form: DraftFormState;
  readonly mode?: "draft" | "published";
  readonly onChange: (form: DraftFormState) => void;
}

export function RecipeVisibilityField({
  disabled,
  onChange,
  value
}: {
  readonly disabled: boolean;
  readonly onChange: (visibility: RecipeVisibility) => void;
  readonly value: RecipeVisibility;
}) {
  return (
    <fieldset className="form-section visibility-field" disabled={disabled}>
      <legend className="form-section__kicker">Recipe visibility</legend>
      <div className="form-section__heading">
        <div>
          <h2>Who can see this recipe?</h2>
        </div>
        <p>You can change this later.</p>
      </div>
      <div className="visibility-field__options">
        <label className="visibility-field__option">
          <input
            checked={value === "private"}
            name="recipe-visibility"
            onChange={() => onChange("private")}
            type="radio"
          />
          <span>
            <strong>Private</strong>
            <small>Only you can see the recipe and its image.</small>
          </span>
        </label>
        <label className="visibility-field__option">
          <input
            checked={value === "public"}
            name="recipe-visibility"
            onChange={() => onChange("public")}
            type="radio"
          />
          <span>
            <strong>Public</strong>
            <small>Anyone visiting OCRecipe can see the recipe.</small>
          </span>
        </label>
      </div>
    </fieldset>
  );
}

function ArrayRow({
  ariaLabel,
  error,
  id,
  index,
  onChange,
  onRemove,
  placeholder,
  value
}: {
  readonly ariaLabel: string;
  readonly error: string | undefined;
  readonly id: string;
  readonly index: number;
  readonly onChange: (value: string) => void;
  readonly onRemove: () => void;
  readonly placeholder: string;
  readonly value: string;
}) {
  const errorId = error === undefined ? undefined : `${id}-error`;
  return (
    <div className={`repeat-row${error === undefined ? "" : " repeat-row--error"}`}>
      <span aria-hidden="true" className="repeat-row__number">
        {index + 1}
      </span>
      <div className="repeat-row__input">
        <label className="sr-only" htmlFor={id}>
          {ariaLabel} {index + 1}
        </label>
        <input
          aria-describedby={errorId}
          aria-invalid={error === undefined ? undefined : true}
          id={id}
          maxLength={2_000}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          type="text"
          value={value}
        />
        {error === undefined ? null : (
          <span className="field__error" id={errorId}>
            {error}
          </span>
        )}
      </div>
      <button
        aria-label={`Remove ${ariaLabel.toLowerCase()} ${index + 1}`}
        className="repeat-row__remove"
        onClick={onRemove}
        type="button"
      >
        <CloseIcon />
      </button>
    </div>
  );
}

function arrayError(
  errors: DraftFieldErrors,
  field: "ingredients" | "instructions"
): string | undefined {
  const direct = errors[field];
  if (direct !== undefined) {
    return direct;
  }
  const indexed = Object.entries(errors).find(([path]) =>
    path.startsWith(`${field}.`)
  );
  return indexed?.[1];
}

function TextAreaField({
  error,
  id,
  label,
  maxLength,
  onChange,
  placeholder,
  rows = 4,
  value
}: {
  readonly error?: string | undefined;
  readonly id: string;
  readonly label: string;
  readonly maxLength: number;
  readonly onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  readonly placeholder?: string;
  readonly rows?: number;
  readonly value: string;
}) {
  const errorId = error === undefined ? undefined : `${id}-error`;
  return (
    <div
      className={`field field--textarea${error === undefined ? "" : " field--invalid"}`}
    >
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <textarea
        aria-describedby={errorId}
        aria-invalid={error === undefined ? undefined : true}
        id={id}
        maxLength={maxLength}
        onChange={onChange}
        placeholder={placeholder}
        rows={rows}
        value={value}
      />
      {error === undefined ? null : (
        <p className="field__error" id={errorId}>
          {error}
        </p>
      )}
    </div>
  );
}

export function DraftFormFields({
  disabled,
  errors,
  form,
  mode = "draft",
  onChange
}: DraftFormFieldsProps) {
  const published = mode === "published";
  const update = <Key extends keyof DraftFormState>(
    key: Key,
    value: DraftFormState[Key]
  ) => onChange({ ...form, [key]: value });

  return (
    <fieldset className="draft-form" disabled={disabled}>
      <legend className="sr-only">
        {published
          ? "Published recipe fields"
          : "Current recipe draft fields"}
      </legend>

      <section aria-labelledby="recipe-story-heading" className="form-section">
        <div className="form-section__heading">
          <div>
            <p className="form-section__kicker">
              {published ? "Published recipe" : "Current draft"}
            </p>
            <h2 id="recipe-story-heading">The recipe at a glance</h2>
          </div>
          <p>
            {published
              ? "Edits stay local until you save the recipe."
              : "Edits here stay local until you save or publish."}
          </p>
        </div>
        <TextField
          autoComplete="off"
          error={errors.title}
          label="Recipe title"
          maxLength={200}
          name="title"
          onChange={(event) => update("title", event.target.value)}
          placeholder="Grandma’s tomato soup"
          required
          value={form.title}
        />
        <TextAreaField
          error={errors.description}
          id="draft-description"
          label="Description"
          maxLength={5_000}
          onChange={(event) => update("description", event.target.value)}
          placeholder="A short note about what makes this recipe special."
          rows={4}
          value={form.description}
        />
      </section>

      <section aria-labelledby="ingredients-heading" className="form-section">
        <div className="form-section__heading">
          <div>
            <p className="form-section__kicker">Ingredients</p>
            <h2 id="ingredients-heading">Everything you need</h2>
          </div>
          <p>Include quantity, unit, and useful preparation details.</p>
        </div>
        <div className="repeat-list">
          {form.ingredients.map((ingredient, index) => (
            <ArrayRow
              ariaLabel="Ingredient"
              error={
                index === 0 ? arrayError(errors, "ingredients") : undefined
              }
              id={`ingredient-${index}`}
              index={index}
              key={`ingredient-${index}`}
              onChange={(value) =>
                update(
                  "ingredients",
                  updateListRow(form.ingredients, index, value)
                )
              }
              onRemove={() =>
                update(
                  "ingredients",
                  removeListRow(form.ingredients, index)
                )
              }
              placeholder="2 cups crushed tomatoes"
              value={ingredient}
            />
          ))}
        </div>
        <Button
          icon={<PlusIcon />}
          iconPosition="start"
          onClick={() => update("ingredients", [...form.ingredients, ""])}
          variant="ghost"
        >
          Add ingredient
        </Button>
      </section>

      <section aria-labelledby="instructions-heading" className="form-section">
        <div className="form-section__heading">
          <div>
            <p className="form-section__kicker">Method</p>
            <h2 id="instructions-heading">Step by step</h2>
          </div>
          <p>Keep each step focused on one part of the process.</p>
        </div>
        <div className="repeat-list">
          {form.instructions.map((instruction, index) => (
            <ArrayRow
              ariaLabel="Step"
              error={
                index === 0 ? arrayError(errors, "instructions") : undefined
              }
              id={`instruction-${index}`}
              index={index}
              key={`instruction-${index}`}
              onChange={(value) =>
                update(
                  "instructions",
                  updateListRow(form.instructions, index, value)
                )
              }
              onRemove={() =>
                update(
                  "instructions",
                  removeListRow(form.instructions, index)
                )
              }
              placeholder="Warm the tomatoes over medium heat."
              value={instruction}
            />
          ))}
        </div>
        <Button
          icon={<PlusIcon />}
          iconPosition="start"
          onClick={() => update("instructions", [...form.instructions, ""])}
          variant="ghost"
        >
          Add step
        </Button>
      </section>

      <section aria-labelledby="details-heading" className="form-section">
        <div className="form-section__heading">
          <div>
            <p className="form-section__kicker">Details</p>
            <h2 id="details-heading">Make it easy to find</h2>
          </div>
          <p>Separate categories and tags with commas.</p>
        </div>
        <div className="form-grid form-grid--two">
          <TextField
            error={errors.categories}
            hint="For example: Dinner, Soup"
            label="Categories"
            onChange={(event) => update("categories", event.target.value)}
            placeholder="Dinner, Soup"
            value={form.categories}
          />
          <TextField
            error={errors.tags}
            hint="For example: vegetarian, weeknight"
            label="Tags"
            onChange={(event) => update("tags", event.target.value)}
            placeholder="family favorite, freezer-friendly"
            value={form.tags}
          />
        </div>
        <div className="form-grid form-grid--four">
          <TextField
            error={errors.prepMinutes}
            inputMode="numeric"
            label="Prep minutes"
            max={10_080}
            min={1}
            onChange={(event) => update("prepMinutes", event.target.value)}
            placeholder="15"
            type="number"
            value={form.prepMinutes}
          />
          <TextField
            error={errors.cookMinutes}
            inputMode="numeric"
            label="Cook minutes"
            max={10_080}
            min={1}
            onChange={(event) => update("cookMinutes", event.target.value)}
            placeholder="30"
            type="number"
            value={form.cookMinutes}
          />
          <TextField
            error={errors.totalMinutes}
            inputMode="numeric"
            label="Total minutes"
            max={10_080}
            min={1}
            onChange={(event) => update("totalMinutes", event.target.value)}
            placeholder="45"
            type="number"
            value={form.totalMinutes}
          />
          <TextField
            error={errors.servings}
            inputMode="numeric"
            label="Servings"
            max={10_000}
            min={1}
            onChange={(event) => update("servings", event.target.value)}
            placeholder="4"
            type="number"
            value={form.servings}
          />
        </div>
      </section>

      <section aria-labelledby="notes-heading" className="form-section">
        <div className="form-section__heading">
          <div>
            <p className="form-section__kicker">Notes & source</p>
            <h2 id="notes-heading">Keep the useful context</h2>
          </div>
          <p>Capture substitutions, serving notes, or where the recipe came from.</p>
        </div>
        <TextAreaField
          error={errors.notes}
          id="draft-notes"
          label="Recipe notes"
          maxLength={2_000}
          onChange={(event) => update("notes", event.target.value)}
          placeholder="Best with a spoonful of crème fraîche."
          rows={4}
          value={form.notes}
        />
        <TextField
          autoComplete="off"
          error={errors.source}
          label="Source / credit"
          maxLength={2_000}
          onChange={(event) => update("source", event.target.value)}
          placeholder="From Aunt June’s recipe card"
          value={form.source}
        />
      </section>
    </fieldset>
  );
}
