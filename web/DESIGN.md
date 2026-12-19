---
name: OCRecipe
description: A colorful, practical kitchen companion for recipes worth keeping.
colors:
  teal-deep: "#164b4e"
  teal-ink: "#123b3e"
  teal-action: "#176669"
  teal-action-hover: "#105255"
  teal-bright: "#258581"
  citrus: "#c7e66b"
  citrus-pale: "#e4f2ae"
  paper-light: "#f0f5ed"
  surface-light: "#ffffff"
  surface-soft-light: "#e5f0e9"
  surface-inset-light: "#dcebe3"
  text-light: "#234648"
  text-strong-light: "#143d40"
  text-secondary-light: "#456463"
  focus-light: "#176669"
  paper-dark: "#111f20"
  surface-dark: "#192b2d"
  surface-soft-dark: "#203738"
  surface-inset-dark: "#172627"
  text-dark: "#e6f4eb"
  text-strong-dark: "#f4fff5"
  text-secondary-dark: "#bdd2ca"
  focus-dark: "#c7e66b"
  border: "rgb(24 74 75 / 16%)"
  border-dark: "rgb(218 241 231 / 16%)"
typography:
  display:
    fontFamily: "Trebuchet MS, Arial Rounded MT Bold, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.55rem, 5vw, 4.5rem)"
    fontWeight: 800
    lineHeight: 0.99
    letterSpacing: "-0.045em"
  body:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.65
  handwriting:
    fontFamily: "Patrick Hand, Bradley Hand, Segoe Print, cursive"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.68rem"
    fontWeight: 750
    letterSpacing: "0.1em"
rounded:
  sm: "0.4rem"
  md: "0.55rem"
  lg: "0.7rem"
  xl: "0.9rem"
components:
  button-primary:
    backgroundColor: "{colors.teal-action}"
    textColor: "#ffffff"
    rounded: "{rounded.sm}"
    padding: "0.68rem 1rem"
  button-primary-header:
    backgroundColor: "{colors.citrus}"
    textColor: "{colors.teal-ink}"
    rounded: "{rounded.sm}"
    padding: "0.55rem 0.8rem"
  recipe-card:
    backgroundColor: "{colors.surface-light}"
    textColor: "{colors.text-light}"
    rounded: "{rounded.lg}"
---

# Design System: OCRecipe

## Overview

**Creative North Star: "The Working Kitchen Counter"**

OCRecipe should feel like a useful, well-loved cooking companion: easy to scan
with one hand while planning a meal or cooking, and lively enough to make
saved recipes feel inviting. Strong teal, fresh greens, and a distinct citrus
action color create its identity. Clear sans-serif type and direct, compact
controls keep the work in front; the interface avoids generic editorial
layouts and staged luxury food branding.

The light appearance is a fresh, low-glare daytime workspace. Dark mode is a
quiet evening kitchen, with the same teal-and-citrus identity on deep surfaces.
Recipe photography stays in its original color. Uploaded source material and
the current review-before-save workflow remain central.

**Key Characteristics:**

- Recipe-first task layouts with search and Add close to the work.
- Deep teal navigation, bright citrus actions, and fresh green surfaces.
- Approachable sans-serif display and body typography.
- Complete light and dark appearances that follow the system setting.

## Colors

The palette pairs practical deep teal with fresh greens and a high-contrast
citrus action color; color is structural, not a sprinkle of unrelated accents.

### Primary

- **Deep Teal** (`#164b4e`): Primary navigation and inverse surfaces.
- **Teal Action** (`#176669`): Primary actions and links on light surfaces.
- **Citrus** (`#c7e66b`): High-priority actions and active navigation against
  deep teal.

### Secondary

- **Fresh Teal** (`#258581`): Dark-mode primary actions.
- **Citrus Pale** (`#e4f2ae`): Soft citrus surfaces and hover states.

### Neutral

- **Daylight Paper** (`#f0f5ed`): Light page canvas.
- **Raised White** (`#ffffff`): Inputs, cards, and focused work surfaces.
- **Mint Surface** (`#e5f0e9`): Quiet groupings and empty states.
- **Night Paper** (`#111f20`): Dark page canvas.
- **Night Surface** (`#192b2d`): Dark cards and raised controls.
- **Recipe Ink** (`#234648`): Primary light-mode reading text.
- **Soft Border** (`rgb(24 74 75 / 16%)`): Functional separation on light
  surfaces.

