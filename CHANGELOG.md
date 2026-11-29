# Changelog

All notable changes to this extension. Versions follow [semver](https://semver.org); OpenChamber offers an update when `version` in `package.json` goes up.

## 0.1.0 — 2026-11-29

First release.

- Rotates Claude accounts through cswap, with a priority order and a 5h and weekly reserve per account.
- Emergency stop when every account is at its reserve, with **Continue anyway** and **Stop again**.
- OpenCode plugin that switches account and retries when Claude replies with a usage-limit error.
- Starts 5h sessions automatically at the times you set.
- Rail panel, Work Status section and a card under Settings → Usage.
