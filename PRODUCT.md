# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary: people judging the project as a portfolio piece** (recruiters, engineers, ML reviewers). They arrive without a Dota account or match ID, spend a few minutes, and want to see a working product, then the method behind it. Most of their judgment forms on the Findings page and in the first review they open.
- **Secondary: ranked Dota 2 players** reviewing their own drafts after a game, or testing pick ideas in the Drafter sandbox. They know the game's vocabulary (pos 1–5, counters, lanes, attributes) and the in-game hero picker.

## Product Purpose

A Dota 2 draft analysis tool. It estimates a team's win chance at every point in a draft from 1.81M public matches, shows how each pick moved that chance, and names better alternatives with the evidence behind them. Success: a reviewer understands within a minute that this is a real, rigorously evaluated ML product; a player learns something specific about their draft.

## Positioning

- The model ships only when it beats the live model on a clean holdout of ranked All Pick matches (paired bootstrap CI below zero, mid-draft calibration error ≤ 0.03). Reported numbers lead with mid-draft results.
- Every explanation traces to counted games (matchup and synergy tables) or to a stated model factor. No generated or templated prose about heroes.
- Honest about limits: the draft moves win chance by a few percentage points; the game decides the rest.

## Operating Context

- **Draft review (home):** paste a match ID or a Steam / OpenDota / Dotabuff profile link (remembered in the browser, no login); the browser fetches the match from OpenDota. Ranked games only (lobby type 7); other ranked modes or older patches get a "trained on Ranked All Pick 7.42" notice; unranked and other modes are refused with a reason. Shareable `/?match=<match_id>` links. Item timings and vision from the parsed replay.
- **Drafter (sandbox):** enter enemies, allies and bans; suggestions update live; optional Radiant/Dire side; the panel switches to What to ban.
- **Play:** Beat the model, five real drafts per game from the release-test holdout.
- **Findings:** what the matches show, recalculated weekly; below it data, model, gate results, calibration and limitations from the live model's report.
- **Example replays** on the home page are bundled, so visitors without a match ID see one at once.
- The free Render API sleeps after inactivity (~45 s cold start).

## Capabilities and Constraints

- Backend: FastAPI on Render free tier. `POST /review` (win chance after each pick, top-3 alternatives with factor breakdown and pair evidence), `POST /suggest` (live candidates with win probability, interval, confidence, breakdown), `GET /heroes`, `GET /health`, `GET /model/report`.
- Model: LightGBM on partial drafts plus a logistic combiner over matchup / synergy / hero-winrate tables and side; trained on all matches with patch 7.41 weighted 0.1; current patch 7.42.
- Frontend: React 19 + Vite, rewritten from scratch; hosted on Vercel Hobby. Free tiers only.
- Terminology: "win chance", "pos 1–5", "counters", "synergy", "draft", "ranked All Pick". Breakdown factors: matchups, synergy, hero strength, whole-draft model.
- Hero portraits come from Valve's CDN; footer states "Fan project, not affiliated with Valve".
- Undecided: the product name beyond "Dota 2 Drafter".

## Brand Commitments

- Name for now: Dota 2 Drafter.
- Voice: analytical and neutral. Measured, statistical wording ("estimated", "interval", "games"); community terms only where they are the precise word.
- The owner explicitly rejects "AI slop": no emoji as icons, no decorative glow or gradients, no pseudo-technical copy, no template hero prose.
- Heroes grouped by attribute in Dota's in-game order (Strength, Agility, Intelligence, Universal); pos 1–5 role language.

## Evidence on Hand

- Gate report: `backend/model/v2026.12.07/gate.json` (3,360 clean ranked All Pick matches; mid-draft log loss 0.6810 vs 0.6829, CI [−0.0035, −0.0002], ECE 0.021; per-reveal table) and `metadata.json` (training counts, validation metrics).
- Patch-weight comparison (0 / 0.1 / 0.3 / 1.0) recorded in `reports/experiments.json`; 1.81M matches, 7.41/7.42 relabel at match 9095964789.
- No user testimonials, usage numbers or press exist; never fabricate them.

## Product Principles

1. Evidence before claims: every number shown can be traced to games or the gate report.
2. Show uncertainty honestly; never overstate what a draft decides.
3. Zero-setup first impression: a reviewer sees a full review without an account.
4. Players' mental models first: the in-game picker layout, pos 1–5, team colours.
5. Fast to read: the result first, the method one step deeper.

## Accessibility & Inclusion

WCAG 2.2 AA: text contrast ≥ 4.5:1, every action keyboard-operable with visible focus, labelled controls and headings for screen readers, colour never the only signal (team membership also shown as text), `prefers-reduced-motion` respected.
