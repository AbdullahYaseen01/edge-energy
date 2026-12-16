# EDGE Energy

Acquisition desk for mineral, royalty, overriding royalty, and working interests. Week 2 adds a Postgres/PostGIS database on Supabase, Supabase Auth, a typed API, and a Python ingestion service for public Texas and federal data.

**With no environment variables set, the desk still runs exactly as in Week 1**: mock data, auth off. Set `DATABASE_URL` to switch the Map, Market Intelligence, Data Sources, and parts of the Command Center to real data. Set the Supabase URL and anon key to turn on sign-in.

## Architecture

```mermaid
flowchart LR
  subgraph Public sources
    EIA[EIA API v2]
    RRC[Texas RRC bulk files]
    TIGER[Census TIGERweb]
    ATLAS[EIA basins and plays]
    SONRIS[Louisiana SONRIS<br/>blocked]
  end
  subgraph ingestion [Python ingestion]
    C[Connectors<br/>fetch, parse, normalize, load]
    R[Runner<br/>one transaction per run<br/>quality checks]
    S[APScheduler / CLI]
  end
  subgraph Supabase
    DB[(Postgres + PostGIS<br/>RLS, lineage, runs)]
    AUTH[Supabase Auth]
  end
  subgraph Next.js
    MW[Middleware<br/>session check]
    API[Route handlers<br/>zod in and out]
    SVC[server/services]
    LD[lib/data<br/>real or mock]
    UI[Pages and components]
  end
  EIA & RRC & TIGER & ATLAS --> C
  SONRIS -. 403 .-> C
  S --> R --> C --> DB
  UI --> LD --> SVC --> DB
  UI -- TanStack Query --> API --> SVC
  MW --> AUTH
```

## Setup

```bash
npm install
cp .env.example .env.local   # fill in what you have; blank is fine
npm run dev
```

Open http://localhost:3000.

### Database

1. Create a Supabase project. PostGIS is enabled by the first migration.
2. Put the pooled connection string (port 6543) in `DATABASE_URL` and the direct one (port 5432) in `DATABASE_URL_DIRECT`.
3. Run the migrations: `npm run db:migrate`. They create every table, the GIST and lookup indexes, Row Level Security policies, the `county_activity_weekly` materialized view, the MVT tile function, and the default org.

The production project uses the Vercel Supabase integration, which names the variables `POSTGRES_URL` and `POSTGRES_URL_NON_POOLING`. The app, migrations, and ingestion read those when `DATABASE_URL`/`DATABASE_URL_DIRECT` are unset. `vercel env pull .env.local` gets them locally.

After changing `server/db/schema.ts`, run `npm run db:generate` and commit the new file in `drizzle/`.

### Auth

Sign-in is a PIN. `POST /auth/pin` checks `LOGIN_PIN`, then signs the browser in to Supabase as the account in `PIN_LOGIN_EMAIL`/`PIN_LOGIN_PASSWORD`, so every request still carries a normal Supabase session. Five wrong PINs from one IP lock that IP for 15 minutes (`pin_attempts`). There is no email or signup form.

Middleware sends signed-out visitors to `/login` and returns 401 from `/api/*`. It only admits accounts whose `app_metadata.desk_role` is set, which only the service role can write. An account created through Supabase's public signup API therefore gets nothing, and has no membership for RLS either. To add a person, create their user with the service role, set `desk_role`, and insert a `memberships` row.

| Role | Can |
| --- | --- |
| admin | Everything, including writes to org data |
| analyst | Read; comment arrives in Week 3 |
| viewer | Read only |

Roles live in `memberships`. The API checks them in `server/api/handler.ts`, and RLS enforces the same rules for any client that talks to Supabase directly.

## Ingestion

Python 3.11+.

```bash
uv venv .venv && uv pip install --python .venv -e ".[dev]"   # or: python -m venv .venv && pip install -e ".[dev]"
.venv\Scripts\activate                                       # source .venv/bin/activate on macOS/Linux

python -m ingestion seed                      # small real sample from the test fixtures, no network
python -m ingestion run boundaries --backfill # counties, basins, plays
python -m ingestion run eia --backfill        # needs EIA_API_KEY
python -m ingestion run tx_rrc --backfill
python -m ingestion run all --incremental
python -m ingestion status
python -m ingestion schedule                  # APScheduler loop, times in config.yaml
```

