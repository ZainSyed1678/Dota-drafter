# Method

How the model turns a partial draft into a win chance, and how a new model is tested. The numbers are for model **v2026.12.07**; the [Findings page](https://dota-drafter-rho.vercel.app/findings) shows whichever version is live.

The code: [`backend/app/draft_features.py`](../backend/app/draft_features.py) (features, shared by training and the API), [`ml_pipeline/train.py`](../ml_pipeline/train.py) (training) and [`ml_pipeline/gate.py`](../ml_pipeline/gate.py) (the release test).

## 1. Data and splits

Matches are sorted by match ID, which follows the order they were played. Anything that is not five against five different heroes is dropped.

| Part | What it is | Used for |
| :--- | :--- | :--- |
| Holdout | The newest clean matches on the current patch: 1,000 to 5,000 of them, at most a fifth of the clean ones | The release test only |
| Validation | The newest 10% of the remaining current-patch matches | Early stopping and fitting the combiner |
| Training | Everything older than validation | Hero win rates, pair tables and LightGBM |

"Clean" means ranked All Pick lasting at least 15 minutes. Every table and feature is computed from the training part alone, so no later match affects what the model is tested on.

v2026.12.07 was tested on a separately collected holdout of 3,360 clean matches.

## 2. Weighting old patches

A match on the current patch counts as 1. A match from an older patch counts as 0.1, both in the tables and in LightGBM. Weights of 0.3 and 1.0 failed the release test (see [`reports/experiments.json`](../reports/experiments.json)).

## 3. Win-rate tables

With $W$ and $N$ the weighted wins and games, each hero's win rate is pulled toward 50% by 50 games:

$$\bar P_A = \frac{W_A + 25}{N_A + 50}$$

Pair tables are smoothed by an amount that shrinks as a pair gets more games. With $\tilde N$ the median number of games per pair:

$$k_{AB} = \max\left(2,\ 15\sqrt{\frac{\tilde N}{N_{AB} + \tilde N}}\right)$$

$$\hat P(A \text{ vs } B) = \frac{W_{AB} + k_{AB}\,\bar P_A}{N_{AB} + k_{AB}} \qquad \hat P(A \text{ with } C) = \frac{W_{AC} + 0.5\,k_{AC}}{N_{AC} + k_{AC}}$$

A matchup with few games falls back to hero A's own win rate, and a same-team pair falls back to 50%.

## 4. Partial drafts

Suggestions are needed while a draft is still open, so the model trains on unfinished drafts. Each training match becomes one state: 0 to 10 heroes are revealed at random, most often 4 to 7, and the scored team is Radiant or Dire at random.

LightGBM sees one value per hero (+1 on the scored team, −1 on the other, 0 not revealed) and seven values describing the draft: how many heroes each team has, the difference, the total, both teams' average win rate and the difference between them.

## 5. The combiner

A logistic regression, fitted on validation, joins the counted tables with the LightGBM output:

$$P(\text{win}) = \sigma\left(w_0 + w_M M + w_S S + w_W W + w_P\,\tfrac{n}{10} + w_D D + w_T\,\text{logit}(P_{\text{LGBM}})\right)$$

| Term | Meaning | Weight |
| :--- | :--- | ---: |
| $M$ | Matchups: average of $\hat P(A \text{ vs } B) - \bar P_A$ over all enemy pairs, minus the same from the enemy's side | +2.763 |
| $S$ | Synergy: $\hat P(A \text{ with } C) - 0.5$ over same-team pairs, ours minus theirs, averaged | +2.035 |
| $\text{logit}(P_{\text{LGBM}})$ | The whole-draft model | +0.761 |
| $W$ | Hero strength: difference in average win rate | +0.246 |
| $D$ | Side: +1 Radiant, −1 Dire, 0 unknown | +0.033 |
| $n/10$ | Draft progress | −0.060 |
| $w_0$ | Intercept | +0.016 |

The sum inside $\sigma$ is linear, so a prediction splits exactly into matchups, synergy, hero strength and the whole-draft model. Those are the four parts shown on the site.

## 6. Confidence

The label comes from the width of a 95% interval, not from a fixed number of games. The interval is a Beta posterior with 15 games' worth of prior, based on the fewest games among the pick's pairs with the revealed heroes (or the hero's own games when nothing is revealed).

| Label | Interval width |
| :--- | :--- |
| High | up to 8 points |
| Medium | up to 15 points |
| Low | wider |

A hero with fewer than 1,000 weighted training games is not suggested at all.

## 7. The release test

The new model and the live one predict every holdout match with 1 to 10 heroes revealed, using the same cuts. The new model ships only if, with 5 to 8 heroes revealed:

- its log loss is lower, and the whole 95% interval of the difference is below zero (paired bootstrap, 2,000 resamples of matches, since cuts of one match are correlated);
- its calibration error (ECE) is at most 0.03.

v2026.12.07 passed with a log loss of 0.6810 against 0.6829 (difference −0.0019, interval −0.0035 to −0.0002) and an ECE of 0.021.

## 8. What accuracy to expect

On 100,000 ranked matches played after it was trained, the model names the winner from the full draft 56% of the time, and 64% of the time when it is more than 60% sure. That is measured with [`scripts/build_findings.py`](../scripts/build_findings.py) and recalculated every week. The draft moves win chance by a few points; the game decides the rest.
