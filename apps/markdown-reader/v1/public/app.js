/* Markdown Reader: browse and read the Markdown files of the active Dev Tools repo. */
(() => {
  'use strict';

  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const ICON = {
    file: '<svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg>',
    folder: '<svg viewBox="0 0 24 24"><path d="M3 6h6l2 2h10v11H3z"/></svg>',
    chev: '<svg class="chev" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
    wrap: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h13a3 3 0 0 1 0 6h-4m0 0l2-2m-2 2l2 2M4 18h5"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    words: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
    cal: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    link: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  };
  const CALLOUTS = { NOTE: 'Note', TIP: 'Tip', IMPORTANT: 'Important', WARNING: 'Warning', CAUTION: 'Caution' };

  // ---------------------------------------------------------------- storage
  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem('mdr.' + key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
    },
    set(key, val) { try { localStorage.setItem('mdr.' + key, JSON.stringify(val)); } catch (e) { /* private mode */ } },
  };

  const DEFAULTS = { theme: 'light', font: 'sans', size: 16, width: 'full', leading: 'normal', style: 'colorful', spotlight: 'off', v: 3 };
  const saved = store.get('settings', {});
  // v3: the doc uses the whole width by default; move older saved settings onto it once.
  if (saved.v !== 3) { delete saved.width; saved.v = 3; }
  const settings = { ...DEFAULTS, ...saved };
  if (!store.get('settings', null) && matchMedia('(prefers-color-scheme: dark)').matches) settings.theme = 'dark';

  const state = {
    files: [],          // [{path, title, size, mtime}]
    byPath: new Map(),
    order: [],          // paths in tree order (for prev / next)
    current: null,
    content: '',
    repo: '',           // active repo id; bookmarks, recent and open folders are kept per repo
    rootName: 'Repo',
    expanded: new Set(),
    favorites: [],
    recent: [],
    showRaw: false,
    highlight: '',
    branch: null,       // {name, base, changed: [paths]} from api/tree; null outside git
    changed: new Set(), // the branch's changed .md files that are in the tree
    branchOnly: false,  // the "Only changed on this branch" check, kept per repo
  };

  // ---------------------------------------------------------------- settings
  // Themes come from /shared/themes.js (the same list as the Code Review Helper).
  const READER_VARS = ['--bg', '--bg-soft', '--bg-elev', '--border', '--text', '--text-soft', '--text-faint', '--accent', '--accent-soft', '--code-bg', '--mark'];
  const READING_VARS = ['--h1', '--h2', '--h3', '--h4', '--strong-fg', '--code-fg'];
  const themeOf = () => DevToolsThemes.get(settings.theme);

  function applyTheme() {
    const root = document.documentElement;
    const t = themeOf();
    const p = DevToolsThemes.palette(t);
    settings.base = t.dark ? 'dark' : 'light';            // read before paint by the <head> script
    root.dataset.theme = t.id === 'sepia' ? 'sepia' : settings.base;
    READER_VARS.forEach((v) => root.style.removeProperty(v));
    if (p.custom && t.id !== 'sepia') {
      const a = DevToolsThemes.hexRgb(p.accent);
      const set = { '--bg': p.bg, '--bg-soft': p.soft, '--bg-elev': p.elev, '--border': p.border, '--text': p.text, '--text-soft': p.muted,
        '--text-faint': p.faint, '--accent': p.accent, '--accent-soft': `rgba(${a},.16)`, '--code-bg': p.soft, '--mark': `rgba(${a},.32)` };
      Object.entries(set).forEach(([k, v]) => root.style.setProperty(k, v));
    }
    // Reading colours (headings, bold, inline code, section cards) for every theme, GitHub ones included.
    const reading = { '--h1': p.h1, '--h2': p.h2, '--h3': p.h3, '--h4': p.h4, '--strong-fg': p.strongText, '--code-fg': p.code };
    READING_VARS.forEach((v) => root.style.setProperty(v, reading[v]));
    root.dataset.style = settings.style || 'colorful';
    $('#hljs-theme').href = DevToolsThemes.hljsUrl(t);
    $('#theme-grid').innerHTML = DevToolsThemes.swatch({ ...DevToolsThemes.get('auto'), id: 'auto' }, settings.theme === 'auto', 'Auto (system)')
      + DevToolsThemes.list.map((x) => DevToolsThemes.swatch(x, settings.theme === x.id)).join('');
  }

  function applySettings() {
    const root = document.documentElement;
    applyTheme();
    root.style.setProperty('--read-font', `var(--font-${settings.font})`);
    root.style.setProperty('--read-size', settings.size + 'px');
    root.style.setProperty('--read-width', { narrow: '660px', normal: '780px', wide: '1040px', full: '100%' }[settings.width] || '100%');
    root.style.setProperty('--read-leading', { compact: '1.5', normal: '1.7', relaxed: '1.9' }[settings.leading]);
    $$('.seg').forEach((seg) => $$('button', seg).forEach((b) => b.classList.toggle('active', settings[seg.dataset.key] === b.dataset.val)));
    $('#size').value = settings.size;
    $('#size-out').textContent = settings.size + 'px';
    store.set('settings', settings);
  }

  function setSetting(key, val) {
    if (key === 'spotlight' || key === 'style') setTimeout(spotlight, 0);
    const themeChanged = key === 'theme' && settings.theme !== val;
    settings[key] = val;
    applySettings();
    if (themeChanged) renderMermaid(true);
  }

  // ---------------------------------------------------------------- api
  async function api(path) {
    const res = await fetch(path);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    return res.json();
  }

  // ---------------------------------------------------------------- paths
  function dirname(p) { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); }
  function basename(p) { return p.slice(p.lastIndexOf('/') + 1); }
  function resolvePath(base, rel) {
    const parts = rel.startsWith('/') ? [] : dirname(base).split('/').filter(Boolean);
    for (const seg of rel.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop(); else parts.push(seg);
    }
    return parts.join('/');
  }
  function displayName(f) { return f.title || basename(f.path).replace(/\.md$/i, ''); }
  function slugify(text) {
    return text.toLowerCase().trim().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-');
  }

  // ---------------------------------------------------------------- tree
  function buildTree(files) {
    const root = { name: state.rootName, path: '', dirs: new Map(), files: [] };
    for (const f of files) {
      const parts = f.path.split('/');
      let node = root;
      for (let i = 0; i < parts.length - 1; i++) {
        const p = parts.slice(0, i + 1).join('/');
        if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { name: parts[i], path: p, dirs: new Map(), files: [] });
        node = node.dirs.get(parts[i]);
      }
      node.files.push(f);
    }
    return root;
  }

  function countFiles(node) {
    let n = node.files.length;
    for (const d of node.dirs.values()) n += countFiles(d);
    return n;
  }

  function highlightText(text, q) {
    if (!q) return esc(text);
    const i = text.toLowerCase().indexOf(q);
    if (i < 0) return esc(text);
    return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
  }

  function renderTree() {
    const q = $('#filter').value.trim().toLowerCase();
    const branchOnly = state.branchOnly && !!state.branch;
    const pool = branchOnly ? state.files.filter((f) => state.changed.has(f.path)) : state.files;
    const match = (f) => !q || f.path.toLowerCase().includes(q) || (f.title || '').toLowerCase().includes(q);
    const files = pool.filter(match);
    const narrowed = q || branchOnly;
    const tree = buildTree(files);
    state.order = [];

    const sortDirs = (node) => [...node.dirs.values()].sort((a, b) => {
      // Push dot folders (e.g. .claude) to the bottom.
      const ad = a.name.startsWith('.'), bd = b.name.startsWith('.');
      return ad !== bd ? (ad ? 1 : -1) : a.name.localeCompare(b.name);
    });
    const sortFiles = (node) => [...node.files].sort((a, b) => {
      const rank = (f) => (/^readme\.md$/i.test(basename(f.path)) ? 0 : /^claude\.md$/i.test(basename(f.path)) ? 1 : 2);
      return rank(a) - rank(b) || a.path.localeCompare(b.path);
    });

    const renderNode = (node) => {
      let html = '<ul>';
      for (const f of sortFiles(node)) {
        state.order.push(f.path);
        const active = f.path === state.current ? ' active' : '';
        html += `<li><button class="node file${active}" data-path="${esc(f.path)}" title="${esc(f.path)}">${ICON.file}<span class="label">${highlightText(basename(f.path), q)}</span></button></li>`;
      }
      for (const d of sortDirs(node)) {
        const open = narrowed || state.expanded.has(d.path);
        const inner = renderNode(d);
        html += `<li class="${open ? '' : 'collapsed'}"><button class="node dir" data-dir="${esc(d.path)}">${ICON.chev}${ICON.folder}<span class="label">${highlightText(d.name, q)}</span><span class="count">${countFiles(d)}</span></button>${inner}</li>`;
      }
      return html + '</ul>';
    };

    const empty = branchOnly && !q && !pool.length ? 'No Markdown files changed on this branch.' : 'No files match.';
    $('#tree').innerHTML = files.length ? renderNode(tree) : `<p class="loading">${empty}</p>`;
    $('#file-count').textContent = narrowed ? `${files.length} of ${state.files.length} files` : `${state.files.length} files`;
    if (q) state.order = pool.map((f) => f.path); // keep pager stable while filtering
  }

  // The branch check: shown only in a git repo, with the branch's changed doc count.
  function renderBranchOnly() {
    const b = state.branch;
    $('#branch-only-wrap').hidden = !b;
    if (!b) return;
    $('#branch-only').checked = state.branchOnly;
    $('#branch-count').textContent = state.changed.size;
    $('#branch-only-wrap').title = b.base
      ? `Docs that ${b.name} added or changed since it left ${b.base}, uncommitted and new files included`
      : `No main / master / develop branch found: only uncommitted and new docs on ${b.name}`;
  }

  function expandTo(path) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) state.expanded.add(parts.slice(0, i).join('/'));
    store.set(state.repo + '.expanded', [...state.expanded]);
  }

  function markActiveInTree() {
    $$('#tree .node.file').forEach((b) => b.classList.toggle('active', b.dataset.path === state.current));
    const el = $(`#tree .node.file.active`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }

  // ---------------------------------------------------------------- quick lists
  function renderQuickLists() {
    const item = (p) => {
      const f = state.byPath.get(p);
      if (!f) return '';
      return `<li><a href="?file=${encodeURIComponent(p)}" data-path="${esc(p)}" title="${esc(p)}">${esc(displayName(f))}<small>${esc(dirname(p) || state.rootName)}</small></a></li>`;
    };
    $('#favorites').innerHTML = state.favorites.map(item).join('');
    $('#favorites-section').hidden = !state.favorites.length;
    const recent = state.recent.filter((p) => p !== state.current).slice(0, 6);
    $('#recent').innerHTML = recent.map(item).join('');
    $('#recent-section').hidden = !recent.length;
    $('#toggle-fav').classList.toggle('on', state.favorites.includes(state.current));
  }

  function pushRecent(path) {
    state.recent = [path, ...state.recent.filter((p) => p !== path)].slice(0, 20);
    store.set(state.repo + '.recent', state.recent);
  }

  // ---------------------------------------------------------------- markdown
  marked.use({ gfm: true, breaks: false });

  function splitFrontMatter(src) {
    const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (!m) return { meta: null, body: src };
    const meta = [];
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^([\w.-]+):\s*(.*)$/);
      if (kv) meta.push([kv[1], kv[2].replace(/^["']|["']$/g, '')]);
      else if (meta.length && line.trim()) meta[meta.length - 1][1] += ' ' + line.trim();
    }
    return { meta, body: src.slice(m[0].length) };
  }

  const isRtl = (text) => {
    const rtl = (text.match(/[֐-ࣿ]/g) || []).length;
    const ltr = (text.match(/[A-Za-z]/g) || []).length;
    return rtl > 0 && rtl >= ltr;
  };

  function renderMarkdown(src) {
    const { meta, body } = splitFrontMatter(src);
    const fm = $('#frontmatter');
    if (meta && meta.length) {
      fm.innerHTML = meta.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
      fm.hidden = false;
    } else fm.hidden = true;

    const html = DOMPurify.sanitize(marked.parse(body), { ADD_ATTR: ['target'] });
    const doc = $('#doc');
    doc.innerHTML = html;
    enhance(doc);
    return body;
  }

  function enhance(doc) {
    // Headings: ids + anchor links.
    const seen = new Map();
    $$('h1, h2, h3, h4, h5, h6', doc).forEach((h) => {
      let id = slugify(h.textContent) || 'section';
      const n = seen.get(id) || 0;
      seen.set(id, n + 1);
      if (n) id += '-' + n;
      h.id = id;
      const a = document.createElement('a');
      a.className = 'anchor'; a.href = '#' + id; a.textContent = '#'; a.title = 'Copy link to this section';
      h.prepend(a);
    });

    // Right-to-left blocks (Arabic text).
    $$('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th', doc).forEach((el) => {
      if (isRtl(el.textContent)) el.setAttribute('dir', 'rtl');
    });

    // GitHub-style callouts: > [!NOTE]
    $$('blockquote', doc).forEach((bq) => {
      const p = bq.firstElementChild;
      if (!p || p.tagName !== 'P') return;
      const m = p.innerHTML.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(<br>)?/i);
      if (!m) return;
      const type = m[1].toUpperCase();
      p.innerHTML = p.innerHTML.slice(m[0].length);
      if (!p.innerHTML.trim()) p.remove();
      const div = document.createElement('div');
      div.className = 'callout ' + type.toLowerCase();
      div.innerHTML = `<div class="callout-title">${CALLOUTS[type]}</div>`;
      div.append(...bq.childNodes);
      bq.replaceWith(div);
    });

    // Task lists.
    $$('li > input[type=checkbox]', doc).forEach((cb) => cb.parentElement.classList.add('task'));

    // Tables scroll horizontally.
    $$('table', doc).forEach((t) => {
      const w = document.createElement('div');
      w.className = 'table-wrap';
      t.replaceWith(w); w.append(t);
    });

    // Code blocks: highlight, language label, copy + wrap buttons; mermaid diagrams.
    $$('pre > code', doc).forEach((code) => {
      const pre = code.parentElement;
      const lang = ([...code.classList].find((c) => c.startsWith('language-')) || '').slice(9);
      if (lang === 'mermaid') {
        const box = document.createElement('div');
        box.className = 'mermaid-block';
        box.dataset.src = code.textContent;
        pre.replaceWith(box);
        return;
      }
      if (lang && hljs.getLanguage(lang)) hljs.highlightElement(code);
      else if (!lang && code.textContent.length < 20000) {
        const r = hljs.highlightAuto(code.textContent, ['php', 'bash', 'json', 'sql', 'javascript', 'yaml', 'xml', 'http', 'ini']);
        if (r.relevance > 6) { code.innerHTML = r.value; code.classList.add('hljs'); }
      }
      const block = document.createElement('div');
      block.className = 'code-block';
      block.innerHTML = `<div class="code-head"><span>${esc(lang || 'text')}</span><span><button data-act="wrap" title="Toggle line wrap">${ICON.wrap}</button><button data-act="copy">${ICON.copy}<span>Copy</span></button></span></div>`;
      pre.replaceWith(block);
      block.append(pre);
    });

    // Links and images.
    $$('a[href]', doc).forEach((a) => {
      const href = a.getAttribute('href');
      if (a.classList.contains('anchor') || href.startsWith('#')) return;
      if (/^(https?:|mailto:|tel:)/i.test(href)) {
        a.target = '_blank'; a.rel = 'noopener'; a.classList.add('external');
        return;
      }
      const [pathPart, hash = ''] = href.split('#');
      const target = resolvePath(state.current, decodeURIComponent(pathPart));
      if (/\.md$/i.test(target)) {
        a.dataset.path = target;
        a.dataset.hash = hash;
        a.href = '?file=' + encodeURIComponent(target) + (hash ? '#' + hash : '');
        if (!state.byPath.has(target)) { a.classList.add('broken'); a.title = 'File not found: ' + target; }
      } else {
        a.title = state.rootName + '/' + target + ' (not a Markdown file)';
        a.removeAttribute('href');
      }
    });
    $$('img[src]', doc).forEach((img) => {
      const src = img.getAttribute('src');
      if (/^(https?:|data:)/i.test(src)) return;
      img.src = 'api/raw?path=' + encodeURIComponent(resolvePath(state.current, decodeURIComponent(src)));
      img.loading = 'lazy';
    });

    sectionize(doc);
    setTimeout(spotlight, 0);
  }

  let mermaidReady = false;
  async function renderMermaid(force = false) {
    const blocks = $$('.mermaid-block', $('#doc'));
    if (!blocks.length || !window.mermaid) return;
    if (!mermaidReady || force) {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: themeOf().dark ? 'dark' : themeOf().id === 'sepia' ? 'neutral' : 'default', fontFamily: 'Inter, sans-serif' });
      mermaidReady = true;
    }
    for (const [i, box] of blocks.entries()) {
      try {
        const { svg } = await mermaid.render(`mmd-${Date.now()}-${i}`, box.dataset.src);
        box.innerHTML = svg;
        mermaidViewer(box);
      } catch (e) {
        box.innerHTML = `<div class="err">Mermaid error: ${esc(e.message || e)}\n\n${esc(box.dataset.src)}</div>`;
      }
    }
  }

  // ---------------------------------------------------------------- foldable sections
  // Each heading becomes a section holding everything up to the next heading of the same or a higher level.
  function sectionize(doc) {
    const frag = document.createDocumentFragment();
    const stack = [{ level: 0, body: frag }];
    for (const node of [...doc.childNodes]) {
      if (node.nodeType === 1 && /^H[1-6]$/.test(node.tagName)) {
        const level = +node.tagName[1];
        while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
        const sec = document.createElement('section');
        sec.className = 'md-sec';
        sec.dataset.level = level;
        sec.dataset.id = node.id;
        const body = document.createElement('div');
        body.className = 'sec-body';
        const btn = document.createElement('button');
        btn.className = 'sec-fold';
        btn.dataset.sec = node.id;
        btn.title = 'Fold / unfold this section';
        btn.textContent = '▾';
        node.prepend(btn);
        sec.append(node, body);
        stack[stack.length - 1].body.append(sec);
        stack.push({ level, body });
      } else {
        stack[stack.length - 1].body.append(node);
      }
    }
    doc.append(frag);
    // Folds you left in this doc come back.
    const saved = new Set(store.get(foldKey(), []));
    $$('.md-sec', doc).forEach((sec) => { if (saved.has(sec.dataset.id)) setFolded(sec, true, false); });
  }

  const foldKey = () => `${state.repo}.folds.${state.current}`;
  function saveFolds() {
    store.set(foldKey(), $$('#doc .md-sec.folded').map((sec) => sec.dataset.id));
  }

  function setFolded(sec, on, save = true) {
    sec.classList.toggle('folded', on);
    const btn = $(':scope > h1 .sec-fold, :scope > h2 .sec-fold, :scope > h3 .sec-fold, :scope > h4 .sec-fold, :scope > h5 .sec-fold, :scope > h6 .sec-fold', sec);
    if (btn) btn.textContent = on ? '▸' : '▾';
    let pill = $(':scope > .sec-pill', sec);
    if (on && !pill) {
      const body = $(':scope > .sec-body', sec);
      const subs = $$(':scope > .md-sec', body).length;
      const blocks = [...body.children].filter((c) => !c.classList.contains('md-sec')).length;
      pill = document.createElement('button');
      pill.className = 'sec-pill';
      pill.dataset.sec = sec.dataset.id;
      pill.textContent = `⋯ ${blocks} block${blocks === 1 ? '' : 's'}${subs ? ` · ${subs} sub-section${subs === 1 ? '' : 's'}` : ''} folded`;
      body.before(pill);
    }
    if (!on && pill) pill.remove();
    if (save) saveFolds();
  }

  function foldAll(on) {
    // Folding everything keeps the top title (h1) open so the doc still shows its sections.
    $$('#doc .md-sec').forEach((sec) => setFolded(sec, on && sec.dataset.level !== '1', false));
    saveFolds();
    toast(on ? 'All sections folded · z to unfold' : 'All sections unfolded');
  }

  // Open every folded section around an element (so a link, the outline or a search hit can reach it).
  function unfoldAround(el) {
    let changed = false;
    for (let sec = el.closest('.md-sec'); sec; sec = sec.parentElement.closest('.md-sec')) {
      const own = sec.firstElementChild === el || sec.firstElementChild?.contains(el);
      if (sec.classList.contains('folded') && !own) { setFolded(sec, false, false); changed = true; }
    }
    if (changed) saveFolds();
  }

  // ---------------------------------------------------------------- diagram viewer (zoom, pan, full screen)
  function mermaidViewer(box) {
    const svg = $('svg', box);
    if (!svg) return;
    const vb = svg.viewBox && svg.viewBox.baseVal;
    const natW = (vb && vb.width) || svg.getBoundingClientRect().width || 800;
    const natH = (vb && vb.height) || svg.getBoundingClientRect().height || 400;
    // Inline sizes: the reader's .mermaid-block svg rule (width / height auto) must not shrink it.
    Object.assign(svg.style, { width: natW + 'px', height: natH + 'px', maxWidth: 'none' });
    box.innerHTML = `<div class="mmd-tools">
        <button data-mmd="out" title="Zoom out (ctrl + wheel)">−</button><span class="mmd-zoom">100%</span><button data-mmd="in" title="Zoom in (ctrl + wheel)">+</button>
        <button data-mmd="fit" title="Fit to the frame (double-click the diagram)">Fit</button><button data-mmd="reset" title="Actual size">1:1</button>
        <span class="spacer"></span>
        <button data-mmd="svg" title="Download as SVG">SVG ↓</button><button data-mmd="src" title="Copy the Mermaid source">Copy source</button>
        <button data-mmd="excalidraw" title="Open it in the Excalidraw app as shapes you can move and edit (a new drawing; this doc is not changed)">✎ Excalidraw</button>
        <button data-mmd="full" title="Full screen (Esc to leave)">⛶ Full screen</button>
      </div><div class="mmd-stage"><div class="mmd-canvas"></div></div>`;
    const stage = $('.mmd-stage', box), canvas = $('.mmd-canvas', box), label = $('.mmd-zoom', box);
    canvas.append(svg);
    let s = 1, x = 0, y = 0;
    const apply = () => { canvas.style.transform = `translate(${x}px, ${y}px) scale(${s})`; label.textContent = Math.round(s * 100) + '%'; };
    const isFull = () => document.fullscreenElement === box || box.classList.contains('mmd-max');
    const fit = () => {
      const r = stage.getBoundingClientRect();
      s = Math.min(r.width / natW, r.height / natH, isFull() ? 4 : 1) * (isFull() ? 0.95 : 1);
      x = (r.width - natW * s) / 2; y = (r.height - natH * s) / 2;
      apply();
    };
    const zoomAt = (factor, cx, cy) => {
      const r = stage.getBoundingClientRect();
      const ns = Math.max(0.1, Math.min(10, s * factor));
      const px = cx - r.left, py = cy - r.top;
      x = px - (px - x) * (ns / s); y = py - (py - y) * (ns / s); s = ns;
      apply();
    };
    const center = () => { const r = stage.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    // Inline: the frame is as tall as the diagram (up to 70% of the screen), and the diagram starts fitted.
    stage.style.height = Math.min(natH, window.innerHeight * 0.7) + 'px';
    requestAnimationFrame(fit);

    stage.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey || isFull())) return;  // plain wheel keeps scrolling the page
      e.preventDefault();
      zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY);
    }, { passive: false });
    let drag = null;
    stage.addEventListener('pointerdown', (e) => { drag = { px: e.clientX, py: e.clientY, x, y }; stage.setPointerCapture(e.pointerId); stage.classList.add('dragging'); });
    stage.addEventListener('pointermove', (e) => { if (!drag) return; x = drag.x + e.clientX - drag.px; y = drag.y + e.clientY - drag.py; apply(); });
    stage.addEventListener('pointerup', () => { drag = null; stage.classList.remove('dragging'); });
    stage.addEventListener('dblclick', fit);
    const leaveMax = () => { box.classList.remove('mmd-max'); document.body.classList.remove('mmd-open'); stage.style.height = Math.min(natH, window.innerHeight * 0.7) + 'px'; requestAnimationFrame(fit); };
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement === box) { stage.style.height = ''; requestAnimationFrame(fit); }
      else if (!box.classList.contains('mmd-max')) { stage.style.height = Math.min(natH, window.innerHeight * 0.7) + 'px'; requestAnimationFrame(fit); }
    });
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && box.classList.contains('mmd-max')) leaveMax(); });
    $('.mmd-tools', box).addEventListener('click', async (e) => {
      const act = e.target.closest('[data-mmd]')?.dataset.mmd;
      if (act === 'in') zoomAt(1.25, ...center());
      if (act === 'out') zoomAt(1 / 1.25, ...center());
      if (act === 'fit') fit();
      if (act === 'reset') { const r = stage.getBoundingClientRect(); s = 1; x = (r.width - natW) / 2; y = Math.max(0, (r.height - natH) / 2); apply(); }
      if (act === 'svg') {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
        a.download = `${basename(state.current || 'diagram').replace(/\.md$/i, '')}-diagram.svg`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }
      if (act === 'src') copy(box.dataset.src, 'Mermaid source copied');
      if (act === 'excalidraw') {
        // A new drawing in the Excalidraw app, named after this doc and the section the diagram is in.
        const tab = window.open('about:blank', '_blank');
        const doc = basename(state.current || 'diagram').replace(/\.md$/i, '');
        const heading = box.closest('.md-sec')?.firstElementChild?.cloneNode(true);
        heading?.querySelectorAll('button, a[href^="#"]').forEach((el) => el.remove());   // fold arrow, # link
        const head = heading?.textContent.trim();
        try {
          const res = await fetch('/excalidraw/api/create', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: head ? `${doc} · ${head}` : doc, mermaid: box.dataset.src }) });
          const d = await res.json();
          if (!res.ok) throw new Error(d.error || res.statusText);
          if (tab) tab.location.href = `/excalidraw/?id=${d.id}`; else location.href = `/excalidraw/?id=${d.id}`;
        } catch (err) {
          if (tab) tab.close();
          toast('Could not open it in Excalidraw: ' + err.message);
        }
      }
      if (act === 'full') {
        if (isFull()) { if (document.fullscreenElement) document.exitFullscreen(); else leaveMax(); return; }
        // Real full screen when the browser allows it, otherwise a window-filling overlay.
        try { await box.requestFullscreen(); } catch (err) {
          box.classList.add('mmd-max'); document.body.classList.add('mmd-open'); box.tabIndex = -1; box.focus();
          stage.style.height = ''; requestAnimationFrame(fit);
        }
      }
    });
  }

  // ---------------------------------------------------------------- toc
  let tocObserver;
  function renderToc() {
    const heads = $$('#doc h2, #doc h3, #doc h4');
    $('#toc').innerHTML = heads.map((h) => `<a href="#${h.id}" class="l${h.tagName[1]}" data-id="${h.id}">${esc(h.textContent.replace(/^#/, ''))}</a>`).join('');
    document.body.classList.toggle('no-toc', heads.length < 2);
    if (tocObserver) tocObserver.disconnect();
    if (!heads.length) return;
    const visible = new Set();
    tocObserver = new IntersectionObserver((entries) => {
      for (const e of entries) e.isIntersecting ? visible.add(e.target.id) : visible.delete(e.target.id);
      const first = heads.find((h) => visible.has(h.id));
      if (first) setActiveToc(first.id);
    }, { rootMargin: '-60px 0px -65% 0px' });
    heads.forEach((h) => tocObserver.observe(h));
  }
  function setActiveToc(id) {
    $$('#toc a').forEach((a) => a.classList.toggle('active', a.dataset.id === id));
    const a = $(`#toc a.active`);
    if (a) a.scrollIntoView({ block: 'nearest' });
  }

  // ---------------------------------------------------------------- doc chrome
  function renderCrumbs(path) {
    const parts = path ? path.split('/') : [];
    let html = `<button data-dir="">${esc(state.rootName)}</button>`;
    parts.forEach((p, i) => {
      html += '<span class="sep">/</span>';
      if (i === parts.length - 1) html += `<span class="last">${esc(p)}</span>`;
      else html += `<button data-dir="${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</button>`;
    });
    $('#crumbs').innerHTML = path ? html : '';
  }

  function renderMeta(file, body) {
    const words = (body.replace(/```[\s\S]*?```/g, ' ').match(/[\p{L}\p{N}]+/gu) || []).length;
    const mins = Math.max(1, Math.round(words / 220));
    const date = new Date(file.mtime * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    $('#doc-meta').innerHTML = `
      <span>${ICON.clock}${mins} min read</span>
      <span>${ICON.words}${words.toLocaleString()} words</span>
      <span>${ICON.cal}Updated ${date}</span>
      <button data-act="copy-path" title="Copy file path">${ICON.copy}<code>${esc(state.rootName)}/${esc(file.path)}</code></button>
      <button data-act="copy-link" title="Copy link to this doc">${ICON.link}Copy link</button>
      <button data-act="fold-all" title="Fold every section (z)">▸ Fold all</button>
      <button data-act="unfold-all" title="Unfold every section (z)">▾ Unfold all</button>`;
  }

  function renderPager() {
    const i = state.order.indexOf(state.current);
    const link = (p, cls, label) => {
      const f = state.byPath.get(p);
      return `<a class="${cls}" href="?file=${encodeURIComponent(p)}" data-path="${esc(p)}"><small>${label}</small><span>${esc(displayName(f))}</span></a>`;
    };
    let html = '';
    if (i > 0) html += link(state.order[i - 1], 'prev', '← Previous');
    if (i >= 0 && i < state.order.length - 1) html += link(state.order[i + 1], 'next', 'Next →');
    $('#pager').innerHTML = html;
  }

  // ---------------------------------------------------------------- navigation
  function renderDoc(path, data) {
    const file = state.byPath.get(path) || data;
    state.content = data.content;
    const body = renderMarkdown(data.content);
    $('#raw').textContent = data.content;
    setRaw(state.showRaw);
    renderMeta({ ...file, mtime: data.mtime }, body);
    renderToc();
    renderPager();
    document.title = `${displayName(file)} · ${state.rootName} Docs`;
  }

  function setFiles(files) {
    state.files = files;
    state.byPath = new Map(files.map((f) => [f.path, f]));
  }

  // The tree answer names the active repo; per-repo lists are loaded the first time it's seen.
  function setRepo(data) {
    const changed = data.repo !== state.repo;
    state.rootName = data.root || 'Repo';
    $('#brand-name').textContent = `${state.rootName} Docs`;
    if (!changed) return;
    state.repo = data.repo;
    state.expanded = new Set(store.get(state.repo + '.expanded', []));
    state.favorites = store.get(state.repo + '.favorites', []);
    state.recent = store.get(state.repo + '.recent', []);
    state.branchOnly = store.get(state.repo + '.branchOnly', false);
  }

  function setBranch(branch) {
    state.branch = branch || null;
    state.changed = new Set((branch ? branch.changed : []).filter((p) => state.byPath.has(p)));
    renderBranchOnly();
  }

  // Re-read the current doc and the file list in place: no page reload, so focus mode,
  // full screen, raw view and the scroll position all stay.
  let refreshing = false;
  async function refreshDoc() {
    if (refreshing) return;
    refreshing = true;
    $$('.refresh-btn').forEach((b) => b.classList.add('spinning'));
    const path = state.current;
    const y = window.scrollY;
    try {
      const [tree, data] = await Promise.all([
        api('api/tree'),
        path ? api('api/file?path=' + encodeURIComponent(path)) : null,
      ]);
      setRepo(tree);
      setFiles(tree.files);
      setBranch(tree.branch);
      if (!path) { showWelcome(); toast('Refreshed'); return; }
      if (state.current !== path) return; // user opened another doc meanwhile
      const changed = data.content !== state.content;
      const keepRaw = state.showRaw;
      state.highlight = '';
      renderTree();
      renderDoc(path, data);
      setRaw(keepRaw);
      renderQuickLists();
      await renderMermaid();
      window.scrollTo(0, Math.min(y, document.documentElement.scrollHeight));
      onScroll();
      toast(changed ? 'Refreshed · file changed' : 'Refreshed · no changes');
    } catch (e) {
      toast('Refresh failed: ' + e.message);
    } finally {
      refreshing = false;
      $$('.refresh-btn').forEach((b) => b.classList.remove('spinning'));
    }
  }

  async function openFile(path, { hash = '', push = true, highlight = '' } = {}) {
    if (push) history.pushState({ path, hash }, '', '?file=' + encodeURIComponent(path) + (hash ? '#' + hash : ''));
    state.current = path;
    state.highlight = highlight;
    document.body.classList.remove('sidebar-open');
    expandTo(path);
    renderTree();
    markActiveInTree();
    renderCrumbs(path);
    $('#doc').innerHTML = '<p class="loading">Loading…</p>';

    let data;
    try {
      data = await api('api/file?path=' + encodeURIComponent(path));
    } catch (e) {
      $('#doc').innerHTML = `<h1>Not found</h1><p>Could not open <code>${esc(path)}</code>: ${esc(e.message)}</p>`;
      $('#doc-meta').innerHTML = ''; $('#frontmatter').hidden = true; $('#pager').innerHTML = ''; $('#toc').innerHTML = '';
      return;
    }
    if (state.current !== path) return; // user moved on
    renderDoc(path, data);
    pushRecent(path);
    renderQuickLists();
    renderMermaid();

    if (highlight) markHits(highlight);
    else if (hash) scrollToId(hash);
    else window.scrollTo(0, 0);
  }

  function scrollToId(id) {
    const el = document.getElementById(decodeURIComponent(id)) || document.getElementById(slugify(decodeURIComponent(id)));
    if (!el) return;
    unfoldAround(el);
    el.scrollIntoView({ block: 'start' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }

  function markHits(term) {
    const needle = term.toLowerCase();
    const walker = document.createTreeWalker($('#doc'), NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) if (walker.currentNode.nodeValue.toLowerCase().includes(needle)) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const frag = document.createDocumentFragment();
      let text = node.nodeValue, idx;
      while ((idx = text.toLowerCase().indexOf(needle)) >= 0) {
        frag.append(text.slice(0, idx));
        const m = document.createElement('mark'); m.className = 'hit'; m.textContent = text.slice(idx, idx + term.length);
        frag.append(m);
        text = text.slice(idx + term.length);
      }
      frag.append(text);
      node.replaceWith(frag);
    }
    $$('#doc mark.hit').forEach(unfoldAround);
    const first = $('#doc mark.hit');
    if (first) { first.classList.add('current'); first.scrollIntoView({ block: 'center' }); }
    toast(`${$$('#doc mark.hit').length} matches for “${term}” · Esc to clear`);
  }
  function clearHits() {
    $$('#doc mark.hit').forEach((m) => m.replaceWith(m.textContent));
    $('#doc').normalize();
    state.highlight = '';
  }

  function setRaw(on) {
    state.showRaw = on;
    $('#raw').hidden = !on;
    $('#doc').hidden = on;
    $('#frontmatter').hidden = on || !$('#frontmatter').innerHTML;
    $('#toggle-source').classList.toggle('on', on);
  }

  function showWelcome() {
    state.current = null;
    renderCrumbs('');
    renderTree();
    $('#doc-meta').innerHTML = ''; $('#frontmatter').hidden = true; $('#pager').innerHTML = ''; $('#toc').innerHTML = '';
    document.body.classList.add('no-toc');
    setRaw(false);
    const groups = new Map();
    for (const f of state.files) {
      const top = f.path.includes('/') ? f.path.split('/').slice(0, f.path.startsWith('app/Services/') ? 2 : 1).join('/') : '(root)';
      groups.set(top, (groups.get(top) || 0) + 1);
    }
    const starters = ['README.md', 'CLAUDE.md', 'doc/README.md'].filter((p) => state.byPath.has(p));
    const recent = state.recent.filter((p) => state.byPath.has(p)).slice(0, 6);
    const card = (p) => `<a class="card" href="?file=${encodeURIComponent(p)}" data-path="${esc(p)}"><strong>${esc(displayName(state.byPath.get(p)))}</strong><small>${esc(p)}</small></a>`;
    const latest = [...state.files].sort((a, b) => b.mtime - a.mtime).slice(0, 6).map((f) => f.path);
    $('#doc').innerHTML = `
      <div class="welcome">
        <h1>${esc(state.rootName)} documentation</h1>
        <p class="lead">${state.files.length} Markdown files from ${esc(state.rootName)}, read only. Pick one from the tree, or press <kbd>Ctrl</kbd> <kbd>K</kbd> to search.</p>
        ${starters.length ? `<h3>Start here</h3><div class="cards">${starters.map(card).join('')}</div>` : ''}
        ${recent.length ? `<h3>Continue reading</h3><div class="cards">${recent.map(card).join('')}</div>` : ''}
        <h3>Recently updated</h3><div class="cards">${latest.map(card).join('')}</div>
        <h3>Keyboard shortcuts</h3>
        <div class="shortcuts">
          <span><kbd>Ctrl</kbd> <kbd>K</kbd></span><span>Search file names</span>
          <span><kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>F</kbd></span><span>Search inside all docs</span>
          <span><kbd>/</kbd></span><span>Filter the file tree</span>
          <span><kbd>[</kbd> <kbd>]</kbd></span><span>Previous / next document</span>
          <span><kbd>b</kbd></span><span>Toggle file tree</span>
          <span><kbd>f</kbd></span><span>Focus mode (top edge: toolbar, right edge or <kbd>o</kbd>: outline)</span>
          <span><kbd>r</kbd></span><span>Raw Markdown</span>
          <span><kbd>F5</kbd> <kbd>u</kbd></span><span>Refresh the doc in place</span>
          <span><kbd>s</kbd></span><span>Bookmark</span>
          <span><kbd>t</kbd></span><span>Cycle theme</span>
          <span><kbd>+</kbd> <kbd>-</kbd></span><span>Text size</span>
        </div>
      </div>`;
    document.title = `${state.rootName} Docs`;
    renderQuickLists();
  }

  function route(push = false) {
    const params = new URLSearchParams(location.search);
    const file = params.get('file');
    if (file) openFile(file, { hash: location.hash.slice(1), push });
    else showWelcome();
  }

  // ---------------------------------------------------------------- palette
  const palette = { mode: 'files', items: [], sel: 0, timer: null };

  function fuzzyScore(text, q) {
    text = text.toLowerCase();
    const sub = text.indexOf(q);
    if (sub >= 0) return 1000 - sub - text.length * 0.1 + (text.lastIndexOf('/') < sub ? 200 : 0);
    let ti = 0, score = 0, streak = 0;
    for (const ch of q) {
      const found = text.indexOf(ch, ti);
      if (found < 0) return -1;
      streak = found === ti ? streak + 1 : 0;
      score += 1 + streak * 2;
      ti = found + 1;
    }
    return score - text.length * 0.05;
  }

  function openPalette(mode = 'files') {
    $('#palette').hidden = false;
    setPaletteMode(mode);
    const input = $('#palette-input');
    input.select();
    input.focus();
  }
  function closePalette() { $('#palette').hidden = true; }
  function setPaletteMode(mode) {
    palette.mode = mode;
    $$('.palette-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    $('#palette-input').placeholder = mode === 'files' ? 'Type a file name or title…' : 'Search text inside every doc…';
    updatePalette();
  }

  function updatePalette() {
    const q = $('#palette-input').value.trim();
    if (palette.mode === 'files') {
      const ql = q.toLowerCase();
      let items;
      if (!ql) items = [...state.recent.filter((p) => state.byPath.has(p)).map((p) => state.byPath.get(p)), ...state.files].filter((f, i, a) => a.indexOf(f) === i).slice(0, 50);
      else items = state.files.map((f) => ({ f, s: Math.max(fuzzyScore(f.path, ql), fuzzyScore(f.title || '', ql) + 50) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 50).map((x) => x.f);
      palette.items = items.map((f) => ({ path: f.path }));
      palette.sel = 0;
      $('#palette-results').innerHTML = items.length ? items.map((f, i) => `<li data-i="${i}" class="${i ? '' : 'sel'}"><span class="t">${highlightText(displayName(f), ql)}</span><span class="p">${highlightText(f.path, ql)}</span></li>`).join('') : '<li class="empty">No files found</li>';
    } else {
      clearTimeout(palette.timer);
      if (q.length < 2) { palette.items = []; $('#palette-results').innerHTML = '<li class="empty">Type at least 2 characters</li>'; return; }
      $('#palette-results').innerHTML = '<li class="empty">Searching…</li>';
      palette.timer = setTimeout(async () => {
        const data = await api('api/search?q=' + encodeURIComponent(q)).catch(() => ({ results: [] }));
        if ($('#palette-input').value.trim() !== q || palette.mode !== 'content') return;
        const ql = q.toLowerCase();
        palette.items = data.results.map((r) => ({ path: r.path, term: r.hits.length ? q : '' }));
        palette.sel = 0;
        $('#palette-results').innerHTML = data.results.length ? data.results.map((r, i) => {
          const f = state.byPath.get(r.path) || { path: r.path };
          const snips = r.hits.slice(0, 3).map((h) => `<span class="snip"><b>${h.line}</b>${highlightText(h.text, ql)}</span>`).join('');
          return `<li data-i="${i}" class="${i ? '' : 'sel'}"><span class="t">${esc(displayName(f))}</span><span class="p">${esc(r.path)}</span>${snips}</li>`;
        }).join('') : '<li class="empty">No matches</li>';
      }, 180);
    }
  }

  function movePalette(d) {
    const lis = $$('#palette-results li[data-i]');
    if (!lis.length) return;
    palette.sel = (palette.sel + d + lis.length) % lis.length;
    lis.forEach((li, i) => li.classList.toggle('sel', i === palette.sel));
    lis[palette.sel].scrollIntoView({ block: 'nearest' });
  }
  function choosePalette(i = palette.sel) {
    const item = palette.items[i];
    if (!item) return;
    closePalette();
    openFile(item.path, { highlight: item.term || '' });
  }

  // ---------------------------------------------------------------- misc
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
  }
  async function copy(text, msg = 'Copied') {
    try { await navigator.clipboard.writeText(text); toast(msg); } catch (e) { toast('Copy failed'); }
  }
  function toggleFavorite() {
    if (!state.current) return;
    const on = state.favorites.includes(state.current);
    state.favorites = on ? state.favorites.filter((p) => p !== state.current) : [state.current, ...state.favorites];
    store.set(state.repo + '.favorites', state.favorites);
    renderQuickLists();
    toast(on ? 'Bookmark removed' : 'Bookmarked');
  }
  function toggleSidebar() {
    if (matchMedia('(max-width: 860px)').matches) document.body.classList.toggle('sidebar-open');
    else { document.body.classList.toggle('no-sidebar'); store.set('noSidebar', document.body.classList.contains('no-sidebar')); }
  }
  // Focus mode: full screen, side panels and toolbar hidden, larger text.
  function setFocus(on) {
    document.body.classList.toggle('focus', on);
    $('#toggle-focus').classList.toggle('on', on);
    $('#settings').hidden = true;
    const fs = document.fullscreenElement;
    if (on && !fs && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    if (!on && fs) document.exitFullscreen().catch(() => {});
    if (on) toast('Focus mode · top edge: toolbar · right edge: outline (o) · Esc to exit');
    else { document.body.classList.remove('show-header', 'show-toc'); tocPinned = false; }
    onScroll();
  }
  const inFocus = () => document.body.classList.contains('focus');

  // Focus mode edges: the mouse at the top edge shows the toolbar, at the right edge the outline.
  // Each hides again once the mouse leaves it (unless the outline was pinned open with "o").
  const EDGE = 24;
  let tocPinned = false;
  function onFocusMouse(e) {
    if (!inFocus()) return;
    // Geometry, not hit-testing: the panels are still sliding in when the mouse moves onto them.
    const b = document.body;
    const right = document.documentElement.clientWidth; // excludes the scrollbar
    const headerShown = b.classList.contains('show-header');
    const tocShown = b.classList.contains('show-toc');
    const tocWidth = $('#toc-panel').offsetWidth;
    const topbarH = $('.topbar').offsetHeight;
    const inToc = tocShown && e.clientX >= right - tocWidth;

    if (e.clientY <= EDGE && !inToc) b.classList.add('show-header');
    else if (headerShown && !(e.clientY <= topbarH + 8) && $('#settings').hidden) b.classList.remove('show-header');

    if (e.clientX >= right - EDGE && !(headerShown && e.clientY <= topbarH)) b.classList.add('show-toc');
    else if (tocShown && !tocPinned && !inToc) b.classList.remove('show-toc');
  }
  function toggleOutline() {
    if (!inFocus()) return;
    tocPinned = !document.body.classList.contains('show-toc');
    document.body.classList.toggle('show-toc', tocPinned);
  }

  function step(d) {
    const i = state.order.indexOf(state.current);
    const next = state.order[i + d];
    if (next) openFile(next);
  }

  // Spotlight: the section being read stays bright, the others fade.
  function spotlight() {
    const doc = $('#doc');
    const on = settings.spotlight === 'on' && !!state.current;
    doc.classList.toggle('spotlight', on);
    if (!on) return;
    const y = window.innerHeight * 0.35;
    let current = null;
    for (const sec of $$('#doc .md-sec[data-level="2"]')) {
      const r = sec.getBoundingClientRect();
      if (r.top <= y && r.bottom > 0) current = sec;
    }
    if (!current) current = $('#doc .md-sec[data-level="2"]');
    $$('#doc .md-sec.spot').forEach((sec) => { if (sec !== current) sec.classList.remove('spot'); });
    if (current) current.classList.add('spot');
  }

  function onScroll() {
    spotlight();
    const h = document.documentElement;
    const max = h.scrollHeight - h.clientHeight;
    const pct = max > 0 ? (h.scrollTop / max) * 100 : 0;
    $('#progress').style.width = pct + '%';
    $('#focus-pct').textContent = Math.round(pct) + '%';
  }

  const CODE_KEYS = { Slash: '/', BracketLeft: '[', BracketRight: ']', Equal: '+', Minus: '-', NumpadAdd: '+', NumpadSubtract: '-' };
  function shortcutKey(e) {
    if (e.code && e.code.startsWith('Key')) return e.code.slice(3).toLowerCase();
    return CODE_KEYS[e.code] || e.key;
  }

  // ---------------------------------------------------------------- events
  function bind() {
    // Internal doc links anywhere on the page.
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[data-path]');
      if (a && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
        e.preventDefault();
        openFile(a.dataset.path, { hash: a.dataset.hash || '' });
      }
      if (!e.target.closest('.popover-wrap')) $('#settings').hidden = true;
    });

    $('#tree').addEventListener('click', (e) => {
      const btn = e.target.closest('.node');
      if (!btn) return;
      if (btn.dataset.path) return openFile(btn.dataset.path);
      const li = btn.parentElement;
      li.classList.toggle('collapsed');
      const p = btn.dataset.dir;
      li.classList.contains('collapsed') ? state.expanded.delete(p) : state.expanded.add(p);
      store.set(state.repo + '.expanded', [...state.expanded]);
    });

    $('#crumbs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-dir]');
      if (!b) return;
      if (!b.dataset.dir) { history.pushState({}, '', './'); return showWelcome(); }
      // Show the folder: open it in the tree and filter to it.
      if (inFocus()) setFocus(false);
      document.body.classList.remove('no-sidebar');
      $('#filter').value = b.dataset.dir + '/';
      renderTree();
      $('#filter').focus();
    });

    let filterTimer;
    $('#filter').addEventListener('input', () => { clearTimeout(filterTimer); filterTimer = setTimeout(renderTree, 80); });
    $('#branch-only').addEventListener('change', (e) => {
      state.branchOnly = e.target.checked;
      store.set(state.repo + '.branchOnly', state.branchOnly);
      renderTree();
      markActiveInTree();
    });
    $('#filter').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { $('#filter').value = ''; renderTree(); markActiveInTree(); $('#filter').blur(); }
      if (e.key === 'Enter') { const first = $('#tree .node.file'); if (first) openFile(first.dataset.path); }
    });
    $('#expand-all').addEventListener('click', () => {
      $$('#tree .node.dir').forEach((b) => state.expanded.add(b.dataset.dir));
      store.set(state.repo + '.expanded', [...state.expanded]); renderTree();
    });
    $('#collapse-all').addEventListener('click', () => {
      state.expanded.clear();
      if (state.current) expandTo(state.current);
      store.set(state.repo + '.expanded', [...state.expanded]); renderTree();
    });

    $('#theme-grid').addEventListener('click', (e) => {
      const c = e.target.closest('[data-theme-id]');
      if (c) setSetting('theme', c.dataset.themeId);
    });

    $('#doc').addEventListener('click', (e) => {
      const fold = e.target.closest('.sec-fold, .sec-pill');
      if (fold) {
        e.preventDefault();
        const sec = fold.closest('.md-sec');
        return setFolded(sec, !sec.classList.contains('folded'));
      }
      const btn = e.target.closest('.code-head button');
      if (btn) {
        const block = btn.closest('.code-block');
        if (btn.dataset.act === 'wrap') block.classList.toggle('wrap');
        else {
          copy($('code', block).textContent, 'Code copied');
          btn.innerHTML = ICON.check + '<span>Copied</span>';
          setTimeout(() => { btn.innerHTML = ICON.copy + '<span>Copy</span>'; }, 1500);
        }
        return;
      }
      const anchor = e.target.closest('a[href^="#"]');
      if (anchor) {
        e.preventDefault();
        const id = anchor.getAttribute('href').slice(1);
        history.replaceState(history.state, '', '?file=' + encodeURIComponent(state.current) + '#' + id);
        scrollToId(id);
        if (anchor.classList.contains('anchor')) copy(location.href, 'Section link copied');
      }
    });

    $('#doc-meta').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.act === 'copy-path') copy(state.rootName + '/' + state.current, 'Path copied');
      if (b.dataset.act === 'fold-all') foldAll(true);
      if (b.dataset.act === 'unfold-all') foldAll(false);
      if (b.dataset.act === 'copy-link') copy(location.origin + location.pathname + '?file=' + encodeURIComponent(state.current), 'Link copied');
    });

    $('#toc').addEventListener('click', (e) => {
      const a = e.target.closest('a');
      if (!a) return;
      e.preventDefault();
      history.replaceState(history.state, '', '?file=' + encodeURIComponent(state.current) + '#' + a.dataset.id);
      scrollToId(a.dataset.id);
      setActiveToc(a.dataset.id);
    });
    $('#to-top').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

    $('#toggle-sidebar').addEventListener('click', toggleSidebar);
    $('#toggle-fav').addEventListener('click', toggleFavorite);
    $('#toggle-source').addEventListener('click', () => state.current && setRaw(!state.showRaw));
    $('#toggle-focus').addEventListener('click', () => setFocus(!inFocus()));
    $('#exit-focus').addEventListener('click', () => setFocus(false));
    $$('.refresh-btn').forEach((b) => b.addEventListener('click', refreshDoc));
    document.addEventListener('mousemove', onFocusMouse, { passive: true });
    document.documentElement.addEventListener('mouseleave', () => { if (!$('#settings').hidden) return; document.body.classList.remove('show-header'); });
    // Leaving full screen with the browser's own Esc also leaves focus mode.
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && inFocus()) setFocus(false); });
    $('#open-palette').addEventListener('click', () => openPalette('files'));
    $('#open-settings').addEventListener('click', () => { $('#settings').hidden = !$('#settings').hidden; });
    $$('.seg').forEach((seg) => seg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) setSetting(seg.dataset.key, b.dataset.val);
    }));
    $('#size').addEventListener('input', (e) => setSetting('size', +e.target.value));

    // Palette.
    $('#palette').addEventListener('click', (e) => {
      if (e.target.id === 'palette') return closePalette();
      const tab = e.target.closest('.palette-tabs button');
      if (tab) { setPaletteMode(tab.dataset.mode); $('#palette-input').focus(); return; }
      const li = e.target.closest('li[data-i]');
      if (li) choosePalette(+li.dataset.i);
    });
    $('#palette-input').addEventListener('input', updatePalette);
    $('#palette-input').addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); movePalette(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); movePalette(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); choosePalette(); }
      else if (e.key === 'Escape') closePalette();
      else if (e.key === 'Tab') { e.preventDefault(); setPaletteMode(palette.mode === 'files' ? 'content' : 'files'); }
    });

    // Global keyboard shortcuts.
    document.addEventListener('keydown', (e) => {
      const el = document.activeElement;
      const typing = /^(TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable
        || (el.tagName === 'INPUT' && !/^(range|checkbox|radio|button)$/.test(el.type));
      // Match the physical key (e.code), so shortcuts work on any keyboard layout (e.g. Arabic, where F types "ب").
      const k = shortcutKey(e);
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === 'f') { e.preventDefault(); return openPalette('content'); }
      if ((e.ctrlKey || e.metaKey) && (k === 'k' || k === 'p')) { e.preventDefault(); return openPalette('files'); }
      // F5 / Ctrl+R refresh the doc in place (a real reload would drop focus mode and full screen).
      // Ctrl+Shift+R still does a full browser reload.
      if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && !e.shiftKey && k === 'r')) { e.preventDefault(); return refreshDoc(); }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      switch (k) {
        case '/': e.preventDefault(); if (inFocus()) setFocus(false); document.body.classList.remove('no-sidebar'); document.body.classList.add('sidebar-open'); $('#filter').focus(); break;
        case '[': step(-1); break;
        case ']': step(1); break;
        case 'b': toggleSidebar(); break;
        case 'f': setFocus(!inFocus()); break;
        case 'r': $('#toggle-source').click(); break;
        case 'u': refreshDoc(); break;
        case 'z': foldAll(!$$('#doc .md-sec.folded').length); break;
        case 'o': toggleOutline(); break;
        case 's': toggleFavorite(); break;
        case 't': { const ids = DevToolsThemes.list.map((x) => x.id); setSetting('theme', ids[(ids.indexOf(themeOf().id) + 1) % ids.length]); toast(`Theme: ${themeOf().label}`); break; }
        case '+': case '=': setSetting('size', Math.min(22, settings.size + 1)); break;
        case '-': setSetting('size', Math.max(14, settings.size - 1)); break;
        case 'Escape':
          if (state.highlight) clearHits();
          else if (inFocus() && document.body.classList.contains('show-toc')) { tocPinned = false; document.body.classList.remove('show-toc'); }
          else if (inFocus()) setFocus(false);
          $('#settings').hidden = true;
          document.body.classList.remove('sidebar-open');
          break;
      }
    });

    window.addEventListener('popstate', () => route(false));
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // ---------------------------------------------------------------- boot
  async function init() {
    applySettings();
    // Switching repo: the open doc belongs to the old repo, so start over on the new one's start page.
    DevToolsRepos.mount($('#repo-switcher'), { onChange() { location.href = './'; } });
    if (store.get('noSidebar', false)) document.body.classList.add('no-sidebar');
    bind();
    try {
      const tree = await api('api/tree');
      setRepo(tree);
      setFiles(tree.files);
      setBranch(tree.branch);
    } catch (e) {
      $('#doc').innerHTML = `<h1>Cannot reach the reader server</h1><p>Start it with <code>python3 DevTools/server.py</code> (${esc(e.message)}).</p>`;
      return;
    }
    state.favorites = state.favorites.filter((p) => state.byPath.has(p));
    route(false);
  }

  init();
})();
