import { useEffect, useState } from "react";
import { signInUrl } from "../auth-navigation.js";
import { ArrowRightIcon } from "./icons.js";

const story = {
  idle: "An illustrated handwritten lemon loaf recipe.",
  uploading: "A recipe photo is dragged into the upload area.",
  scanning: "The recipe photo is being scanned.",
  analyzing: "AI is analyzing the recipe photo.",
  transform: "The photo becomes an AI-assisted recipe proposal.",
  review: "The proposal says four eggs; the original says three.",
  corrected: "The egg count is corrected to three.",
  saving: "The reviewed draft is being saved privately.",
  complete: "The reviewed lemon loaf draft is saved privately."
} as const;

type DemoPhase = keyof typeof story;

const timeline: readonly { readonly after: number; readonly phase: DemoPhase }[] = [
  { after: 2_500, phase: "scanning" },
  { after: 5_000, phase: "analyzing" },
  { after: 6_700, phase: "transform" },
  { after: 9_500, phase: "review" },
  { after: 12_200, phase: "corrected" },
  { after: 13_300, phase: "saving" },
  { after: 15_800, phase: "complete" }
];

function DemoPointer({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox="0 0 24 28" strokeLinejoin="round" strokeWidth="1.5">
      <path d="M2 2v21l5-5 4 8 4-2-4-8h8Z" />
    </svg>
  );
}

/**
 * Shows an illustrated photo-to-draft story without making API requests.
 * Reduced motion presents the completed story immediately.
 */
export function RecipePhotoDemo({ canManage }: { readonly canManage: boolean }) {
  const [phase, setPhase] = useState<DemoPhase>("idle");
  const [playback, setPlayback] = useState<{
    readonly id: number;
    readonly reduced: boolean;
  } | null>(null);
  const playing = phase !== "idle" && phase !== "complete";
  const corrected = phase === "corrected" || phase === "saving" || phase === "complete";

  useEffect(() => {
    if (playback === null || playback.reduced) {
      return;
    }

    const timers = timeline.map(({ after, phase: nextPhase }) =>
      window.setTimeout(() => setPhase(nextPhase), after)
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [playback]);

  const playDemo = () => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    setPhase(reduced ? "complete" : "uploading");
    setPlayback((current) => ({ id: (current?.id ?? 0) + 1, reduced }));
  };

  return (
    <aside aria-labelledby="recipe-photo-demo-heading" className="recipe-photo-demo">
      <div className="recipe-photo-demo__header">
        <h2 id="recipe-photo-demo-heading">
          A favorite recipe, ready for its next chapter.
        </h2>
        <button
          aria-controls="recipe-photo-demo-scene"
          className="recipe-photo-demo__play"
          onClick={playDemo}
          type="button"
        >
          {playing ? "Restart demo" : phase === "complete" ? "Play again" : "Play demo"}
        </button>
      </div>

      <div
        className="recipe-photo-demo__scene"
        data-phase={phase}
        id="recipe-photo-demo-scene"
      >
        <div aria-hidden="true" className="recipe-photo-demo__stage" key={playback?.id ?? 0}>
          <div className="recipe-photo-demo__upload">
            <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5">
              <path d="M12 16V4m-4 4 4-4 4 4M4 15v5h16v-5" />
            </svg>
            <strong>Upload your photo</strong>
            <span>Drag it here</span>
          </div>
          <div className="recipe-photo-demo__photo">
            <span className="recipe-photo-demo__photo-label">Your recipe photo</span>
            <div className="recipe-photo-demo__picture">
              <div className="recipe-photo-demo__handwritten">
                <strong>Lemon loaf</strong>
                <span>2 c flour</span>
                <span>3 eggs</span>
                <span>½ c lemon juice</span>
              </div>
            </div>
          </div>
          <DemoPointer className="recipe-photo-demo__upload-pointer" />

          <div className="recipe-photo-demo__analysis">
            <svg fill="none" viewBox="0 0 48 48" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2">
              <rect x="5" y="7" width="38" height="27" rx="4" />
              <path d="M24 34v7m-7 0h14M11 21h7l4-6 4 12 4-6h7" />
            </svg>
            <strong>Analyzing recipe...</strong>
          </div>

          <div className="recipe-photo-demo__draft">
            <span className="recipe-photo-demo__draft-label">Editable draft</span>
            <strong>Lemon loaf</strong>
            <span className="recipe-photo-demo__draft-section">Ingredients</span>
            <span className="recipe-photo-demo__field">2 cups flour</span>
            <span className="recipe-photo-demo__field recipe-photo-demo__egg-field">
              <span className="recipe-photo-demo__quantity">{corrected ? "3" : "4"}</span>
              {" eggs"}
              <DemoPointer className="recipe-photo-demo__edit-pointer" />
            </span>
            <span className="recipe-photo-demo__field">½ cup lemon juice</span>
            <div className="recipe-photo-demo__draft-footer">
              <span className="recipe-photo-demo__draft-note">
                {corrected ? "Egg count corrected" : "Review before saving"}
              </span>
              <span className="recipe-photo-demo__save-button">
                Save draft
                <DemoPointer className="recipe-photo-demo__save-pointer" />
              </span>
            </div>
          </div>

          <div className="recipe-photo-demo__final">
            <span className="recipe-photo-demo__draft-label">Saved privately</span>
            <strong>Lemon loaf</strong>
            <span className="recipe-photo-demo__draft-section">Ingredients</span>
            <span>2 cups flour</span>
            <span>3 eggs</span>
            <span>½ cup lemon juice</span>
            <span className="recipe-photo-demo__draft-note">Reviewed and saved as a draft</span>
          </div>
        </div>
      </div>

      <p className="recipe-photo-demo__caption">
        Illustrated demo. AI prepares a private recipe proposal for you to
        review and edit before saving or publishing.
      </p>
      {phase === "complete" ? (
        <a
          className="button button--primary recipe-photo-demo__action"
          href={canManage ? "/drafts/new" : signInUrl("/drafts/new")}
        >
          Preserve your first recipe
          <ArrowRightIcon />
        </a>
      ) : null}
      <p aria-live="polite" className="sr-only" role="status">
        {story[phase]}
      </p>
    </aside>
  );
}
