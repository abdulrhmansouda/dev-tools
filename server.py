#!/usr/bin/env python3
"""DevTools: one small server for a set of independent apps (like Odoo addons).

    python3 server.py [port]        (default 5190)

Every folder in apps/ with version folders (v1, v2, ...) is an app; the server runs the installed one:

    apps/<id>/<version>/manifest.json   name, version, description, group, idea, author, changes, color, icon, order
    apps/<id>/<version>/public/         the app's pages, served at /<id>/
    apps/<id>/<version>/api.py          optional; ROUTES = {"name": fn(req, query)}, served at /<id>/api/<name>
    apps/<id>/<version>/migrations/     the SQLite migrations of apps/<id>/data/app.db
    apps/<id>/data/                     the app's data, shared by its versions (git-ignored)

A new app is installed at its newest version on the first start. Later versions wait until you
upgrade in the manager (/manager/).

URLs
    /                   home page (app grid), from home/
    /manager/           the app manager: versions, upgrade, pin
    /api/apps           the app list for the home page
    /api/manager        GET every app with its versions; POST /api/manager/upgrade|pin|order
    /api/repos          GET the repo list + active repo; POST /api/repos/active|add|remove
    /shared/...         files every app can include (the repo switcher, the help panel)
    /<id>/...           the app's static files
    /<id>/api/<name>    the app's API (GET and POST; a route reads req.command / req.json_body())

Restart the server after adding an app or changing its api.py.
Python 3 stdlib only.
"""

import importlib.util
import json
import mimetypes
import re
import sys
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))  # apps do `import core`
import core  # noqa: E402

HOME = HERE / "home"
SHARED = HERE / "shared"
APPS_DIR = core.APPS_DIR
RESERVED = {"api", "shared", "manager"}


class App:
    """One app at its installed version."""

    def __init__(self, app_id: str, version: str):
        self.id = app_id
        self.version = version
        self.folder = APPS_DIR / app_id / version
        self.public = self.folder / "public"
        self.manifest = json.loads((self.folder / "manifest.json").read_text(encoding="utf-8"))
        self.routes = {}
        self.problem = None
        api_file = self.folder / "api.py"
        if api_file.is_file():
            try:
                name = f"devtools_app_{app_id.replace('-', '_')}_{version}"
                spec = importlib.util.spec_from_file_location(name, api_file)
                module = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(module)
                self.routes = getattr(module, "ROUTES", {})
                check = getattr(module, "check", None)
                self.problem = check() if check else None
            except Exception as e:  # one broken app must not take the others down
                self.problem = f"api.py failed to load: {e}"
                traceback.print_exc()

    def info(self, state=None):
        m = self.manifest
        state = state or {}
        return {
            "id": self.id,
            "name": m.get("name", self.id),
            "description": m.get("description", ""),
            "group": m.get("group", ""),
            "idea": m.get("idea", ""),
            "author": m.get("author", ""),
            "version": self.version,
            "color": m.get("color", "#2f6feb"),
            "icon": f"/{self.id}/{m['icon']}" if m.get("icon") else None,
            "order": m.get("order", 100),
            "pinned": bool(state.get("pinned")),
            "position": state.get("position"),
            "problem": self.problem,
        }


def app_ids():
    return [f.name for f in sorted(APPS_DIR.iterdir()) if f.is_dir() and f.name not in RESERVED and core.app_versions(f.name)]


def load_app(app_id, installed):
    """The app at its installed version; a new app is installed at its newest version first."""
    versions = core.app_versions(app_id)
    state = installed.get(app_id)
    if not state:
        core.install_app(app_id, versions[-1])
        state = {"version": versions[-1]}
    if state["version"] not in versions:
        raise RuntimeError(f"installed version {state['version']} is missing from apps/{app_id}/")
    pending = core.pending_migrations(core.app_data(APPS_DIR / app_id / state["version"] / "api.py") / "app.db",
                                      APPS_DIR / app_id / state["version"] / "migrations")
    if pending:  # a migration added to the installed version (while developing it)
        core.install_app(app_id, state["version"])
    return App(app_id, state["version"])


def load_apps():
    core.core_db_ready()
    installed = core.installed_apps()
    apps = {}
    for app_id in app_ids():
        try:
            apps[app_id] = load_app(app_id, installed)
        except Exception as e:
            print(f"skipping app {app_id}: {e}", file=sys.stderr)
    return apps


def manager_payload():
    installed = core.installed_apps()
    out = []
    for app_id in app_ids():
        state = installed.get(app_id, {})
        versions = []
        for v in core.app_versions(app_id):
            try:
                m = core.version_manifest(app_id, v)
            except (OSError, ValueError):
                continue
            versions.append({"version": v, "changes": m.get("changes", ""), "name": m.get("name", app_id)})
        app = APPS.get(app_id)
        info = app.info(state) if app else {"id": app_id, "name": app_id, "problem": "failed to load (see the server output)"}
        info["installedAt"] = state.get("installed_at")
        info["upgradedAt"] = state.get("upgraded_at")
        info["versions"] = versions
        info["latest"] = versions[-1]["version"] if versions else None
        out.append(info)
    return {"apps": sorted(out, key=core.app_sort_key)}


APPS = {}
UPGRADE_LOCK = threading.Lock()


