# Claude Project Tracker

A desktop app for Windows and Mac. It shows what one Claude account did in Claude Code across all your computers, plus Claude API usage per app, in an offline dashboard.

## How it works

- **Claude Code:** each session leaves a log in `~/.claude/projects`. On **Update**, the app reads the last 30 days of logs on this computer. It keeps only sessions from the tracked account and writes a summary to `<synced folder>/Claude Project Tracker Data/computers/<id>.json`.
- **Other computers:** they do the same into the same synced folder (Google Drive, OneDrive, Dropbox or iCloud). The dashboard reads every computer's file.
- **API:** with an Admin API key, Update calls Anthropic's Usage and Cost Analytics API (per API key, per model, per day). It saves the result to `api/api-usage-<id>.json`.
- **History:** older sessions stay in the synced folder, so history outlives the 30-day cleanup that Claude Code does.

- **Colors and View by:** the dashboard groups its charts by project or by computer (the **View by** switch). The **Colors** panel sets a color per project and per computer. Colors are saved to `colors.json` in the synced folder, so every computer matches. Each chart keeps the 7 busiest names in their own color and folds the rest into gray "Other".
- **Tray:** a tray icon (menu bar on Mac) opens the dashboard or runs Update.

Nothing leaves your computers except the API usage request to Anthropic. The Admin key is encrypted with the operating system key store and never written to the synced folder.

## Data per session

Folder, project name (last folder name), title, full first prompt, start and end, active minutes (gaps over 15 minutes do not count), prompts sent, tokens (subagents included), main model, git branch, Claude Code version, and the API-price value estimate and lines changed that Claude Code records.

## Develop

```
npm install
npm start        # run the app
npm test         # collector and store tests
npm run dist     # build an installer for this OS into dist/
```

If `npm start` says Electron failed to install, run `node node_modules/electron/install.js`.

### Screenshots without touching real settings

`main.js` reads these environment variables:

| Variable | Effect |
|---|---|
| `TRACKER_USER_DATA` | use this folder for settings instead of the real one |
| `TRACKER_SNAPSHOT` | save a full-page PNG to this path, then quit |
| `TRACKER_SETUP_SNAPSHOT` | same, but with the setup screen open |
| `TRACKER_JS` | run this JavaScript in the page before the snapshot |

`node tools/mkdemo.js <scratch folder>` builds a scratch settings folder and synced folder with a fake "MacBook Air" and fake API data. It deletes that folder first. Point `TRACKER_USER_DATA` at `<scratch folder>/userdata`, then press Update in the app (or run `TRACKER_JS="runUpdate()"`) to add this computer's real sessions.

### Release

Bump `version` in `package.json`, commit, `git tag -a vX.Y.Z -m "..."`, push `main` and the tag.

Pushing a `v*` tag makes GitHub Actions build the Windows `.exe` and Mac `.dmg`. It attaches both to a release.

The installers are not code-signed, so each system warns on first open:
- **Windows:** "Windows protected your PC". Click **More info**, then **Run anyway**.
- **Mac:** System Settings, Privacy & Security, **Open Anyway**. If macOS says the app is damaged, run `xattr -cr "/Applications/Claude Project Tracker.app"` in Terminal.

## Files

| Path | Role |
|---|---|
| `main.js` | window, Update, exports, settings |
| `src/collector.js` | reads Claude Code logs |
| `src/api.js` | Admin API usage and cost |
| `src/store.js` | settings and synced-folder files, including `colors.json` |
| `src/excel.js` | Excel export |
| `renderer/` | dashboard (Plotly charts), View by switch, Colors panel, `logo.svg` |
| `assets/` | window and tray icons |
| `build/icon.png` | installer and app icon (1024 px) |
| `tools/mkdemo.js` | fake data for screenshots |
| `test/` | `node --test` tests |
