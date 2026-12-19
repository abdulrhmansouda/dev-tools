# Dev Tools

Small apps for your daily development work, all running on your own machine from one tiny Python server: read a repo's docs, review a branch, draw diagrams, design agent workflows, start / stop your projects, and keep notebooks.

**The idea**

- **One home page** of app icons (like a phone's home screen or Odoo's main menu), grouped by what they're for: Read & review, Design & think, Run. Each app does one job well and lives on its own in `apps/<id>/`.
- **One active repo** for every app, picked in the repo switcher; git worktrees show up under their repo.
- **Local and private**: no install (Python 3 stdlib only), no account, no cloud. Your setup lives in git-ignored `data/` folders, so one clone serves work and personal projects.
- **Easy to grow**: drop a folder with a `manifest.json` into `apps/`, restart, and its icon appears.
- **You choose when to upgrade**: apps come in versions (`v1`, `v2`, ...). Pulling a new version never changes your app; the **App Manager** shows what changed and upgrades when you say so. Pin your favourite apps to the front.

Every page has a **?** button with a short guide.

## Quick start

You need Python 3.10 or newer and git. Nothing else to install.

1. Clone it:

   ```bash
   git clone https://github.com/abdulrhmansouda/dev-tools.git
   ```

2. Run the server:

   ```bash
   cd dev-tools
   python3 server.py
   ```

Then open http://127.0.0.1:5190. Add your first repo with the repo switcher at the top, and open an app.

- Another port: `python3 server.py 8080`.
- Stop it with `Ctrl C`; your data stays in the `data/` folders.
- Update later with `git pull` and a restart. New versions of apps wait in the App Manager until you upgrade.

The server only listens on 127.0.0.1 (your machine) and only answers pages it served itself.

## Your data stays yours

The code has no personal or company settings in it. Everything you set up lives in git-ignored `data/` folders and is never committed:

- `data/devtools.db`: your repos, the version you run of each app, your pins
- `apps/<id>/data/app.db`: each app's own records (services and their commands, review notes, settings like the Jira link, folders, ...), next to its big files (drawings, workflow `.md` files, logs)

So you can use one clone for work and personal projects, pull updates without conflicts, and push changes without leaking anything. To move your setup to another machine, copy those `data/` folders.

## Repos

One **active repo** for every app, picked from the switcher on the home page or in any app's header (saved on the server, so all tabs follow it). The list starts empty: add your repos by folder path in the switcher. Each repo's git worktrees are listed under it automatically. Stored in `data/devtools.db`.

## App Manager

Open it from the box icon on the home page (http://127.0.0.1:5190/manager/). For each app it shows the version you run, its idea and author, and every version with what changed.

- **Upgrade**: when a newer version is there (after a `git pull`), you choose to move to it or stay. Upgrading runs that version's database migrations on your data and switches to its code at once. There is no going back after that, because the data has moved on.
- **Pin**: pinned apps come first on the home page (also from the pin on a tile there).
- **Order**: put the apps in your own order with ↑ ↓, or drag the tiles on the home page. Pinned apps stay first; your order applies within them and within the rest.

A new app is installed at its newest version the first time the server starts.

## Apps

| App | Folder | What |
|---|---|---|
| Markdown Reader | `apps/markdown-reader/v1/` | Read every Markdown doc of the active repo (read only) |
| Code Review Helper | `apps/code-review-helper/v1/` | Review a branch against a base (default: current branch vs master), all at once or commit by commit, with finished marks |
| Excalidraw | `apps/excalidraw/v1/` | Hand-drawn whiteboard; drawings saved on the server and grouped in folders (Folders / All drawings view, sorting, right-click menu), the repo's `.excalidraw` files read only, Mermaid diagrams from the reader as editable shapes |
| Workflows | `apps/workflows/v1/` | Design agent workflows as nested flowcharts (steps, groups, gates, shared blocks), grouped in folders; each workflow is one Markdown file, exported / imported as `.md` (also SVG, PNG, PDF) |
| Services | `apps/services/v1/` | Start / stop / restart the workspace projects (an app, its database, a queue worker, ...), their status (port), live output, their own logs and extra one-off commands |
| Book | `apps/book/v1/` | Notebooks with real pages: write line by line, draw by hand, paste Excalidraw shapes; each page keeps when it was written (idea by Obada Alzidi) |

## Adding an app

Each app lives its own life in `apps/<id>/`. It shares nothing with the other apps except the server:

```
apps/<id>/
  v1/               the app's code, one folder per version
    manifest.json   {"name", "version": "v1", "description", "group", "idea", "author", "changes", "color", "icon": "icon.svg", "order"}
    public/         the app's pages, served at /<id>/ (index.html, css, js, icon.svg)
    api.py          optional: ROUTES = {"name": fn(req, query)}, served at /<id>/api/<name>
    migrations/     0001_init.sql, 0002_....py: the SQLite schema of data/app.db
    README.md
  data/             the app's data, shared by all its versions (git-ignored, never served)
    app.db          SQLite, with a migrations table
```

- `idea` is who had the idea, `author` who built it, `changes` what this version changed (shown in the App Manager).
- `group` is the heading the app sits under on the home page, by what it's for: `Read & review`, `Design & think` or `Run` (a new name makes a new group, after those three).
- In `api.py`, `import core` for the shared helpers: `core.db(__file__)` (a connection to the app's `app.db`; `write=True` for read-change-write), `core.rows(cursor)`, `core.active_repo()` (the repo to read), `core.git(path, ...)` (read-only git), `core.app_data(__file__)` (the app's `data/` folder, for big files), `core.repo_file(repo, rel)` (a path that cannot leave the repo), `core.HttpError(msg, status)`.
- A route answers with `req.send_json(data, status=200)` or `req.send_bytes(body, content_type)`; `query` is the parsed query string (`{"key": ["value"]}`). An optional `check()` returns a problem string shown on the app's icon (or `None`).
- Pages use **relative** URLs (`api/tree`, `app.js`) so they work under `/<id>/`. Link to the home page with `/`.
- Give it a short guide: `/shared/help.css` + `/shared/help.js`, a `<button data-help>?</button>` in the header and a `<template id="dt-help" data-title="App name">` with the guide (see `shared/help.js`).
- Include the repo switcher with `/shared/repo-switcher.css` + `/shared/repo-switcher.js` and `DevToolsRepos.mount(el, { onChange })`.
- Write app data only under `apps/<id>/data/`, never inside a repo: records in `app.db`, big content as files next to it.
- Keep browser storage keys prefixed with the app's name, since all apps share one origin.
- Restart the server after adding an app or changing an `api.py`; static files in `public/` are picked up on reload.

## Migrations

`<version>/migrations/` holds every migration that version needs, run in name order: `NNNN_name.sql` (plain SQL) or `NNNN_name.py` with `def up(con, data_dir):` (for moving data, e.g. importing old files). Each runs in a transaction and is recorded in the `migrations` table of `app.db`, so it runs once. The core database (`data/devtools.db`) works the same way with `DevTools/migrations/`.

Never edit a migration that has shipped; add a new one.

## Releasing a new version of an app

1. Copy the last version folder: `cp -r apps/<id>/v1 apps/<id>/v2`.
2. In `v2/manifest.json` set `"version": "v2"` and write what changed in `"changes"`.
3. Change the code in `v2/` only. For a schema change, add a new migration (`v2/migrations/0003_...`); keep the old ones, so someone upgrading from any older version gets every step.
4. Commit and push. Users see "v2 available" on the home page and in the App Manager and upgrade when they want; until then they keep running `v1`.

Old version folders stay in the repo, so people who have not upgraded keep working after a pull.
