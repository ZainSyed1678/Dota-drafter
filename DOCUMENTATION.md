# Technical documentation

How the parts of Dota 2 Drafter fit together and how to run them. The [README](Readme.md) covers what the site does and its results, [docs/METHOD.md](docs/METHOD.md) the model, and [CHANGELOG.md](CHANGELOG.md) how the project developed.

## 1. Overview

```
OpenDota API ──────────────┐ match being reviewed, item timings
   │ public matches        │
   ▼                       ▼
GitHub Actions          Browser: React site on Vercel
   │  ▲                    │ picks, bans, side
   ▼  │                    ▼
PostgreSQL (Neon)       FastAPI on Render ◄── model from a GitHub release
```

- **Collecting and training** run in GitHub Actions every three days. A model that passes the release test is published as a GitHub release.
- **The API** loads one model into memory and scores drafts. It needs no database to answer `/review` or `/suggest`.
- **The site** fetches match data from OpenDota directly in the browser and sends only the draft to the API.
- Everything runs on free tiers. The API sleeps when idle, so the first request can take 30 seconds or more.

## 2. Frontend (`frontend/`)

React 19 and Vite 8, plain CSS, no UI library.

| Page | Address | Needs the API |
| :--- | :--- | :--- |
| Review | `/`, `/?match=<id>&side=radiant`, `/?player=<account id>` | Yes, except the example replays on the home page |
| Drafter | `/drafter` | Yes |
| Play | `/play` | No: drafts are bundled in `src/puzzles.json` |
| Findings | `/findings` (`/research` still works) | Only for the model report below the findings |

Item timings and vision on a review come from OpenDota's parsed replay (`src/builds.js`). If the match has not been parsed yet, the page asks OpenDota to do it and waits.

`VITE_API_URL` sets the API's address at build time. Without it the site calls `/api`, which Vite forwards to port 8000 in development.

## 3. Backend (`backend/`)

FastAPI on Python 3.11.

| File | Role |
| :--- | :--- |
| `app/draft_features.py` | Model inputs, shared with training so both build the same ones |
| `app/scoring.py` | Suggestions, intervals and confidence |
| `app/review.py` | Win chance after each pick, ranks and alternatives |
| `app/model_loader.py` | Loads a model folder or downloads a release |
| `app/hero_knowledge.py` | Hand-written notes for specific hero pairs |
| `app/routes/` | Endpoints |
| `bot_service.py` | Telegram bot, running inside the API |

The main endpoints and example requests are in the [README](Readme.md#api). The rest are for operation:

| Endpoint | What it does |
| :--- | :--- |
| `GET /model/status` | The loaded model's metadata |
| `GET /database/stats` | Match counts in PostgreSQL |
| `GET /monitoring/drift` | Drift checks |
| `GET /metrics` | Prometheus metrics |
| `POST /model/reload` | Loads another model; needs the `X-Admin-Key` header and is disabled when no key is set |

### Which model is loaded

`MODEL_VERSION` decides:

- not set: the newest folder in `backend/model/`;
- a version such as `v2026.12.07`: that folder, or its GitHub release if it is not on disk;
- `latest`: the newest GitHub release, or the newest folder if GitHub cannot be reached.

Only the default model, `v2026.12.07`, is kept in git.

### Settings

| Variable | Used for |
| :--- | :--- |
| `MODEL_VERSION` | Model to load, as above |
| `DATABASE_URL` | PostgreSQL, for statistics, collection and training |
| `ADMIN_API_KEY` | Allows `/model/reload` |
| `TELEGRAM_TOKEN` | Starts the Telegram bot when the API has a public URL (as on Render) |
| `BOT_LOCAL_POLLING` | Set to `1` in the shell to run the bot on your own machine. Use a separate test bot's token: polling removes the token's webhook, which silences the live bot |
| `CORS_ORIGINS`, `CACHE_SIZE`, `RATE_LIMIT_PER_MINUTE` | API behaviour; defaults are in `app/config.py` |
| `OPENDOTA_API_KEY` | Optional, for collection |

### Telegram bot

- `/suggest pudge, lina`: the five best picks against those heroes, with reasons. Initials, common short names and starts of names work.
- `/status`: the live model, its accuracy, matches collected and the last retrain. Accuracy and counts come from the published `findings.json`, the retrain result from GitHub, so no database is needed. `/stats`, `/health`, `/model` and `/matches` show the same.

Any other message gets the help text.

Telegram delivers messages to `/telegram/webhook`. The API checks every 10 minutes that the webhook is still registered and restores it if not.

## 4. Data and training

`scripts/patch_aware_collector.py` reads OpenDota's public matches and keeps ranked All Pick games of at least 15 minutes, at every rank. Each match is labelled with the patch that was live when it started. See [data/README.md](data/README.md).

`scripts/daily_pipeline.py` runs a full cycle: collect, train on everything in PostgreSQL (`scripts/train_from_psql.py`), then the release test against the live model (`ml_pipeline/gate.py`).

Some scripts in `ml_pipeline/` (`ablation.py`, `evaluate.py`, `harness.py`, `tune_shrinkage.py` and others) are evaluation and experiment tools. The live model does not depend on them.

## 5. Scheduled jobs (`.github/workflows/`)

| Workflow | When | What it does |
| :--- | :--- | :--- |
| `ci.yml` | Pushes to `main` and pull requests that change more than docs | Python lint and tests, site build, Docker builds |
| `daily_retrain.yml` | Every three days | Collects, trains, tests, and publishes only a better model |
| `weekly_findings.yml` | Mondays | Recalculates the Findings numbers and commits them to `main` |
| `keep_alive.yml` | On a schedule | Calls `/health` so the API sleeps less often |

A retraining run that keeps the live model worked as intended: the new model was not clearly better. If the weekly job has too little data or a check fails, it stops and the page keeps its numbers.

GitHub starts scheduled jobs late when it is busy, sometimes by hours.

## 6. Running and testing

Setup is in the [README](Readme.md#running-it-locally). All the checks, of which CI runs the Python ones and the build:

```bash
ruff check backend ml_pipeline tests scripts
mypy backend/app ml_pipeline --ignore-missing-imports
python -m pytest
cd frontend && npm run lint && npm test && npm run build
```

To try training without a database, on the 1,500 sample matches in `tests/fixtures/`:

```bash
python ml_pipeline/train.py --input tests/fixtures/matches_fixture.csv --patch 7.35d --version sample
```

`docker compose up --build` starts the API (port 8000), the site (3000), PostgreSQL, Prometheus, Grafana and Qdrant. The live site does not use Compose.

## 7. Deployment

- **Site:** Vercel deploys every push to `main`.
- **API:** Render builds `backend/`. A commit message containing `[skip render]` does not redeploy it.
- **Model:** published as release `model-<version>` with `model.tar.gz`. The API is asked to reload if `ADMIN_API_KEY` is set as a repository secret; otherwise it can pick the release up when it restarts, depending on `MODEL_VERSION`.
