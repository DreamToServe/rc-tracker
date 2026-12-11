# Weekly Team Tracker

A weekly sprint tracker served free on GitHub Pages, with GitHub Issues as the backend.

This repo holds **only the app**. No team data lives here. The tasks, comments and weekly
focus notes are issues in the private repo `DreamToServe/rc-tracker-data`, and the page reads
them with each person's own GitHub token.

## How it maps to GitHub

| In the tracker | In `rc-tracker-data` |
|---|---|
| Task | Issue |
| Owner | `owner:<id>` label (plus assignee, once the person's GitHub login is in `config.json`) |
| Priority | `priority:high` / `priority:medium` / `priority:low` label |
| Status | `status:in-progress` / `status:blocked` label; **Done** = issue closed |
| Task note | Issue body |
| Comments | Issue comments |
| Sprint week | Milestone named `Week of YYYY-MM-DD` |
| Weekly focus | Lines in the milestone description: `- **Kris** (kris): …` |
| Removed task | Issue closed as "not planned" (recoverable) |

Theme, background image, text size and view choice are saved per device in the browser
(localStorage + IndexedDB). Nothing about them goes to GitHub.

## Files

- `index.html`: page shell and Content-Security-Policy
- `css/app.css`: all styling, driven by theme variables
- `js/main.js`: app (rendering, sync, editing, settings, sign-in)
- `js/api.js`: small GitHub REST client with ETag caching
- `js/prefs.js`: themes, contrast checks, background image storage
- `js/boot.js`: applies the saved theme before first paint
- `js/config.js`: default data repo and poll interval

No build step: push to `main` and Pages redeploys.

## Run locally

```sh
python -m http.server 8000
# open http://localhost:8000
```
