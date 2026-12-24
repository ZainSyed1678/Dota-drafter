# Frontend

React 19 and Vite, plain CSS. Pages are in `src/pages/`, shared parts in `src/components/`.

```bash
npm install
npm run dev     # http://localhost:5173, forwards /api to the backend on port 8000
npm test
npm run lint
npm run build
```

`VITE_API_URL` sets the API's address for a deployed build.

`src/findings.json` is written by `scripts/build_findings.py` every week and `src/puzzles.json` by `scripts/build_puzzles.py`; do not edit them by hand. More in the [technical documentation](../DOCUMENTATION.md).
