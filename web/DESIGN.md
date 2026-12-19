---
name: OCRecipe
description: A calm, mobile-first personal recipe ledger with complete light and dark appearances.
colors:
  forest-ink: "#102f27"
  recipe-red: "#b94b31"
  warm-gold: "#efbd68"
  paper-light: "#f5f2e9"
  surface-light: "#fffdf8"
  ink-light: "#20352d"
  paper-dark: "#111b17"
  surface-dark: "#1a2821"
  ink-dark: "#edf4ef"
  danger-dark: "#a84634"
  focus-light: "#ce653e"
  focus-dark: "#ffb57f"
typography:
  display:
    fontFamily: "Iowan Old Style, Palatino Linotype, Palatino, Georgia, serif"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.06em"
  body:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.65
  label:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.68rem"
    fontWeight: 850
    letterSpacing: "0.12em"
rounded:
  sm: "0.75rem"
  md: "0.85rem"
  lg: "1.25rem"
  xl: "1.7rem"
spacing:
  sm: "0.75rem"
  md: "1.25rem"
  lg: "2rem"
  xl: "clamp(3.5rem, 7vw, 5.75rem)"
components:
  button-primary:
    backgroundColor: "{colors.recipe-red}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "0.68rem 1rem"
  button-secondary:
    backgroundColor: "{colors.surface-light}"
    textColor: "{colors.ink-light}"
    rounded: "{rounded.md}"
    padding: "0.68rem 1rem"
  card:
    backgroundColor: "{colors.surface-light}"
    textColor: "{colors.ink-light}"
    rounded: "{rounded.lg}"
---

# Design System: OCRecipe

## Overview

**Creative North Star: "The Kitchen Ledger"**

OCRecipe is a working archive for recipes that already matter. The interface
uses a confident ledger frame, compact archival labels, image-first entries,
and restrained warmth to make the collection feel personal without turning it
into a scrapbook. Search, Add, and the current task stay easier to find than
decoration.

Light and dark are two complete readings of the same system. Light mode feels
like warm paper and deep green ink. Dark mode uses low-glare night paper and
luminous ink rather than inverting the light palette. Uploaded recipe photos
keep their original color in both modes.

**Key Characteristics:**

- Mobile-first search and action hierarchy.
- One semantic token layer shared by every route.
- Archival labels, firm geometry, and restrained display serif type.
- Complete default, hover, focus, active, disabled, selected, loading, error,
  empty, and success states.

## Colors

The palette is anchored by forest ink, warm paper, ledger gold, and one earned
terracotta action color. Status colors are never the only signal; text and icons
carry the meaning as well.

### Primary

- **Forest Ink:** the identity, inverse surfaces, and strongest editorial text.
- **Recipe Red:** the dominant action color for Search, Add, and other
  affirmative commitments.

### Secondary

- **Ledger Gold:** a small emphasis and provenance accent against inverse
  surfaces. It never replaces readable foreground text.

### Neutral

- **Paper Light / Paper Dark:** the canvas in each system appearance.
- **Surface Light / Surface Dark:** cards, fields, dialogs, filters, and
  functional panels.
- **Ink Light / Ink Dark:** primary readable text in the paired appearances.

**The Daylight-to-Night Rule.** Never invert a full page or a recipe image.
Theme surfaces, text, borders, controls, art, focus, and browser chrome as one
coherent system.

## Typography

**Display Font:** Iowan Old Style and Palatino fallbacks, with Georgia as the
portable fallback.
**Body Font:** the native system UI stack.

The display face gives recipe titles and major page statements a durable
personal-archive character. The body stack stays fast, familiar, and readable
on phones. Large headings remain balanced, while operational copy favors a
compact sans-serif rhythm.

### Hierarchy

- **Display:** 500 weight, `clamp(2.65rem, 12vw, 4.6rem)`, compact leading.
  Used for the home statement and route titles.
- **Headline:** display face at `2.15rem` and above, used for section identity.
- **Title:** display face around `1.35rem–2.15rem`, used for cards and task
  sections.
- **Body:** native sans, about `1rem`, with 1.55–1.75 line height and bounded
  reading measures.
- **Label:** 700–850 weight, `0.62rem–0.78rem`, tracked uppercase when it names
  state or provenance.

Component labels and metadata deliberately use optical micro-steps between
these named roles. Those local values respond to dense metadata, not a separate
global headline scale, and should remain documented as component behavior.

