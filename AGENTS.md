# cylinder: working in this repo

Instructions for coding agents (and humans). An OpenChamber extension that rotates Claude accounts through cswap, with a 5h and weekly reserve per account and an emergency stop. Overview in [README.md](README.md), layout in [CONTRIBUTING.md](CONTRIBUTING.md).

## Rules

- **Never run `cswap switch` without a number**, not even `cswap switch --help`: it **rotates to the next account** for real. For help, use `cswap help`. Safe reads: `cswap list --json`, `cswap threshold`, `cswap priority`, `cswap auto --once --dry-run --json`.
- **Do not change the active cswap account or its configuration** (`threshold`, `priority`, `config set`) unless the user asks: open OpenChamber sessions use that account.
- Tests and the preview use a **fake cswap** (`CYLINDER_CSWAP`) and a temporary state dir (`CYLINDER_DIR`). They never point at the real cswap or at `~/.local/state/cylinder`.
- Claude tokens live **only** in cswap. The extension never reads credentials and never shows full emails (the UI uses the alias or a masked email).

## Workflow

```bash
npm run verify                     # tsc + tests + build + manifest check (must pass before committing)
node scripts/preview/run.mjs       # panel at http://127.0.0.1:4790 with fake data (--scenario stop|override|...)
node scripts/preview/ui-smoke.mjs  # with the preview running: clicks through the panel and checks the state
node scripts/preview/screenshots.mjs  # regenerates docs/screenshots/*.png (needs Chrome/Chromium)
```

- Source is in `src/`. `panel/`, `service/`, `plugin/` and `status/` are **generated** by `npm run build` and are committed (OpenChamber does not compile extensions).
- Logic lives in `src/core/` (`engine.ts` is pure). The service, plugin and panel only call the core.
- Changed the manifest (`package.json` → `openchamber`)? Run `node scripts/check-package.mjs`: the SDK parser silently drops unknown keys.
- **Changed how the panel or Work Status looks? Regenerate the README screenshots** (`node scripts/preview/screenshots.mjs`) and commit the PNGs together with the change. Look at them before committing.
- Raise `version` in `package.json` when behavior changes (that is how OpenChamber detects an update of a Git-installed extension) and add a line to `CHANGELOG.md`.

## Where things run

- **Service** (`service/main.js`): started by OpenChamber on `127.0.0.1` with a bearer token. It only receives PATH, HOME and locale, not the whole environment.
- **Plugin** (`plugin/index.js`): runs inside the OpenCode engine embedded in OpenChamber (`opencode serve`). It hooks `retry` (switch and retry after a limit error) and `model.request` (refuse Claude requests during an emergency stop).
- **Shared state:** `~/.local/state/cylinder/` (`policy.json`, `state.json`, `plugin.json`, `lock/`).
