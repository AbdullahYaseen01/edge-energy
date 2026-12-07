# EDGE Energy

Acquisition desk for mineral, royalty, overriding royalty, and working interests. Week 1 is the front end only: realistic mock data, no auth, and no live APIs.

## Setup

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The desk starts in dark mode. Use the sun/moon control or Settings to switch.

Other checks:

```bash
npm run typecheck
npm run lint
npm run check:mock
```

`check:mock` rebuilds the seeded book and confirms offer, value, PV10, and IRR still agree.

## Folder map

| Path | Role |
| --- | --- |
| `app/` | Routes. Server pages call the data layer and pass props down. |
| `components/ui/` | Radix-based primitives (button, dialog, tabs, tooltip, sheet, command). |
| `components/` | Screens and shared pieces: `KpiCard`, `ScoreRing`, `ConfidenceBadge`, `DataTable`, charts, map. |
| `lib/data/` | The only place UI-facing reads happen. Every function returns a Promise. |
| `lib/valuation.ts` | Decline, NPV, IRR, payout. The studio and the mock book share it. |
| `types/` | Entity types. |
| `mock/` | Seeded generator. Not imported by client components. |
| `hooks/` | Small client hooks, starting with `useMounted`. |
| `store/` | Zustand for sidebar, density, pipeline moves, outreach edits, do-not-contact. |
| `styles/tokens.css` | Color tokens for light and dark. |

## How the numbers stay honest

One seeded world (seed `20261207`, as of 7 Dec 2026) builds about 250 opportunities, 600 wells, 180 owners, and 40 pipeline deals. Cash flow comes from an Arps decline. PV10, market value, offer, IRR, and payout are computed from that cash flow, then checked again by `npm run check:mock`.

People, phones, and emails are fictional (`555` numbers, `@mail.test`). Counties, parishes, and basin locations are real geography.

County polygons on the map are schematic extents so the layer reads at a glance. Replace them with surveyed GeoJSON in `lib/geo.ts` without rewriting the map screen. Basemap URLs live in `lib/map/styles.ts`.

## Swap the mock data for APIs

UI components do not import `mock/` or `lib/data` on the client. Server pages and `app/api/search` call `lib/data`.

In Weeks 2–5, change the bodies in `lib/data/index.ts` to `fetch` the real service and return the same types from `types/`. Keep the function names (`getOpportunities`, `getOpportunity`, `getMapData`, `getPipeline`, and the rest). Pages and components stay put.

Client mutations (pipeline drag, outreach approve, do-not-contact) live in `store/workspace-store.ts`. Point those actions at the same API when it exists.

Search already goes through `GET /api/search`, which calls `searchGlobal`.

## Design tokens

See [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).
