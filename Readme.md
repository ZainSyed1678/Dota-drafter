# Dota 2 Drafter

Paste a ranked Dota 2 match and see which picks won or lost the draft. A model trained on 1.8 million ranked All Pick matches estimates your team's win chance after every pick, ranks each of your picks against every hero you could have taken instead, and shows its top alternatives with the counted games behind them. There is also a drafting sandbox with live suggestions, and a findings page: what 1.8 million drafts show, and how the model is tested.

**Live site: [dota-drafter-rho.vercel.app](https://dota-drafter-rho.vercel.app)** · [Findings](https://dota-drafter-rho.vercel.app/findings)

![Review of match 9124920727: win chance after each pick, the biggest swing, and the model's top alternatives](docs/img/review.png)

## What it does

**Review** (the home page). Enter a match ID, a match link, or a profile link from Steam, OpenDota, Dotabuff or Stratz. The browser fetches the draft from OpenDota and the API scores it:

- win chance after each of the ten picks, as a table and a step chart, with the biggest swing marked;
- for each of your picks, its rank among all heroes still available at that moment (for example "3 of 119");
- the model's top three choices at that pick, each with how much win chance it would have added and why;
- a replay of the draft, pick by pick;
- every player's item timings, with how often the hero wins when the item comes at that time, and both teams' vision.

Turbo and unranked matches are refused: the model only knows ranked All Pick. Other ranked modes are reviewed with a warning.

**Drafter.** Build a draft by typing hero names, the way the in-game grid search works: start typing anywhere and the grid filters. Enter adds the first match to your team, Shift+Enter to the enemy, Alt+Enter bans it. Suggestions update after every change, by position (Pos 1 to 5) and side when you know it. Switch the panel to **What to ban** for the enemy's best available picks against your team.

**Play.** Beat the model: five real drafts per game, each stopped before one team's last pick. You make the pick, then call who won, and see how both compare with the model and the player. The drafts are taken at random from the release-test holdout (`scripts/build_puzzles.py`), so the model's record in the game is an honest one.

**Findings.** What building the model showed: how much a draft decides, which counters and combos hold up across patches, what the patch did to Radiant's edge, and what more data bought. A GitHub Actions workflow (`.github/workflows/weekly_findings.yml`) recalculates them every Monday from all collected matches with `scripts/build_findings.py`; the two training experiments are fixed records in `reports/experiments.json`. Below them, the data, the model, the release test and the limitations are read live from the model that is serving.

Every explanation is a split of numbers, not written advice. Each suggestion's edge divides into four parts (matchups, synergy, hero strength, and the whole-draft model) and comes with the pairings it rests on, such as "vs Spirit Breaker +3.6 points".

## How the model works

These figures are for model version **v2026.12.07**. The [Findings page](https://dota-drafter-rho.vercel.app/findings) always shows the version that is live.

### Data

1,810,570 public ranked matches collected from OpenDota into PostgreSQL, each tagged with the patch it was played on.

| Split | Matches |
| :--- | ---: |
| Training, patch 7.41 (weight 0.1) | 1,566,262 |
| Training, patch 7.42 | 219,878 |
| Validation | 24,430 |
| Release-test holdout (ranked All Pick 7.42, collected separately) | 3,360 |

Previous-patch matches stay in training at one tenth of the weight of current-patch matches. Weights of 0.3 and 1.0 failed the release test.

### Model

Two parts:

1. **A LightGBM model that reads partial drafts.** During training, heroes are hidden at random, so it learns to predict from any point in the draft, not only from finished drafts.
2. **A logistic combiner** that joins the LightGBM output with counted tables: hero-vs-hero matchups, same-team pair synergy, and each hero's own winrate on the patch.

Because the combiner is linear, every prediction splits exactly into its parts. That split is what the Review and Drafter pages show.

| Part | Learned weight |
| :--- | ---: |
| Matchups | +2.76 |
| Synergy | +2.04 |
| Whole-draft model | +0.76 |
| Hero strength | +0.25 |
| Side (Radiant or Dire, when known) | +0.03 |
| Draft progress | −0.06 |

On the validation set the combined model reaches 54.9% accuracy and ROC AUC 0.566. Draft-only prediction has a low ceiling: the draft sets up the game, and the players decide it.

### The release test

A new model ships only if it beats the live one. Both models predict every holdout match at every point of the draft (1 to 10 heroes revealed). The test looks at mid-draft, 5 to 8 heroes revealed, where a suggestion can still change the outcome, and uses a paired bootstrap over matches for the interval.

| Mid-draft measure | v2026.12.07 | Previous model | Rule | Result |
| :--- | ---: | ---: | :--- | :--- |
| Log loss | 0.6810 | 0.6829 | Difference −0.0019, 95% interval −0.0035 to −0.0002: entirely below zero | Pass |
| Calibration error (ECE) | 0.021 | 0.013 | At most 0.030 | Pass |

The gain is small because a draft decides only a few points of win chance. The new model's calibration error is higher than the old one's but inside the limit.

### Limitations

- The draft moves win chance by a few percentage points. Player skill, lanes and the game itself decide the rest.
- Trained on ranked All Pick. Other modes get a warning; turbo and unranked matches are refused.
- All skill brackets are pooled. A pick that works in high brackets may not work in yours.
- Rare hero pairs have few games behind them; suggestions resting on them are marked low confidence.
- Items, roles played and timings are not inputs. Only the heroes and, when known, the side.
- Old matches are scored with the current patch's model.

## Running it locally

Backend (Python 3.11):

```bash
pip install -r requirements.txt
uvicorn app.main:app --app-dir backend --port 8000
```

The API loads the newest model folder in `backend/model/`. Set `MODEL_VERSION=latest` to download the newest GitHub release instead.

Frontend (Node 20 or later), in a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Vite serves the site on http://localhost:5173 and forwards `/api` to the backend. For a deployed frontend, set `VITE_API_URL` to the API's address.

Tests:

```bash
python -m pytest          # backend and pipeline
cd frontend && npm test   # match input, builds, the game and the Findings page
```

## API

| Endpoint | What it returns |
| :--- | :--- |
| `GET /heroes` | All 128 heroes with Valve IDs, attribute, roles and image links |
| `POST /review` | Win chance after each pick for one side, each pick's rank, and the top alternatives with their breakdowns |
| `POST /suggest` | Ranked suggestions for the next pick, per position, with breakdowns and confidence |
| `GET /model/report` | Data counts, learned weights, validation metrics and the release-test report |
| `GET /health` | Status and the loaded model version |

`POST /review` takes the picks in draft order:

```json
{
  "picks": [{ "hero": 91, "team": "radiant" }, { "hero": 71, "team": "dire" }],
  "bans": [2, 14],
  "side": "radiant",
  "alternatives": 3
}
```

`POST /suggest` takes hero IDs or names:

```json
{ "team": ["Tidehunter", "Lion"], "enemy": ["Pudge", "Lina"], "bans": ["Juggernaut"], "side": "dire" }
```

Interactive documentation is at `/docs` on a running API.

## Retraining

A GitHub Actions workflow (`.github/workflows/daily_retrain.yml`) runs every three days:

1. collects new ranked matches from OpenDota into PostgreSQL;
2. trains a new model on all of them (`scripts/train_from_psql.py`), holding out the newest clean current-patch matches;
3. runs the release test against the live model (`ml_pipeline/gate.py`);
4. only if it passes, publishes the model as a GitHub release (`model-<version>`, asset `model.tar.gz`) and asks the API to reload.

A failed release test publishes nothing, so the live model never gets worse on the test.

## Repository

```
backend/        FastAPI app: routes, scoring, review logic, model loader; model/ holds the bundled model
frontend/       React + Vite site: Review, Drafter, Play and Findings pages
ml_pipeline/    training, partial-draft data, metrics and the release test
scripts/        match collection, training from PostgreSQL, the Findings numbers and the game's drafts
tests/          pytest suite
bot/            older standalone Telegram bot; the live one runs inside the API (backend/bot_service.py)
docs/           the method in detail
```

More detail: [technical documentation](DOCUMENTATION.md), [method](docs/METHOD.md), [changelog](CHANGELOG.md).

## License and Valve notice

Code under the [MIT License](LICENSE). Dota 2, hero names and hero images are trademarks and property of Valve Corporation. This is a fan project, not affiliated with Valve. Match data comes from the [OpenDota API](https://docs.opendota.com/).
