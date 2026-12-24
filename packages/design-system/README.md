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

## Interactive examples

Use the [experiment styles](src/experiment.css) when a reader can change an input and observe the result. The theme imports them for both apps. The [checkpoint replay](../../apps/docs/app/components/checkpoint-replay.tsx) shows how to compose them with the docs `Card` and `Button` atoms. Keep the simulation, event labels and diagram geometry in the app.

| Class                    | Purpose                                                                                                                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ds-experiment`          | Add to a named `ds-panel` or a `Card` with `gap-0 py-0`. The panel width controls the layout.                                                                                                            |
| `ds-experiment-controls` | Place the primary action first and a quiet Reset action last. Keep Pause and Resume on the same button. A single options fieldset moves below the actions on narrow panels.                              |
| `ds-options`             | Group related choices between the actions. Use a named radio group with each native input inside its label.                                                                                              |
| `ds-experiment-board`    | Draw the diagram on dotted paper. Keep positions stable as the reader switches scenarios.                                                                                                                |
| `ds-experiment-compare`  | Put the initial and current values in two `div` elements. Pair each `strong` label with a `samp` value. The current value uses mint. An optional arrow between the two disappears when the values stack. |
| `ds-experiment-result`   | Give the result a short title and a sentence explaining the cause. Keep an atomic `role="status"` mounted around the outcome alone so readers can explore the diagram separately.                        |

Use `ds-optional` for words that can disappear in a narrow column. Keep an accessible name on any button that becomes icon-only. Provide a text explanation for readers without JavaScript.

For a stream, put incoming events above the rule and align each output below its event. A ring marks the chosen starting point. A dashed arrow follows the active step. Keep a missing event’s position empty on the output line. Stop the line where the consumer detects the problem and label that point **Stop**.

In the docs, reuse [ExperimentOptions, ExperimentReset and ExperimentResult](../../apps/docs/app/components/experiment-options.tsx). Before shipping an example, check these cases.

- Activate the same action twice by keyboard. Check focus during loading and after success, failure and reset.
- Inspect the live status after a change. It should explain the result without repeating the request or diagram.
- Try a 320px viewport with 200% text and a short landscape viewport. Check that labels grow, stay with their events and leave every control reachable.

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
