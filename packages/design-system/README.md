# Effect × AT Protocol design system

The docs app and read-only viewer share a Tailwind 4 stylesheet. Each app owns its markup and behavior. The composer keeps its own color palette and rounded panels.

## Use the theme

Import the theme after Tailwind in the app stylesheet. Let the browser select the light or dark palette.

```css
@import "tailwindcss";
@import "@repo/design-system/theme.css";

html {
  color-scheme: light dark;
}
```

Apply `ds-focus` to the container that owns keyboard navigation. Use native links for navigation and buttons for actions.

```html
<main class="ds-focus bg-background text-foreground">
  <h1 class="ds-heading">Effect <span class="ds-mark">×</span> AT Protocol</h1>
  <section class="ds-panel p-6">
    <h2>AppView timeline</h2>
    <button class="ds-button ds-button-primary" type="button">Refresh</button>
    <a class="ds-link" href="#record">Inspect record</a>
  </section>
</main>
```

## Theme reference

The [stylesheet](src/theme.css) defines the color values. For example, `text-primary` and `var(--color-primary)` select the same color.

| Tokens                                       | Use                                              |
| -------------------------------------------- | ------------------------------------------------ |
| `background`, `foreground`, `card`, `border` | Page, text, panels and edges                     |
| `muted-foreground`, `primary`, `focus`       | Secondary text, links and keyboard focus         |
| `paper`                                      | Diagram backgrounds                              |
| `ink`, `marker`, `lavender`, `mint`          | Dark ink on bright accents in both color schemes |

The `ds-panel` class combines `--edge` and `--shadow-panel`. The `ds-button` class uses the smaller `--shadow-button`. Each app controls spacing and font size for its layout.
