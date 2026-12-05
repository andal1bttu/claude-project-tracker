# Claude Project Tracker

A desktop app for Windows and Mac. It shows what one Claude account did in Claude Code across all your computers, plus Claude API usage per app, in an offline dashboard.

## How it works

- **Claude Code:** each session leaves a log in `~/.claude/projects`. On **Update**, the app reads the last 30 days of logs on this computer. It keeps only sessions from the tracked account and writes a summary to `<synced folder>/Claude Project Tracker Data/computers/<id>.json`.
- **Other computers:** they do the same into the same synced folder (Google Drive, OneDrive, Dropbox or iCloud). The dashboard reads every computer's file.
- **API:** with an Admin API key, Update calls Anthropic's Usage and Cost Analytics API (per API key, per model, per day). It saves the result to `api/api-usage-<id>.json`.
- **History:** older sessions stay in the synced folder, so history outlives the 30-day cleanup that Claude Code does.

Nothing leaves your computers except the API usage request to Anthropic. The Admin key is encrypted with the operating system key store and never written to the synced folder.

## Data per session

Folder, project name (last folder name), title, full first prompt, start and end, active minutes (gaps over 15 minutes do not count), prompts sent, tokens (subagents included), main model, git branch, Claude Code version, and the API-price value estimate and lines changed that Claude Code records.

## Develop

```
npm install
npm start        # run the app
npm test         # parser tests
npm run dist     # build an installer for this OS into dist/
```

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
| `src/store.js` | settings and synced-folder files |
| `src/excel.js` | Excel export |
| `renderer/` | dashboard (Plotly charts) |
