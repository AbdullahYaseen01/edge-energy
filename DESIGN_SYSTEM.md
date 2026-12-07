# EDGE Energy design system

Dark mode is the default. Light mode uses the same tokens under `:root`. Tokens live in `styles/tokens.css` and are exposed to Tailwind as `background`, `card`, `primary`, `producing`, `permitted`, `royalty`, `positive`, `risk`, and `pending`.

## Color

| Token | Use |
| --- | --- |
| Indigo night in dark mode, bright coastal pearl in light mode | Page and sidebar. Generated basin and mineral photographs sit behind both, washed back so type stays readable. |
| Aqua `#5EFAE0` to coral `#FF7A4D` | Primary actions, the mark, and the active basin chip. Button text is `#102018` (`.text-brand-ink`). |
| Mint `producing` | Producing wells, strong scores, positive agent state. |
| Orchid `permitted` | Permits and new activity. |
| Sapphire `royalty` | Royalty context and DUC wells. |
| Emerald `positive` | Approved, verified, up-moves. |
| Rose `risk` | Declined, errors, do-not-contact. |
| Gold `pending` | Needs review, medium confidence. |

Do not invent extra hues for status. If a new state appears, map it to one of these.

## Type

- Bricolage Grotesque for UI, via `font-sans`.
- JetBrains Mono for money, API numbers, and decimals, via the `num` class (`font-mono` plus tabular figures).
- Page titles are `text-2xl` to `text-4xl`, `font-semibold`. Section titles are `text-sm font-semibold`. Eyebrows are 11px uppercase with wide tracking, in the coral accent.

## Space and surface

- 8px grid. Page padding is 16px, 24px from `lg`.
- Cards use `surface-card`: 16px radius, translucent fill, 1px border, layered shadow. `lift-card` raises a card on hover.
- Floating map panels use `glass-panel` (translucent fill and backdrop blur).
- Focus is a 2px ring in the brand hue, offset from the control.

## Components

| Piece | Where | Notes |
| --- | --- | --- |
| `KpiCard` | Command Center | Big number, period delta, sparkline, confidence tooltip. |
| `ScoreRing` | Lists, map-adjacent rows | 0–99. Teal from 85, amber from 70, rose below 55. |
| `ConfidenceBadge` | Any AI figure | High / Medium / Low. Tooltip lists sources. |
| `DataTable` | Explorer | Sort, column visibility, selection, virtualized rows. |
| `StatusPill` | Type, stage, verification | Always pairs color with a word. |
| `ChartCard` | Any chart | Title, one-line description, plot. |
| `EmptyState` / `ErrorState` | Filters, route error | Say what happened and offer a next action. |
| `PageHeader` | Every screen | Eyebrow, title, description, actions. |

## Motion

Short opacity and layout shifts only. The criteria preview reorders with a layout animation. The map flies between basins. Respect `prefers-reduced-motion`.

## Confidence

If a figure was produced by an agent or a model, it gets a confidence badge. The tooltip names the source (RRC, SONRIS, clerk image, production feed, valuation case). Aggregates say how they were rolled up.
