---
name: Effect × AT Protocol
description: Neo-brutalist documentation and read-only viewer
colors:
  background: "light-dark(#f7f5ed, #14141a)"
  foreground: "light-dark(#17151c, #f9f7ee)"
  card: "light-dark(#fffef9, #212129)"
  border: "light-dark(#17151c, #f9f7ee)"
  muted-foreground: "light-dark(#494650, #c4c2ce)"
  primary: "light-dark(#4528aa, #c8b3ff)"
  focus: "light-dark(#4824de, #79f5ed)"
  paper: "light-dark(#f0ebfd, #2c293b)"
  ink: "#16141c"
  marker: "#e1fc57"
  lavender: "#c6a6ff"
  mint: "#65edc4"
typography:
  display:
    fontFamily: "Inter Variable, sans-serif"
    fontSize: "clamp(3.5rem, 7.15vw, 5.6rem)"
    fontWeight: 850
    lineHeight: 0.99
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Inter Variable, sans-serif"
    fontSize: "clamp(2.15rem, 3.6vw, 3.1rem)"
    fontWeight: 810
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  body:
    fontFamily: "Inter Variable, sans-serif"
    fontSize: "1.05rem"
    lineHeight: 1.75
rounded:
  square: "0px"
components:
  button:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.square}"
    padding: "0 0.75rem"
  button-primary:
    backgroundColor: "{colors.marker}"
    textColor: "{colors.ink}"
    rounded: "{rounded.square}"
    padding: "0 0.75rem"
  panel:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.square}"
  mark:
    backgroundColor: "{colors.marker}"
    textColor: "{colors.ink}"
    size: "1.04em"
  active-page:
    backgroundColor: "{colors.marker}"
    textColor: "{colors.ink}"
    padding: "0.35rem 0.625rem"
  search:
    backgroundColor: "{colors.card}"
    padding: "0.5rem 3.5rem 0.5rem 2.75rem"
---

# Design System: Effect × AT Protocol

## Overview

The docs and the read-only viewer share a [Tailwind theme](../../../packages/design-system/src/theme.css). The tilted × and pixel faces connect the homepage to the viewer. Inside articles, the bright accents mark the current page and interactive examples.

- Square panels with solid offset shadows.
- Dark ink on lime, lavender and mint in both themes.
- One reading column with links to nearby sections.

## Colors

The first value in each `light-dark()` pair applies in light mode. The second applies in dark mode. Borders follow the foreground. Use primary purple for links and paper for code headers and callouts. The viewer pairs lavender with Alice and mint with Bob. The homepage uses them for the SDK and stack tutorials.

## Typography

The docs use Inter Variable. The viewer uses the system sans serif. Article headings step down to 1.65rem and 1.28rem. Keep code, commands and record identifiers in monospace.

## Layout

The homepage spans up to 69rem. Tutorial links stack at 55rem and the illustration moves below the heading at 46rem. The docs use a 17.5rem sidebar with a fixed brand and footer. Articles and API modules share a scrollable list. Below 60rem the menu opens in a drawer. The toolbar stays visible while reading. At 80rem and above, the page outline occupies a 13rem right column.

## Elevation & Depth

Panels cast a 5px hard shadow down and right. Buttons and search use 2px. On hover, tutorial links move 3px into the shadow over 150ms. Reduced motion removes the transition.

## Shapes

Shared controls and panels have square corners and 2px borders. The lime × rotates by −7 degrees.

## Components

- The docs use shadcn Button, Input and Card components in [atoms](../app/components/atoms). The viewer uses the same theme through Effect UI.
- Icon controls use a 44px square hit area. Shared buttons use a 44px minimum height. The primary button changes from lime to pale lavender on hover. Disabled buttons use 65% opacity.
- The docs sidebar marks the current page with a lime fill and ink border. The API filter keeps the matching symbols under their module names.
- The feed uses one shared panel. A paper header holds the account, update status and refresh button. Thin rules separate posts.
- Code blocks scroll within the article. Terminal examples keep white text and a lime caption on ink in both themes.

## Do's and Don'ts

- Keep the 3px keyboard focus outline and its 3px offset visible.
- Keep live, sample and stale data distinguishable in text.
- Do not apply the viewer palette to the local composer.
- Do not add an offset shadow to every code block or post.
