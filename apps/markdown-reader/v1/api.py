"""Markdown Reader API: read-only access to the Markdown files of the active Dev Tools repo.

Loaded by DevTools/server.py and mounted under /markdown-reader/api/.

    GET tree                -> every .md file (path, size, mtime, title), and the branch's changed ones
    GET file?path=<rel>     -> raw Markdown of one file
    GET raw?path=<rel>      -> an image referenced by a doc (png, jpg, svg ...)
    GET search?q=<text>     -> full-text search with line snippets

Nothing here writes to disk.
"""

import mimetypes
import os
import re
from pathlib import Path

import core

SKIP_DIRS = {"node_modules", "vendor", ".git", "storage", ".idea", ".vscode"}
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".bmp", ".ico"}
MAX_SEARCH_HITS = 200


def root() -> Path:
    return Path(core.active_repo()["path"]).resolve()


def safe_path(rel: str) -> Path | None:
    """Resolve a path relative to the repo and refuse anything outside it."""
    if not rel:
        return None
    base = root()
    p = (base / rel).resolve()
    try:
        p.relative_to(base)
    except ValueError:
        return None
    if any(part in SKIP_DIRS for part in p.relative_to(base).parts):
        return None
    return p if p.is_file() else None


def iter_markdown(base: Path):
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for name in sorted(filenames):
            if name.lower().endswith((".md", ".markdown")):
                yield Path(dirpath) / name


def first_heading(path: Path) -> str:
    try:
        with path.open(encoding="utf-8", errors="replace") as f:
            in_front_matter = False
            for i, line in enumerate(f):
                if i > 60:
                    break
                if i == 0 and line.strip() == "---":
                    in_front_matter = True
                    continue
                if in_front_matter:
                    if line.strip() == "---":
                        in_front_matter = False
                    m = re.match(r"^(title|name):\s*[\"']?(.+?)[\"']?\s*$", line)
                    if m:
                        return m.group(2)
                    continue
                m = re.match(r"^#{1,2}\s+(.+?)\s*#*\s*$", line)
                if m:
                    return m.group(1)
    except OSError:
        pass
    return ""


BASE_CANDIDATES = ("main", "master", "develop", "origin/main", "origin/master", "origin/develop")


def branch_changes(path: Path):
    """The Markdown files this branch changed: committed since it left its base branch, plus
    uncommitted and untracked ones. None when the folder is not a git repo."""
    def g(*args):
        return core.git(path, *args)

    try:
        branch = g("rev-parse", "--abbrev-ref", "HEAD").strip()
    except core.GitError:
        return None
    # The base is the candidate the branch left most recently (fewest own commits since), so a
    # stale local master loses to a fresher origin/master the branch has merged since.
    base, start, ahead = None, "HEAD", None
    for name in BASE_CANDIDATES:
        if name == branch:
            continue
        try:
            mb = g("merge-base", name, "HEAD").strip()
            n = int(g("rev-list", "--count", f"{mb}..HEAD").strip())
        except (core.GitError, ValueError):
            continue  # no such branch, or unrelated histories
        if ahead is None or n < ahead:
            base, start, ahead = name, mb, n
    try:
        # Against the working tree, so uncommitted edits count too; deleted files are left out.
        changed = g("diff", "--name-only", "--relative", "--diff-filter=d", start, "--").splitlines()
        changed += g("ls-files", "--others", "--exclude-standard").splitlines()
    except core.GitError:
        return None
    paths = sorted({p for p in changed if p.lower().endswith((".md", ".markdown"))})
    return {"name": branch, "base": base, "changed": paths}


def tree(req, query):
    repo = core.active_repo()
    base = Path(repo["path"]).resolve()
    files = []
    for p in iter_markdown(base):
        st = p.stat()
        files.append({
            "path": p.relative_to(base).as_posix(),
            "size": st.st_size,
            "mtime": int(st.st_mtime),
            "title": first_heading(p),
        })
    req.send_json({"repo": repo["id"], "root": repo["name"], "path": str(base), "files": files,
                   "branch": branch_changes(base)})


def file(req, query):
    p = safe_path(query.get("path", [""])[0])
    if not p or p.suffix.lower() not in (".md", ".markdown"):
        return req.send_json({"error": "file not found"}, 404)
    st = p.stat()
    req.send_json({
        "path": p.relative_to(root()).as_posix(),
        "mtime": int(st.st_mtime),
        "size": st.st_size,
        "content": p.read_text(encoding="utf-8", errors="replace"),
    })


def raw(req, query):
    p = safe_path(query.get("path", [""])[0])
    if not p or p.suffix.lower() not in IMAGE_EXT:
        return req.send_json({"error": "file not found"}, 404)
    ctype = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
    req.send_bytes(p.read_bytes(), ctype)


def search(req, query):
    text = query.get("q", [""])[0].strip()
    if len(text) < 2:
        return req.send_json({"query": text, "results": []})
    needle = text.lower()
    base = root()
    results = []
    for p in iter_markdown(base):
        try:
            lines = p.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue
        hits = []
        for i, line in enumerate(lines):
            if needle in line.lower():
                hits.append({"line": i + 1, "text": line.strip()[:240]})
                if len(hits) >= 5:
                    break
        rel = p.relative_to(base).as_posix()
        if hits or needle in rel.lower():
            results.append({"path": rel, "hits": hits})
            if len(results) >= MAX_SEARCH_HITS:
                break
    req.send_json({"query": text, "results": results})


ROUTES = {"tree": tree, "file": file, "raw": raw, "search": search}

