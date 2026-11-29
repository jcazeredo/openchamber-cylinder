<div align="center">

<img src="icon.svg" width="64" height="64" alt="">

# Cylinder for OpenChamber

**Rotate several Claude subscriptions in [OpenChamber](https://openchamber.dev), keep a reserve on each one, and stop before you burn it.**

[![CI](https://github.com/jcazeredo/openchamber-cylinder/actions/workflows/ci.yml/badge.svg)](https://github.com/jcazeredo/openchamber-cylinder/actions/workflows/ci.yml)
![OpenChamber ≥ 2.7](https://img.shields.io/badge/OpenChamber-%E2%89%A5%202.7-6366f1)
![macOS · Linux](https://img.shields.io/badge/platform-macOS%20%C2%B7%20Linux-lightgrey)
[![MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

<img src="docs/screenshots/panel.png" width="720" alt="The Cylinder panel: three Claude accounts with their 5h and weekly usage">

</div>

---

You have more than one Claude plan (work and personal, a spare one…) and switch between them with [cswap](https://github.com/realiti4/claude-swap). This extension watches each account's **5-hour session limit** and **weekly limit**, and switches to the next account **before** the current one runs out, in the order you choose. It leaves the percentage you reserve untouched, and if every account reaches its reserve while a task keeps running with nobody at the computer, it **stops Claude sessions** instead of using up what you kept aside.

## Features

- **Per-account reserve.** For example: "keep 20% of this account's week for me". Automatic switching moves on when an account reaches 100% minus its reserve.
- **Priority order.** Higher priority goes first. Ties are broken by the weekly reset, the 5h reset or the lowest usage. Once the preferred account has room again, it can switch back to it.
- **Emergency stop.** When every account is at its reserve, Claude requests are refused and running sessions are interrupted. From the panel you can choose **Continue anyway** (until the next reset) or **Stop again**, and pick whether it resumes on its own or waits for you to tap Resume.
- **Switches mid-task.** When Claude replies with a usage-limit error, the OpenCode plugin switches account and retries the step without waiting for the next check.
- **Starts 5h sessions automatically.** A 5h session only starts counting at the first message. A tiny message at the times you set (for example 06:00) starts it early, so it also resets early.
- **Manual pick.** The **Use** button switches right away and keeps that account for a while, even past its reserve.
- **Everywhere OpenChamber is.** You get a rail panel (also on mobile), a compact **Work Status** section and a card under **Settings → Usage**.
- **Hands off your tokens.** Credentials stay in cswap. The extension never reads them and never shows full emails.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/rules.png" alt="Account rules: priority, 5h reserve and weekly reserve per account"></td>
<td width="50%"><img src="docs/screenshots/stop.png" alt="Emergency stop: Claude sessions are stopped, with Continue anyway"></td>
</tr>
<tr>
<td align="center"><sub>Priority and reserve per account</sub></td>
<td align="center"><sub>Emergency stop</sub></td>
</tr>
<tr>
<td colspan="2" align="center"><img src="docs/screenshots/work-status.png" width="360" alt="Work Status section: 5h and weekly usage per account"><br><sub>Work Status section</sub></td>
</tr>
</table>

## Requirements

- **OpenChamber 2.7 or newer**, with the **Claude Agent** provider (it uses the Claude CLI's active account).
- **[Claude Code](https://docs.claude.com/en/docs/claude-code/overview)** installed and logged in, on the same machine as the OpenChamber server.
- **[cswap](https://github.com/realiti4/claude-swap)** (Python 3.12+), on that same machine. It stores your Claude logins and does the switching; Cylinder decides when.
- macOS or Linux. Windows has not been tested.

## Install

### 1. Install cswap (once)

```bash
uv tool install claude-swap     # or: pipx install claude-swap
cswap help                      # checks that it is on your PATH
```

### 2. Add your Claude accounts to cswap

Log in to Claude Code with your first account, then save it. Repeat for each account:

```bash
claude                          # log in with account 1 (/login), then exit
cswap add --alias work          # saves it ("--alias" is optional)

claude                          # log in with account 2 (do not /logout first)
cswap add --alias personal

cswap list                      # every account with its 5h and weekly usage
```

Cylinder shows the alias when there is one, otherwise a masked email. To keep an account out of rotation, run `cswap disable <n>`; Cylinder hides it.

The basics are all you need. [cswap's README](https://github.com/realiti4/claude-swap#readme) covers the rest (tokens that expired, removing accounts, the terminal dashboard).

> **Do not run `cswap auto` at the same time.** It is cswap's own automatic switching, and it would fight Cylinder. And a bare `cswap switch` (no number) rotates to the next account for real.

### 3. Install Cylinder in OpenChamber

1. In OpenChamber, open **Settings → Extensions → Add** and paste:
   ```
   https://github.com/jcazeredo/openchamber-cylinder
   ```
2. Approve what it asks for: a **local service** that runs `cswap`, a **usage card**, and an **OpenCode plugin**.
3. Open the **Cylinder** panel. Set a reserve and a priority for each account, then turn on **Automatic switching** (it starts off).

OpenChamber offers an update when a new version is pushed. To pin a version, add `#v0.1.0` (or any tag) to the URL. If the panel says the plugin has not run yet, restart OpenCode.

> **Enterprise mode:** add the repository URL to `allowedExtensions` first.

## How it works

```
Cylinder panel · Work Status · Usage card
        │
        ▼
Local service (127.0.0.1) ── cswap list --json · cswap switch <n>
        │   ~/.local/state/cylinder/  (policy.json, state.json)
        ▼
OpenCode plugin ── retry hook: switch and retry after a limit error
                └─ model.request hook: refuse Claude requests during an emergency stop
```

Every minute the service reads usage from cswap. If automatic switching is on, it applies the rules below. The service and the plugin share one engine ([`src/core/engine.ts`](src/core/engine.ts)) and one lock, so they never switch at the same time.

| Situation | What happens |
|---|---|
| The active account is below its reserve line on both 5h and week | Nothing. If a higher-priority account has room, it switches back to it (optional, after the pause between switches). |
| The active account reaches its 5h **or** weekly reserve | Switches to the best candidate: highest priority first, then the tie-break. The candidate must be at least the *switch margin* below its own line. |
| The active account hits 100%, or Claude refuses with a limit error | The same switch, without waiting out the pause. |
| No candidate is left and the active account is at its reserve | **Emergency stop** (on by default). With the stop turned off, it stays put and logs "Nowhere to go". |
| You tap **Use** on an account | It stays on that account for the manual-pick time, even past the reserve, until the limit is actually hit. |
| An account's usage can't be read | It is never picked. The panel shows the last known reading, marked as such. |

## Settings

| Setting | Default |
|---|---|
| Automatic switching | Off |
| Reserve (5h / week) | 0% / 0% per account |
| Priority | 0 (−100 to 100) |
| Tie-break | The weekly reset that comes first |
| Go back to a higher-priority account | On |
| Keep a manual pick for | 60 min |
| Check usage every / pause between switches | 60 s / 300 s |
| Switch margin | 5 points |
| Emergency stop | On, resumes when an account has room |
| Start 5h sessions automatically | Off (06:00, `haiku`, 07:00–23:00) |

## Privacy and safety

- The only command it runs is `cswap` (declared in the manifest).
- No network calls. No telemetry. State stays in `~/.local/state/cylinder/`.
- It only ever calls `cswap switch <number>`. A bare `cswap switch` would rotate accounts for real, and a test guards against it.

More in [SECURITY.md](SECURITY.md).

## Known limitations

- On macOS, Claude Code can take about 30 s to pick up the new account (Keychain cache), so the plugin waits 35 s before it retries a step. On Linux it waits 3 s.
- The emergency stop relies on OpenCode's `model.request` hook refusing the call, with `session.interrupt` as a second guard. Both are recent APIs, so if you see a request get through while stopped, please [open an issue](https://github.com/jcazeredo/openchamber-cylinder/issues).
- If the OpenChamber desktop app starts the service without `~/.local/bin` on `PATH`, the service also looks in `~/.local/bin/cswap` and `/opt/homebrew/bin/cswap`. Otherwise, set `CYLINDER_CSWAP`.

## Development

```bash
npm install
npm run verify                     # type check + build + tests + manifest check
node scripts/preview/run.mjs       # the panel at http://127.0.0.1:4790 with a fake cswap
node scripts/preview/ui-smoke.mjs  # with the preview running: clicks through the panel
node scripts/preview/screenshots.mjs  # regenerates docs/screenshots/*.png
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the layout and the rules (built files are committed, and tests never touch your real cswap). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Contributing

This is a small open-source project and contributions are very welcome: bug reports, ideas, docs, translations or code. Open an [issue](https://github.com/jcazeredo/openchamber-cylinder/issues) to talk about a change, or send a pull request directly for small fixes. If you use the extension and something feels confusing, that counts as a bug too.

## Built on

| Project | Role |
|---|---|
| [OpenChamber](https://openchamber.dev) | The host app. Provides the extension SDK (`@openchamber/sdk`), the rail panel, Work Status and the Usage card. |
| [OpenCode](https://opencode.ai) | The agent engine inside OpenChamber. The extension's plugin hooks into its `retry` and `model.request` events. |
| [cswap (claude-swap)](https://github.com/realiti4/claude-swap) | Stores your Claude accounts and switches between them. This extension only reads `cswap list --json` and calls `cswap switch <n>` / `cswap run`. |
| [Claude Code](https://docs.anthropic.com/en/docs/claude-code) | The Claude CLI behind OpenChamber's Claude Agent provider. It uses whichever account cswap made active. |

Development dependencies: TypeScript, esbuild and `@types/node`. There are no runtime dependencies beyond the OpenChamber SDK.

## License

[MIT](LICENSE) © Julio Cesar de Azeredo. This project is not affiliated with Anthropic, OpenChamber or cswap.