**The Task Before Ornament Rule.** A display heading may set the atmosphere, but
it must not push the route's primary control below a reasonable first mobile
screen.

## Layout

The page shell is bounded at `82rem` and uses fluid horizontal padding. Routes
share a two-part rhythm: one compact task header, followed by the useful working
surface. Cards and forms expand to the available width rather than maintaining
desktop proportions on phones.

- At 68rem and below, recipe grids move from three to two columns and editing
  layouts stack.
- At 48rem and below, the global header becomes a compact two-row shell, the
  home artwork yields to the task, and complex layouts collapse vertically.
- Above 48rem, both home experiences use the shell's width: heading and search
  occupy the left column, with the photo-to-draft demo filling the right column.
  On smaller screens, guests retain the story-first order and members retain
  search before the demo.
- At 38rem and below, forms, buttons, filters, facts, and action groups become
  full-width or single-column without horizontal scrolling.
- 320 CSS px is the minimum supported test width.
- Pixel baselines are approved on macOS. Other hosts continue to run structure,
  accessibility, and behavior checks; after deliberate visual review, they can
  opt into generation with `OCRECIPE_APPROVE_VISUAL_BASELINES=1` and
  `--update-snapshots`.

## Elevation & Depth

Surfaces use tonal separation and hairline borders by default. Shadows are
structural: cards have a low diffuse ambient shadow, primary task panels have a
single stronger layer, and hover depth stays modest. Dark mode reduces light
glow and increases shadow density against dark paper.

### Shadow Vocabulary

- **Ambient low:** `0 5px 18px rgb(25 49 40 / 7%)` for cards and small panels.
- **Task panel:** `0 20px 56px rgb(20 49 39 / 14%)` for the home, collection,
  detail, and upload guide.

## Shapes

Corners are firm rather than soft: `0.75rem` for small controls, `0.85rem` for
fields and buttons, `1.25rem` for cards, and `1.7rem` for primary task panels.
Pills are reserved for provenance, status, categories, counts, and compact
image actions.

Circular avatars, media chips, focus indicators, and fully rounded controls are
intentional component-local geometry rather than additions to the global corner
scale.

**The Functional Border Rule.** Use a border to clarify interaction or group
meaning, never to decorate an otherwise complete rectangle.

## Components

### Buttons

- **Shape:** compact `0.85rem` corners and at least a 44px touch target.
- **Primary:** Recipe Red with white text and a darker hover state.
- **Secondary:** raised surface, strong outline, and a subtle tonal hover.
- **Ghost:** text-forward, with a paired muted surface on hover.
- **Focus:** a visible 3px Focus Red/Gold ring; reduced motion removes travel
  rather than the state signal.

### Chips

Category, tag, status, and active-filter chips use text plus surface and border
changes. Selected filters have a solid Forest Ink treatment, while removable
filters use the error/provenance family so selection is not communicated by
color alone.

### Cards / Containers

Recipe and draft cards lead with imagery, then title and scan metadata, then
provenance. They use `1.25rem` corners, a raised surface, one low shadow, and a
visible focus path on the title link.

### Inputs / Fields

Fields use a strong visible outline, raised surface, native input semantics,
and one focus ring. Error, hint, and required text remains outside the control
and is explicitly associated with it.

### Navigation

Desktop navigation is centered and understated, while the mobile form keeps
three predictable destinations and a separate Add action. The active route
uses color plus a bottom rule, not color alone.

### Recipe artwork

Recipe photos are always displayed in their original color. Only fallback
illustrations and their surrounding frames adapt to the active appearance.

## Do's and Don'ts

### Do

- **Do** let OS appearance selection update the entire system automatically.
- **Do** put search, Add, resume, or save near the task's main reading path.
- **Do** keep the same semantic role in both appearances.
- **Do** preserve original recipe images and use theme-aware placeholders.
- **Do** validate 320px, 375px, 768px, and 1440px layouts.

### Don't

- **Don't** change product copy, routes, or OCR/draft/publish behavior as visual
  polish.
- **Don't** add a manual theme toggle without a separate product decision.
- **Don't** introduce a route-local color that has no semantic role.
- **Don't** use motion, blur, or shadows to carry state when text and contrast
  can do it more reliably.
- **Don't** claim dark-mode accessibility from one screenshot or from
  automation alone.
