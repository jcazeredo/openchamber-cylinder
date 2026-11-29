# Security

## What the extension can touch

- **Runs one command:** `cswap` (declared in the manifest as the only allowed executable). It calls `cswap list --json`, `cswap switch <number>` and `cswap run` (for starting a 5h session).
- **Never reads Claude tokens.** Credentials stay in cswap / the Claude CLI.
- **Never shows full emails.** The UI shows the cswap alias or a masked email.
- **Local service** listens on `127.0.0.1` only, with a bearer token issued by OpenChamber, and receives only `PATH`, `HOME` and locale variables.
- **OpenCode plugin** runs inside OpenCode with full access (OpenChamber asks you to approve it). It only hooks Claude Agent requests: to retry after a limit error on another account and to refuse requests while the emergency stop is on.
- **State** lives in `~/.local/state/cylinder/` (policy, state, plugin heartbeat). No network calls.

## Reporting a vulnerability

Please open a [private security advisory](https://github.com/jcazeredo/openchamber-cylinder/security/advisories/new) instead of a public issue.