def static_file(base: Path, rel: str) -> Path | None:
    """A file under base for a URL path, refusing anything outside base."""
    p = (base / unquote(rel).lstrip("/")).resolve()
    try:
        p.relative_to(base.resolve())
    except ValueError:
        return None
    if p.is_dir():
        p = p / "index.html"
    return p if p.is_file() else None


class Handler(BaseHTTPRequestHandler):
    server_version = "DevTools"

    def log_message(self, fmt, *args):
        if "/api/" in (args[0] if args else ""):
            return
        super().log_message(fmt, *args)

    # ---- helpers used by the apps' api.py -----------------------------------
    def send_json(self, data, status=200):
        self.send_bytes(json.dumps(data, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", status)

    def send_bytes(self, body: bytes, ctype: str, status=200):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def json_body(self):
        """The request's JSON body. Read once and kept: reading the socket again would wait forever."""
        if not hasattr(self, "_body"):
            length = int(self.headers.get("Content-Length") or 0)
            self._body = self.rfile.read(length) if length else b""
        if not self._body:
            return {}
        try:
            return json.loads(self._body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise core.HttpError("request body is not valid JSON")

    def redirect(self, location):
        self.send_response(301)
        self.send_header("Location", location)
        self.end_headers()

    def send_static(self, base: Path, rel: str):
        p = static_file(base, rel)
        if not p:
            return self.send_json({"error": "not found"}, 404)
        ctype = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "image/svg+xml"):
            ctype += "; charset=utf-8"
        self.send_bytes(p.read_bytes(), ctype)

    # ---- routing -------------------------------------------------------------
    def do_GET(self):
        self.route()

    def do_POST(self):
        self.route()

    def route(self):
        try:
            self.dispatch()
        except core.HttpError as e:
            self.send_json({"error": str(e)}, e.status)
        except Exception as e:
            traceback.print_exc()
            self.send_json({"error": str(e)}, 500)

    def check_caller(self):
        """Only pages served by this server may talk to it. The Host check stops DNS rebinding (a
        website pointing its own name at 127.0.0.1); the Origin check stops other sites POSTing."""
        port = self.server.server_address[1]
        local = {f"127.0.0.1:{port}", f"localhost:{port}", f"[::1]:{port}"}
        if (self.headers.get("Host") or "") not in local:
            raise core.HttpError("refused: open Dev Tools at http://127.0.0.1:%d" % port, 403)
        origin = self.headers.get("Origin")
        if self.command == "POST" and origin and re.sub(r"^https?://", "", origin) not in local:
            raise core.HttpError("refused: not from a Dev Tools page", 403)

    def dispatch(self):
        self.check_caller()
        url = urlparse(self.path)
        query = parse_qs(url.query)
        path = url.path
        post = self.command == "POST"

        if path == "/api/apps":
            installed = core.installed_apps()
            apps = sorted(({**a.info(installed.get(a.id)), "latest": core.app_versions(a.id)[-1]} for a in APPS.values()),
                          key=core.app_sort_key)
            return self.send_json({"apps": apps})
        if path == "/api/manager" and not post:
            return self.send_json(manager_payload())
        if post and path == "/api/manager/order":
            ids = self.json_body().get("ids")
            if not isinstance(ids, list) or set(ids) - set(APPS):
                raise core.HttpError("ids must be a list of app ids")
            core.order_apps(ids)
            return self.send_json(manager_payload())
        if post and path in ("/api/manager/upgrade", "/api/manager/pin"):
            body = self.json_body()
            app_id = body.get("id")
            if app_id not in APPS:
                raise core.HttpError("unknown app", 404)
            if path.endswith("pin"):
                core.pin_app(app_id, bool(body.get("pinned")))
            else:
                with UPGRADE_LOCK:
                    core.install_app(app_id, body.get("version"))
                    APPS[app_id] = App(app_id, body.get("version"))  # the new code, without a restart
            return self.send_json(manager_payload())
        if path == "/api/repos" and not post:
            return self.send_json(core.repos_payload())
        if post and path in ("/api/repos/active", "/api/repos/add", "/api/repos/remove"):
            body = self.json_body()
            if path.endswith("active"):
                return self.send_json(core.set_active(body.get("id")))
            if path.endswith("add"):
                return self.send_json(core.add_repo(body.get("path"), body.get("name")))
            return self.send_json(core.remove_repo(body.get("id")))
        if path.startswith("/shared/"):
            return self.send_static(SHARED, path[len("/shared/"):])

        app_id, _, rest = path.lstrip("/").partition("/")
        app = APPS.get(app_id)
        if not app:
            if post:
                return self.send_json({"error": "not found"}, 404)
            return self.send_static(HOME, path)  # home page and its assets
        if path == f"/{app_id}":
            # Apps use relative URLs (api/..., app.js), so they need the trailing slash.
            return self.redirect(f"/{app_id}/" + (f"?{url.query}" if url.query else ""))

        if rest.startswith("api/"):
            route = app.routes.get(rest[4:])
            if not route:
                return self.send_json({"error": "not found"}, 404)
            return route(self, query)  # errors are answered by route()

        if post:
            return self.send_json({"error": "not found"}, 404)
        return self.send_static(app.public, rest)


def main():
    global APPS
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5190
    APPS = load_apps()
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"DevTools on http://127.0.0.1:{port}", flush=True)
    for a in APPS.values():
        print(f"  /{a.id}/  {a.manifest.get('name', a.id)}" + (f"  (problem: {a.problem})" if a.problem else ""), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