Each run writes a row to `ingestion_runs` with counts, errors, and quality checks: row-count deltas, null rates, coordinates outside TX/LA, and duplicate API numbers. Data loads in one transaction, so a failed run leaves the database unchanged. Re-runs upsert on natural keys and skip files whose hash was already loaded.

The geographic scope (counties, parishes, basin and play names) is in `ingestion/config.yaml`. Add a county there and the next run picks it up.

Sources, access methods, and limits: [DATA_SOURCES.md](DATA_SOURCES.md).

### Add a connector or basin

1. Create `ingestion/connectors/<name>/connector.py` with a `BaseConnector` subclass. Implement `fetch` (return `RawFile`s), `parse` (pydantic or dataclass records), `normalize` (canonical rows, using `ingestion/normalize.py` for API numbers, operator names, dates, and statuses), and `load` (upserts with `RETURNING (xmax = 0) AS inserted`). Optionally add `next_cursor` and `quality_checks`.
2. Register it in `ingestion/connectors/__init__.py` and give it a schedule in `config.yaml`.
3. Add parser tests with a small fixture under `ingestion/tests/fixtures/`.
4. For a new basin: add it to `scope.basins` and its counties to `scope.counties` in `config.yaml`, then add the slug to `BasinId` in `types/index.ts` and `BASIN_META` in `lib/constants.ts`.

Operators are matched by regulatory ID, then by normalized name, then by fuzzy match (rapidfuzz). A score of 95 or more merges the name as an alias. A score from 85 to 95 creates a new operator and queues the pair in `entity_match_reviews` for a person to decide.

## API

All endpoints take zod-validated query strings, return JSON, and require a signed-in viewer. Without a database they return 503.

| Endpoint | Notes |
| --- | --- |
| `GET /api/wells` | `basin`, `county` (FIPS), `operator`, `status` (repeatable), `spudFrom`/`spudTo`, `bbox`, `sort`, `order`, `page`, `pageSize` |
| `GET /api/wells/[api]` | Detail with completions, permits, and production |
| `GET /api/permits` | `days` = 30, 90, or 180, plus `basin`, `county`, `operator`, `bbox` |
| `GET /api/operators`, `GET /api/operators/[id]` | Search, well counts, aliases, recent permits |
| `GET /api/production/[entity]` | `well:<api10>` or `lease:<TX-G-06-123456>` |
| `GET /api/market/activity` | Permits per week, county momentum, top operators |
| `GET /api/prices` | `from`, `to`, `interval` = daily or monthly |
| `GET /api/map/tiles/[z]/[x]/[y]` | Wells as Mapbox Vector Tiles (`ST_AsMVT`) |
| `GET /api/map/geojson` | `layer` = wells, permits, laterals, counties, or basins, with `bbox` |
| `GET /api/data-sources`, `GET /api/ingestion-runs` | Source health and run history |

Handlers stay thin. Queries live in `server/services/`.

## Checks

```bash
npm run typecheck && npm run lint && npm test && npm run check:mock
ruff check ingestion && mypy && python -m pytest
TEST_DATABASE_URL=... python -m pytest ingestion/tests/test_idempotent_load.py   # re-run idempotency against a real database
```

## Folder map

| Path | Role |
| --- | --- |
| `app/` | Routes and API route handlers |
| `components/` | Screens and shared pieces. `SourceStamp` shows "Updated …" with the source on real-data widgets. |
| `lib/data/` | The only place pages read data. Uses real services when a database is set, otherwise the mock book. |
| `server/db/` | Drizzle schema and client |
| `server/services/` | SQL and business logic behind the API and `lib/data` |
| `server/api/` | zod schemas and the route wrapper |
| `drizzle/` | Versioned SQL migrations |
| `ingestion/` | Python connectors, runner, CLI, scheduler, tests |
| `mock/` | Seeded generator for data that has no real source yet |

## Mock data that remains

Opportunities, owners, valuations, pipeline, outreach, and agents still come from the seeded world (seed `20261207`, as of 7 Dec 2026), behind `USE_MOCK_OPPORTUNITIES=true`. On the Command Center, those KPIs carry a **Sample** tag when real data is on. People, phones, and emails are fictional.

## Design tokens

See [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).
