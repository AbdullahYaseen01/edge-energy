# EDGE Energy

Acquisition desk for mineral, royalty, overriding royalty, and working interests. Week 2 added a Postgres/PostGIS database on Supabase, Supabase Auth, a typed API, and a Python ingestion service for public Texas and federal data. Week 3 adds document agents: upload a deed, lease or probate file, and Claude extracts cited facts while deterministic code builds the chain of title. See [agents/AGENTS.md](agents/AGENTS.md).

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
  DB --> ENG[Valuation engine<br/>python -m engine] --> DB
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
| analyst | Read, upload documents, decide review items, see owner contact data (logged) |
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
| `GET /api/agents`, `POST /api/agents` | Agent stats, queue and spend; admins pause, resume or run an agent |
| `GET /api/documents`, `POST /api/documents` | Document list; analysts upload PDF, PNG, JPEG or TIFF (multipart `file`, 4.4 MB each) |
| `GET /api/documents/[id]` | Pages, cited extractions, agent runs and a 10-minute signed link to the original |
| `GET /api/review`, `POST /api/review` | Open review items; analysts `approve`, `reject` or `edit` with corrected values |

Handlers stay thin. Queries live in `server/services/`.

## Document agents (Week 3)

```bash
python -m agents intake deed.pdf      # or upload on the Review Queue page
python -m agents worker               # needs ANTHROPIC_API_KEY; --once drains the queue and exits
```

Uploads land in the private Supabase Storage bucket `documents` and wait in `agent_jobs`. **Without `ANTHROPIC_API_KEY` nothing is lost:** documents stay queued and the AI Agents page says Claude is not connected. On GitHub, `.github/workflows/agents.yml` runs the worker every 30 minutes once the `ANTHROPIC_API_KEY`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` secrets are set, and runs the checks and mock eval when prompts or agent code change.

Pages that use the agents' tables:

| Page | Shows |
| --- | --- |
| Review Queue (`/review`) | Open items, the document with highlighted citations beside the facts, A/E/R to approve, edit or reject, J/K to move, and the upload button |
| AI Agents (`/agents`) | Real runs, success rates, logs, queue, Claude spend, pause and run |
| Owner Research (`/owners`) | Owners found in documents with tract interests, NRA, aliases and signal evidence, once any exist; until then the sample book |
| Tract (`/tracts/[id]`) | Ownership, documents and audit tabs for one tract, linked from owner profiles |

## Valuation, scoring and contacts (Week 4)

```bash
python -m engine run          # value and score every producing Texas lease; nightly after ingestion
python -m engine backtest     # forecast accuracy report
python -m engine report       # scoring distribution, golden valuations, contact cost
python -m agents contacts run # find and verify owner contacts (mock providers until the client picks paid ones)
```

The engine stores the 2,000 best leases as opportunities. The Command Center, Opportunity Explorer, asset pages (Overview, Production, Valuation), Valuation Studio, Investment Criteria and the Market Intelligence type curves read them. How values and scores are built: [VALUATION.md](VALUATION.md) and [SCORING.md](SCORING.md). Contact rules: [CONTACTS_COMPLIANCE.md](CONTACTS_COMPLIANCE.md). Reports land in `reports/`.

| Route | Does |
| --- | --- |
| `GET/POST /api/criteria` | Read the saved criteria; preview (`dryRun`, analyst) or save a new version and rescore the stored book (admin) |
| `GET/POST /api/scenarios` | List and save named Valuation Studio scenarios per opportunity |

## Checks

```bash
npm run typecheck && npm run lint && npm test && npm run check:mock
ruff check agents ingestion && mypy && python -m pytest
TEST_DATABASE_URL=... python -m pytest agents/tests/test_pipeline_db.py   # full agent pipeline against a real database, rolled back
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
| `agents/` | Document agents: OCR, Claude provider, prompts, title math, job queue, eval gold set |
| `mock/` | Seeded generator for data that has no real source yet |

## Sample data that remains

Pipeline deals, outreach drafts, and owners (until the title agents find real ones) still come from the seeded world (seed `20261207`). Those Command Center KPIs carry a **Sample** tag. People, phones, and emails in it are fictional. With no database, or before the engine's first run, opportunities fall back to the same sample book.

## Design tokens

See [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).
