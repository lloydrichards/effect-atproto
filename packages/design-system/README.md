# Effect × AT Protocol design system

The docs and Effect UI client import the same Tailwind 4 theme. It maps the [Neobrutalism Lime registry style](https://neobrutalism.dev/r/styling/lime.json) to the project's light and dark palettes. The React atoms live in [apps/docs](../../apps/docs/README.md#add-a-ui-component). The client uses the CSS directly.

## Use the theme

See the [shared design guide](../../DESIGN.md) for the visual conventions across the docs, composer and viewer. Change shared values in [theme.css](src/theme.css) first, then update the guide and its [Impeccable previews](../../.impeccable/design.json) together.

Import the theme after Tailwind in the app stylesheet. Let the browser select the light or dark palette.

```css
@import "tailwindcss";
@import "@repo/design-system/theme.css";

html {
  color-scheme: light dark;
}
```

Apply `ds-focus` to the container that owns keyboard navigation. Use native links for navigation and buttons for actions. Add `ds-input` to text inputs, textareas and selects for a flat field with a single focus outline. Use `background: var(--dot-grid) var(--color-paper)` on diagrams and example headers.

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

## Work with registry components

From `apps/docs`, inspect the upstream style and preview a component before adding it.

```sh
bunx shadcn@4.24.1 view https://neobrutalism.dev/r/styling/lime.json
bunx shadcn@4.24.1 add @neo/button --dry-run
```

The shared stylesheet already provides the registry tokens and imports `tw-animate-css`. Installing the style again in the app would duplicate the theme and bring in the upstream Button. Review changes to existing atoms, including dependencies, before applying them.

| Registry utility                            | Shared behavior                                        |
| ------------------------------------------- | ------------------------------------------------------ |
| `bg-main text-main-foreground`              | Lime with dark ink in both schemes                     |
| `bg-secondary-background`, `ring-ring`      | Card surface and keyboard focus color                  |
| `rounded-base`, `font-base`, `font-heading` | Square corners and the registry's 500 and 700 weights  |
| `shadow-shadow`                             | The same hard 4px shadow as `ds-panel` and `ds-button` |

Primary actions and linked panels move into their shadows on hover or press. The registry's `boxShadowX` and `boxShadowY` offsets control both the movement and the shadow. With reduced motion, the shadow disappears while the control stays in place. Keep that feedback when adapting registry components.
