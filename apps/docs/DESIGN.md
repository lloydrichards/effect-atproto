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
  section:
    fontFamily: "Inter Variable, sans-serif"
    fontSize: "1.65rem"
  title:
    fontFamily: "Inter Variable, sans-serif"
    fontSize: "1.25rem"
  brand:
    fontFamily: "Inter Variable, sans-serif"
    fontSize: "1.125rem"
  base:
    fontFamily: "Inter Variable, sans-serif"
    fontSize: "1rem"
  label:
    fontFamily: "Inter Variable, sans-serif"
    fontSize: "0.9375rem"
  supporting:
    fontFamily: "Inter Variable, sans-serif"
    fontSize: "0.875rem"
  meta:
    fontFamily: "Inter Variable, sans-serif"
    fontSize: "0.8125rem"
  group:
    fontFamily: "Inter Variable, sans-serif"
    fontSize: "0.75rem"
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

<!-- impeccable:design-map -->

Name: Effect × AT Protocol

Colors: primary: primary light-dark(#4528aa, #c8b3ff); secondary: marker #e1fc57; tertiary: lavender #c6a6ff; neutral: background light-dark(#f7f5ed, #14141a) (+8 more in the sidecar)

Fonts: Inter Variable

Type sizes: display clamp(3.5rem, 7.15vw, 5.6rem), headline clamp(2.15rem, 3.6vw, 3.1rem), body 1.05rem, section 1.65rem, title 1.25rem, brand 1.125rem, base 1rem, label 0.9375rem, supporting 0.875rem, meta 0.8125rem, group 0.75rem

Radius: square 0px

Don't:

- Do not apply the viewer palette to the local composer.
- Do not add an offset shadow to every code block or post.

Components (6): Button, Primary button, Tutorial link, Multiplication sign, Current page, API search

[Full design guide](.impeccable/design-full.md)
