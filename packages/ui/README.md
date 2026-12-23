# @orphee/ui

The shadcn/ui + BaseUI primitives, the Orphée design tokens, and the product
components both apps render — the score player under `@orphee/ui/score/*` — shared
by the companion (Tauri) and the hub (web) so the two halves of the product
cannot drift apart. Product components take their copy as props; the apps
translate it.

## Using it

```tsx
import { Button } from '@orphee/ui/button';
import { cn } from '@orphee/ui/lib/utils';
```

Each primitive is its own subpath — there is no barrel, because
`alert-dialog` and `dialog` export overlapping names.

In CSS, after the app's own `@import 'tailwindcss'`:

```css
@import '@orphee/ui/theme.css';
```

`theme.css` pulls in `tokens.css` and `base.css` and points shadcn's
semantic slots at the token variables. It deliberately does not import
Tailwind itself.

## Tokens and themes

`src/styles/tokens.json` is the design system's token file and the source of
truth. `src/styles/tokens.css` is generated from it — never edit it by hand:

```sh
pnpm nx run @orphee/ui:tokens        # regenerate tokens.css
pnpm nx run @orphee/ui:tokens:check  # fail if it has drifted (also a unit test)
```

Colours and shadows come in two themes: Dark stage (the default, on `:root`
and `[data-theme="dark"]`) and Daylight (`[data-theme="light"]`). Set
`data-theme` on `<html>`; every utility follows it at runtime. Token names
are exactly those of tokens.json (`--color-bg`, `--space-4`, `--radius-pill`).

`base.css` is hand-written: the focus ring, motion timing (`--beat`,
`--duration-sixteenth`, `--ease-swing`), the `orphee-pulse` and `orphee-meter`
keyframes, the reduced-motion rule and the `.track-<instrument>` classes.

Utilities: shadcn's slots first (`bg-background`, `text-muted-foreground`,
`border-input` …). Roles shadcn has no slot for use the token's own name or
an alias written next to it in theme.css: `text-fg-3`, `bg-brand`
(`--color-accent`), `bg-brand-2` (`--color-accent-2`), `text-diff-added`,
`bg-track` (the colour of the nearest `.track-*` class), `rounded-pill`,
`shadow-lift`.

## Adding a primitive

Run the CLI from this directory, never from an app:

```sh
cd packages/ui && pnpm dlx shadcn@latest add @shadcn/<name>
```

Then rewrite the import it writes at the top of the new file — the package
uses relative imports internally so that each app's own `@/` alias stays
free:

```sh
sed -i '' -e 's#from "@/lib/utils"#from "../../lib/utils"#' \
          -e 's#from "cn"#from "../../lib/utils"#' \
          -e 's#from "@/components/ui/\([a-z-]*\)"#from "./\1"#' \
          src/components/ui/<name>.tsx
```

The second rule is cosmetic, not a correction. Newer registry components import
`cn` from the [`cn`](https://github.com/shadcn-ui/cn) package — shadcn's own
compiled, zero-dependency replacement for `clsx + tailwind-merge` — and the CLI
adds it as a dependency, which is right. `src/lib/utils.ts` re-exports it, so
both spellings resolve to the same function; the rewrite only keeps every
component in this directory importing from one place.

## Fonts

`tokens.css` names the faces (`--font-sans`, `--font-mono`) but ships none. The licensed Bauhaus family is
vendored in the companion (`apps/companion/src/styles/fonts.css`) because it
is licensed for the desktop app, next to Space Mono from `@fontsource`;
the hub substitutes Space Grotesk.