**The Citrus-on-Teal Rule.** Use citrus for high-priority actions on deep teal;
use dark teal text on citrus. Do not set white text on citrus.

## Typography

**Display Font:** Trebuchet MS and Arial Rounded MT Bold, with the system
sans-serif stack as the portable fallback.
**Body Font:** The native system UI stack.
**Handwriting Accent:** Patrick Hand, reserved for the illustrated recipe
source in the photo-to-draft demonstration.

**Character:** Rounded, sturdy display lettering feels friendly without the
soft editorial serif look. The native body stack keeps recipe details crisp,
familiar, and readable across devices.

### Hierarchy

- **Display** (800, `clamp(2.55rem, 5vw, 4.5rem)`, 0.99 line-height): Home
  statement and major route titles.
- **Headline** (750–800, `2rem–3.2rem`): Collection and section headings.
- **Title** (700–750, `1.25rem–1.65rem`): Recipe cards and task sections.
- **Body** (400, `1rem`, 1.55–1.75 line-height): Instructions, descriptions,
  and form guidance.
- **Label** (700–800, `0.64rem–0.78rem`, tracked uppercase): Compact state,
  provenance, and category labels.

## Layout

The shell is bounded at 82rem with fluid page padding. The home task area pairs
its existing headline and search with the photo-to-draft demonstration on
wider screens; narrow screens stack the same content without hiding search or
Add. Featured recipes follow the task area. Recipe cards remain
image-first, while details and editing layouts prioritize readable controls.

At 68rem and below, recipe grids move from three columns to two and dense
editing layouts simplify. At 48rem and below, navigation wraps into a second
row and home content stacks. At 38rem and below, recipe cards and form actions
use a single column. Support widths down to 320 CSS pixels.

## Elevation & Depth

Tonal color and functional borders define surfaces. Shadows stay quiet at
rest; cards gain a modest offset shadow on hover, and the home task panel has
one broader ambient layer. Dark mode increases shadow density rather than
adding glow.

### Shadow Vocabulary

- **Card hover:** `0 12px 26px rgb(19 64 63 / 12%)`.
- **Raised task surface:** `0 18px 44px rgb(19 64 63 / 16%)`, reserved for
  functional panels that need separation.

## Shapes

Controls use compact 0.4–0.55rem corners, cards use 0.7rem, and the large home
task panel uses 0.9rem. Borders clarify grouping and control boundaries.
Reserve fully rounded shapes for avatars, compact status indicators, and
purposeful pills.

## Components

### Buttons

Primary buttons use teal with white text on light surfaces. The global Add
action and home search use citrus with dark teal text. Secondary buttons use a
raised surface and a visible outline. Keep targets touch-sized. Use a teal
focus ring (`#176669`) on light surfaces, including the account dropdown,
and citrus on the deep teal header and dark surfaces.

### Recipe Cards

Lead with the recipe image, then category, title, cooking time, description,
and owner details. Use a crisp border and low visual weight; hover is a subtle
lift, not the only indication that a recipe is actionable.

### Inputs

Inputs use raised surfaces, visible borders, and a single focus ring. Keep
labels, validation, and recovery guidance associated with their controls.

### Navigation

The deep teal header is the system's strongest identity surface. The active
route uses a citrus underline as well as readable text. Mobile navigation
remains horizontally reachable and the Add action stays separate.

### Recipe Artwork

Uploaded images retain their original color. Theme-aware illustrations use the
same teal, greens, and citrus colors; handwritten type belongs only to the
illustrated source recipe.

## Do's and Don'ts

### Do

- Keep search, Add, save, and the current task easy to find.
- Let system appearance settings select the full light or dark palette.
- Keep recipe images, reviewed drafts, and source evidence visually distinct.
- Preserve visible focus, error, loading, empty, and success states.

### Don't

- Don't change recipe content, routes, or OCR/draft/publish behavior as visual
  polish.
- Don't use cream-paper serif styling, blurred glass, or decorative gradients
  as the defining visual language.
- Don't use citrus text on light surfaces or white text on citrus controls.
- Don't rely on color alone to communicate selection or status.
