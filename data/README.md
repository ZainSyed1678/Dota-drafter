# Match data

The live system keeps its matches in PostgreSQL. This folder only holds local files, and large ones are ignored by git.

## Collecting

Set `DATABASE_URL` in `.env`, then:

```bash
python scripts/patch_aware_collector.py --max-calls 100 --target 5000
```

- Source: OpenDota's `/api/publicMatches`, newest first, at every rank. The average rank is stored with each match.
- Kept: ranked All Pick, at least 15 minutes, five different heroes per team.
- Each match is labelled with the patch that was live when it started.
- One request every 1.1 seconds, below OpenDota's limit of 60 a minute. `OPENDOTA_API_KEY` is optional.

This writes to whichever database `DATABASE_URL` names. GitHub Actions already does it for the live one every three days.

## Sample data

`tests/fixtures/matches_fixture.csv` holds 1,500 real matches from patch 7.35d. The tests, `make train` and `make eval` use it, so none of them needs a database.
