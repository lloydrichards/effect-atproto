---
name: Effect × AT Protocol
description: Neobrutalism Lime
colors:
  marker: "#e1fc57"
  ink: "#16141c"
  lavender: "#c6a6ff"
  mint: "#65edc4"
rounded:
  base: "0px"
typography:
  article:
    fontFamily: "Inter Variable, Inter Fallback, sans-serif"
    fontSize: "1.05rem"
    fontWeight: 400
    lineHeight: 1.75
components:
  button-primary:
    backgroundColor: "{colors.marker}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
  button-neutral:
    rounded: "{rounded.base}"
  input:
    rounded: "{rounded.base}"
  panel:
    rounded: "{rounded.base}"
  experiment:
    rounded: "{rounded.base}"
  mark:
    backgroundColor: "{colors.marker}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
---

# Effect × AT Protocol

## Overview

Use the [shared theme](packages/design-system/src/theme.css) in both apps.

- Tilt the lime × between Effect and AT Protocol.
- Keep dots behind diagrams and headers.

## Colors

Use dark ink on lime actions, lavender for Alice and mint for Bob. Label both accounts.

## Typography

Docs use Inter Variable. While it loads, Inter Fallback adjusts local Arial or Liberation Sans to keep line breaks stable. The client uses system sans.

## Layout

Align prose, diagrams and code. Leave more room for API signatures.

## Elevation & Depth

Actions press into hard 4px shadows. With reduced motion, drop the shadow in place.

## Shapes

Use square corners and 2px edges.

## Components

Use [React atoms](apps/docs/app/components/atoms) in docs and shared CSS in Effect UI.

### Interactive examples

Show the outcome before playback. Put the main action, a choice of scenarios and Reset above a dotted diagram. Align inputs with their results. Keep the reader’s selection ring in place while a dashed guide follows the active event. Label skipped and stopped events in words.

Show the original and current values together. Explain why the value changed or stayed the same. Support keyboard input, vertical touch scrolling and reduced motion. See the [shared example styles](packages/design-system/README.md#interactive-examples).

## Do's and Don'ts

- Wrap code at full height.
- Keep focus visible.
- Don't raise inputs.
- Don't duplicate the theme.
