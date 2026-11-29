# Contributing

Thanks for helping! Issues and pull requests are welcome.

## Setup

```bash
git clone https://github.com/jcazeredo/openchamber-cylinder.git
cd openchamber-cylinder
npm install
npm run verify        # type check + build + tests + manifest check
```

Node.js 22 or newer (tests use `--experimental-strip-types`).

## Layout

| Path | What it is |
|---|---|
| `src/core/` | The logic. `engine.ts` is pure (decide which account to use); `controller.ts` reads cswap, applies decisions and keeps state. |
| `src/service/` | Local service started by OpenChamber (`127.0.0.1`, bearer token). Runs the tick every minute and serves the panel. |
| `src/plugin/` | OpenCode plugin: reacts to limit errors mid-task and enforces the emergency stop. |
| `src/panel/`, `src/status/` | The rail panel and the Work Status section. |
| `panel/`, `service/`, `plugin/`, `status/` | **Generated** by `npm run build`. Commit them: OpenChamber never compiles extensions. |
| `test/` | Node test runner. Uses a fake cswap, never the real one. |
| `scripts/preview/` | The panel with fake data, plus a headless-Chrome smoke test and the README screenshot generator. |

## Preview without touching your accounts

```bash
node scripts/preview/run.mjs                 # http://127.0.0.1:4790, fake cswap, temp state dir
node scripts/preview/ui-smoke.mjs            # with the preview running: clicks through the panel
node scripts/preview/screenshots.mjs         # regenerates docs/screenshots/*.png (needs Chrome/Chromium)
```

## Rules

- **Never run `cswap switch` without a number** (not even `cswap switch --help`): it rotates to the next account for real. Use `cswap help`. The extension only ever calls `cswap switch <integer>`.
- Tests and the preview use a fake cswap (`CYLINDER_CSWAP`) and a temporary state dir (`CYLINDER_DIR`). Keep it that way.
- The extension never reads Claude credentials and never shows full emails.
- If the panel or Work Status looks different, regenerate the README screenshots (`node scripts/preview/screenshots.mjs`) and commit them with the change.
- Raise `version` in `package.json` when behavior changes, and add a line to `CHANGELOG.md`.
- Changed the manifest (`package.json` → `openchamber`)? `node scripts/check-package.mjs` catches keys the SDK would silently drop.
