# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

OCRecipe supports people browsing, creating, and managing recipes, primarily on
mobile devices, with tablet and desktop access as well. Anyone can view public
recipes; authenticated users can upload recipe photos and create and edit their
own recipes.

## Product Purpose

OCRecipe preserves trusted recipes, extracts editable text from recipe photos,
and supports a deliberate review-before-publish workflow. It provides a recipe
library with private and public visibility choices.

## Positioning

Unlike a generic recipe search or generation product, OCRecipe starts with real
personal recipe evidence, proposes an AI-generated editable draft, and requires
an
explicit review and publish step before a recipe enters the shared collection.

## Operating Context

Users add handwritten or photographed recipes, review AI proposals, manage
private drafts, and browse, search, read, edit, and publish recipes in everyday
meal-planning and cooking contexts. Mobile access is the primary experience;
tablet and desktop are supporting contexts.

## Capabilities and Constraints

- Public recipes can be read without signing in; private recipes, drafts, and
  recipe mutations are owner-only.
- Private drafts and explicit publishing are preserved.
- The AI output remains a proposal and never silently publishes or overwrites edits.
- The redesign changes appearance only; current UX behavior and capabilities
  remain intact.
- All redesign work remains local to the repository and local preview tools. Do
  not deploy or push the redesign to Azure as part of this work.
- A dark appearance with automatic system-color-scheme detection is required.
- Responsive and accessibility decisions must not rely on a small test group.

## Brand Commitments

Keep the OCRecipe name and the existing product truth. The user did not request
copy, workflow, or information-architecture changes as part of this redesign.
The user selected a practical, colorful kitchen-companion direction: favor
distinctive teal and citrus colors, approachable sans-serif typography, and a
useful recipe-first layout over generic editorial styling.

## Evidence on Hand

- Repository architecture and capabilities are documented in `README.md`.
- Existing UI and component behavior are implemented under `web/src/`.
- Automated web and accessibility checks exist in `web/e2e/accessibility.spec.ts`.
- Issue #7, "Redesign UI," establishes the redesign request but contains no
  detailed acceptance criteria beyond the confirmed direction in this record.

## Product Principles

- Preserve the trusted recipe rather than embellishing or inventing it.
- Make finding and reviewing recipes effortless on a phone.
- Keep the interface calm, personal, and familiar.
- Treat light and dark appearances as one coherent system.
- Preserve deliberate control over AI proposals, drafts, publishing, and ownership.

## Accessibility & Inclusion

Target WCAG 2.2 AA for the redesigned web experience. Validate keyboard access,
focus visibility, screen-reader semantics, color contrast in both appearances,
reduced-motion behavior, and forced-colors compatibility.
