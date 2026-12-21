# ShipWeekend — Design tokens

Direction: **workshop paper**. A warm paper canvas, near-black ink, and one confident
accent, *ember* (`#c2410c`), used for primary actions and the wordmark only. Monospace
for small "machine" labels (step numbers, dates). Light theme only.

Tokens live in `src/app/globals.css` (`@theme`, Tailwind 4) and are used as utilities,
e.g. `bg-canvas`, `text-ink-muted`, `border-line-strong`, `bg-accent text-on-accent`,
`rounded-md`, `shadow-card`, `text-display`.

## Colour

| Token | Value | Use |
|---|---|---|
| `canvas` | `#faf8f5` | page background |
| `surface` | `#ffffff` | cards, inputs |
| `sunken` | `#f2eee8` | hover fills, footer, skeletons |
| `ink` | `#1a1714` | body text, headings |
| `ink-muted` | `#57514a` | secondary text, hints |
| `line` | `#e4ded6` | decorative borders (not for controls) |
| `line-strong` | `#8a8279` | control borders (≥ 3:1 non-text contrast) |
| `accent` / `accent-hover` | `#c2410c` / `#9a3412` | primary buttons, accent text |
| `accent-soft` / `accent-ink` | `#ffedd5` / `#9a3412` | accent badges |
| `on-accent` | `#ffffff` | text on accent / danger |
| `focus` | `#1d4ed8` | focus ring (3px outline, 2px offset) |
| `success`, `warning`, `danger` (+ `-soft`) | see CSS | status text on its soft fill |

## Contrast (WCAG 2.x, measured)

| Pair | Ratio |
|---|---|
| `ink` on `canvas` | 16.84:1 |
| `ink-muted` on `canvas` | 7.39:1 |
| `ink-muted` on `sunken` | 6.78:1 |
| `on-accent` on `accent` | 5.18:1 |
| `on-accent` on `accent-hover` | 7.31:1 |
| `accent` on `canvas` (text) | 4.89:1 |
| `accent-ink` on `accent-soft` | 6.38:1 |
| `success` on `success-soft` | 6.49:1 |
| `warning` on `warning-soft` | 6.15:1 |
| `danger` on `danger-soft` | 5.30:1 |
| `danger` on `surface` | 6.47:1 |
| `line-strong` on `surface` (control border) | 3.78:1 |
| `focus` on `canvas` (focus ring) | 6.32:1 |

All text pairs pass AA (4.5:1); `line-strong` and `focus` pass the 3:1 non-text rule.

## Type

System font stacks (`--font-sans`, `--font-mono`): no web-font download. Headings 750
weight with −0.02em tracking. Scale: `xs .75` · `sm .875` · `base 1` · `lg 1.125` ·
`xl 1.375` · `2xl 1.75` rem · `display clamp(2.25rem, 6vw, 3.75rem)`.

## Spacing, radius, shadow

- Spacing base `0.25rem` (Tailwind default scale). Touch targets ≥ 44px (`min-h-11`).
- Radius: `sm .375rem` · `md .625rem` (controls) · `lg 1rem` (cards) · `pill`.
- Shadow: `card` (resting surfaces) · `raised` (featured panels).

## Components (`src/components/ui`)

`Button`, `ButtonLink`, `SubmitButton`, `Input`, `Textarea`, `Select`, `Label`, `Field`,
`Card`, `Badge`, `EmptyState`, `ErrorState`, `Skeleton`, `Pagination`. Import from
`@/components/ui`.
