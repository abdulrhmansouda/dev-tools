/* Book: a shelf of notebooks; each page takes writing on its lines, hand drawing and Excalidraw shapes. */
(() => {
  'use strict';
  const W = 600, H = 840;              // page units (strokes and shapes are stored in them)
  const LINES = 22;                    // ruled lines on a page (textarea: 22 x 32 px)
  const INKS = ['#1e3a8a', '#111827', '#b91c1c', '#15803d', '#7c3aed', '#ea580c'];
  const FILLS = { '#1e3a8a': '#a5d8ff', '#111827': '#e9ecef', '#b91c1c': '#ffc9c9', '#15803d': '#b2f2bb', '#7c3aed': '#d0bfff', '#ea580c': '#ffd8a8' };
  const EXCALIDRAW = 'https://unpkg.com/@excalidraw/excalidraw@0.17.6/dist/';
  const EXCALIDRAW_SCRIPTS = [
    'https://unpkg.com/react@18.3.1/umd/react.production.min.js',
    'https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js',
    EXCALIDRAW + 'excalidraw.production.min.js',
  ];

  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(key, fallback) { try { const v = localStorage.getItem('book.' + key); return v === null ? fallback : JSON.parse(v); } catch (e) { return fallback; } },
    set(key, val) { try { localStorage.setItem('book.' + key, JSON.stringify(val)); } catch (e) { /* private window */ } },
  };

  const state = {
    colors: [],
    books: [],           // the shelf: every book (folder: its folder's id, null outside any folder)
    folders: [],         // every folder: {id, name, parent, created}
    folder: new URLSearchParams(location.search).get('folder') || null,   // the open folder (Folders view)
    view: store.get('view', 'folders'),        // folders | all (every book in one list)
    sort: store.get('sort', 'updated-desc'),
    renaming: null,      // the folder whose name is being typed
    book: null,          // the open book: {id, name, color, pages: [...]}
    at: 0,               // index of the first page on screen
    active: null,        // the page you last touched (paste and Add page go there)
    mode: store.get('mode', 'write'),
    pen: store.get('pen', { color: INKS[0], width: 3 }),
    selected: new Set(), // ids of the selected shapes (all on one page)
    shapeTool: null,     // rectangle | diamond | ellipse | arrow | line while drawing one; null = select
    shapeStyle: store.get('shapeStyle', { stroke: INKS[0], fill: 'none' }),
    timers: new Map(),   // page id -> pending save
  };

  if (state.folder) state.view = 'folders';

  async function call(url, body) {
    const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  }

  let toastTimer;
  function toast(text, action) {
    let t = $('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.append(t); }
    t.textContent = text;
    if (action) {
      const b = document.createElement('button');
      b.textContent = action.label;
      b.onclick = () => { t.remove(); action.run(); };
      t.append(b);
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), action ? 7000 : 3200);
  }

  const status = (text) => { $('#status').textContent = text; };

  function when(t, short) {
    if (!t) return '';
    const d = new Date(t * 1000);
    if (short && d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleString(undefined, short
      ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
      : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function ago(t) {
    if (!t) return 'nothing written yet';
    const s = Date.now() / 1000 - t;
    if (s < 60) return 'written just now';
    if (s < 3600) return `written ${Math.round(s / 60)} min ago`;
    if (s < 86400) return `written ${Math.round(s / 3600)} h ago`;
    if (s < 86400 * 30) return `written ${Math.round(s / 86400)} days ago`;
    return 'written ' + new Date(t * 1000).toLocaleDateString();
  }

  // ---------------------------------------------------------------- theme
  $('#theme').addEventListener('click', () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('devtools.theme', root.dataset.theme); } catch (e) { /* private window */ }
  });

  // ---------------------------------------------------------------- shelf
  // Works like the galleries of Excalidraw and Workflows: folders (or all books in one list), sorting, search,
  // drag onto a folder, "Move to a folder" and right-click menus. Here a folder can also hold folders.
  const folderOf = (id) => state.folders.find((f) => f.id === id);
  const bookOf = (id) => state.books.find((b) => b.id === id);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const openFolderHere = () => (state.view === 'folders' ? state.folder : null);
  const shelfUrl = (folder) => (folder ? `./?folder=${encodeURIComponent(folder)}` : './');

  // The folders from the top down to `id`: [Study, DB].
  function folderPath(id) {
    const path = [];
    for (let f = folderOf(id); f && path.length < 100; f = folderOf(f.parent)) path.unshift(f);
    return path;
  }
  const pathName = (id) => folderPath(id).map((f) => f.name).join(' / ');
  const isInside = (id, folder) => folderPath(id).some((f) => f.id === folder);   // `folder` itself counts

  const booksIn = (id) => state.books.filter((b) => (b.folder || null) === id);
  const foldersIn = (id) => state.folders.filter((f) => (f.parent || null) === id);
  const booksUnder = (id) => state.books.filter((b) => isInside(b.folder, id));   // at any depth

  // Sorting: a book by when you last wrote in it, its creation, name or pages; a folder by the newest book in it.
  const bookUpdated = (b) => b.last_written || b.created;
  const folderUpdated = (f) => { const books = booksUnder(f.id); return books.length ? Math.max(...books.map(bookUpdated)) : f.created; };
  function sorted(items, isFolder) {
    const [key, dir] = state.sort.split('-');
    const val = (x) => (key === 'created' ? x.created
      : key === 'size' ? (isFolder ? booksUnder(x.id).length : x.pages)
      : isFolder ? folderUpdated(x) : bookUpdated(x));
    const sign = dir === 'asc' ? 1 : -1;
    return [...items].sort((a, b) => sign * (key === 'name' ? collator.compare(a.name, b.name) : val(a) - val(b)) || collator.compare(a.name, b.name));
  }

  // What a folder holds: "3 books · 1 folder".
  function holds(id) {
    const books = booksUnder(id).length, folders = state.folders.filter((f) => f.id !== id && isInside(f.id, id)).length;
    return [books || !folders ? plural(books, 'book') : '', folders ? plural(folders, 'folder') : ''].filter(Boolean).join(' · ');
  }

  async function loadShelf() {
    const data = await call('api/books');
    state.colors = data.colors;
    state.books = data.books;
    state.folders = data.folders;
    if (state.book) return;                                                  // a book was opened meanwhile
    if (state.folder && !folderOf(state.folder)) return openFolder(null, true);   // deleted meanwhile
    renderShelf();
  }

  const renameInput = (f) => `<input value="${esc(f.name)}" maxlength="120" aria-label="Folder name" data-rename-input>`;

  function bookCard(b, showFolder) {
    const f = showFolder && folderOf(b.folder);
    return `
      <a class="cover${b.direction === 'rtl' ? ' rtl' : ''}" style="--c:${esc(b.color)}" href="?book=${esc(b.id)}" data-id="${esc(b.id)}" draggable="true" title="Open ${esc(b.name)}">
        <span class="label"><b dir="auto">${esc(b.name)}</b><small>${plural(b.pages, 'page')}${b.written_pages ? ` · ${b.written_pages} written` : ''}</small>
          ${f ? `<span class="in-folder" title="In the folder ${esc(pathName(f.id))}">${ICONS.folder}<span dir="auto">${esc(f.name)}</span></span>` : ''}</span>
        <span class="when">${esc(ago(b.last_written))}</span>
        <span class="cover-actions">
          <button type="button" data-act="edit" title="Edit: name, side it opens from, cover colour">${ICONS.edit}</button>
          <button type="button" data-act="move" title="Move to a folder">${ICONS.move}</button>
          <button type="button" data-act="delete" title="Delete this book">${ICONS.del}</button>
        </span>
      </a>`;
  }

  function folderCard(f) {
    const books = sorted(booksUnder(f.id), false);
    const renaming = state.renaming === f.id;
    const empty = !books.length && !foldersIn(f.id).length;
    return `
      <a class="folder" href="${esc(shelfUrl(f.id))}" data-folder="${esc(f.id)}" draggable="${!renaming}">
        <span class="thumb">${books.length
          ? books.slice(0, 4).map((b) => `<i class="mini${b.direction === 'rtl' ? ' rtl' : ''}" style="--c:${esc(b.color)}"></i>`).join('')
          : `<span class="blank">${ICONS.folder}${empty ? 'Empty folder' : ''}</span>`}</span>
        <span class="info">
          <span class="name" title="${esc(f.name)}">${ICONS.folder}${renaming ? renameInput(f) : `<span dir="auto">${esc(f.name)}</span>`}</span>
          <span class="sub">${holds(f.id)}</span>
        </span>
        <span class="cover-actions">
          <button type="button" data-act="rename" title="Rename the folder">${ICONS.edit}</button>
          <button type="button" data-act="move" title="Move into another folder">${ICONS.move}</button>
          <button type="button" data-act="delete-folder" title="Delete the folder (its books stay)">${ICONS.del}</button>
        </span>
      </a>`;
  }

  function renderCrumbs() {
    const path = folderPath(openFolderHere());
    const f = path.pop();
    $('#crumbs').hidden = !f;
    $('#crumbs').innerHTML = !f ? '' : `
      <a href="./" data-to="" title="Back to all folders (drop a book here to take it out of its folder)">${ICONS.prev}My books</a>
      ${path.map((p) => `<span class="sep">/</span><a href="${esc(shelfUrl(p.id))}" data-to="${esc(p.id)}" dir="auto">${esc(p.name)}</a>`).join('')}
      <span class="sep">/</span>
      <span class="here">${ICONS.folder}${state.renaming === f.id ? renameInput(f) : `<span dir="auto">${esc(f.name)}</span>`}</span>
      <span class="count">${holds(f.id)}</span>
      <button type="button" class="btn small" data-act="rename">${ICONS.edit}Rename</button>
      <button type="button" class="btn small danger" data-act="delete-folder" title="Delete the folder (what it holds moves up one level)">${ICONS.del}Delete folder</button>`;
    document.title = f ? `${f.name} · Book` : 'Book';
  }

  function renderShelf() {
    const here = openFolderHere();
    const q = $('#q').value.trim().toLowerCase();
    const matches = (x) => x.name.toLowerCase().includes(q);
    document.querySelectorAll('#view button').forEach((b) => b.classList.toggle('on', b.dataset.view === state.view));
    renderCrumbs();
    const newCard = q ? '' : `<button type="button" class="cover new" data-new>${ICONS.add}New book${here ? ' here' : ''}</button>`;
    let folders = [], books;
    if (state.view === 'all') books = state.books.filter(matches);
    else if (q) {   // searching looks in every folder under the open one
      folders = state.folders.filter((f) => matches(f) && (!here || (f.id !== here && isInside(f.id, here))));
      books = (here ? booksUnder(here) : state.books).filter(matches);
    } else { folders = foldersIn(here); books = booksIn(here); }
    const showFolder = state.view === 'all' || !!q;
    const section = q ? 'Books' : here ? 'Books in this folder' : 'Books outside a folder';
    let note = '';
    if (q && !folders.length && !books.length) note = 'Nothing matches your search.';
    else if (here && !folders.length && !books.length) note = 'This folder is empty. Make a new book here, or drag books onto the folder.';
    $('#covers').innerHTML =
      (folders.length ? `<h2 class="section">Folders</h2>${sorted(folders, true).map(folderCard).join('')}` : '')
      + (folders.length && (newCard || books.length) ? `<h2 class="section">${section}</h2>` : '')
      + newCard + sorted(books, false).map((b) => bookCard(b, showFolder)).join('')
      + (note ? `<p class="empty">${note}</p>` : '');
    const input = $('#shelf [data-rename-input]');
    if (input) { input.focus(); input.select(); }
  }

  // ---- folders: open, create, rename, delete, move books and folders in and out
  function openFolder(id, replace) {
    state.folder = id || null;
    state.renaming = null;
    closeMenu();
    const url = shelfUrl(openFolderHere());
    if (url !== './' + location.search) history[replace ? 'replaceState' : 'pushState'](null, '', url);
    renderShelf();
    $('#shelf').scrollTop = 0;
  }

  function setView(view) {
    state.view = view;
    store.set('view', view);
    openFolder(state.folder, true);
  }

  async function newFolder() {
    try {
      const f = await call('api/folder-create', { name: 'New folder', parent: openFolderHere() || '' });
      state.folders.push(f);
      $('#q').value = '';
      if (state.view !== 'folders') { state.folder = null; setView('folders'); }
      state.renaming = f.id;   // name it right away
      renderShelf();
    } catch (e) { toast('Could not create the folder: ' + e.message); }
  }

  function rename(id) { state.renaming = id; renderShelf(); }

  async function finishRename(input, save) {
    const f = folderOf(state.renaming);
    state.renaming = null;
    const name = input.value.trim();
    if (save && f && name && name !== f.name) {
      try { Object.assign(f, await call('api/folder-rename', { id: f.id, name })); } catch (e) { toast('Could not rename: ' + e.message); }
    }
    if (!state.renaming) renderShelf();   // unless another rename started meanwhile
  }

  async function deleteFolder(id) {
    const f = folderOf(id);
    if (!f) return;
    const held = booksIn(id).length || foldersIn(id).length;
    const up = f.parent ? `move up to "${folderOf(f.parent).name}"` : 'stay, outside any folder';
    if (!confirm(`Delete the folder "${f.name}"?${held ? `\n\nWhat it holds (${holds(id).replace(' · ', ' and ')}) will ${up}.` : ''}`)) return;
    try {
      await call('api/folder-delete', { id });
      if (state.folder === id) openFolder(f.parent, true);
      await loadShelf();
      toast(`Folder "${f.name}" deleted`);
    } catch (e) { toast(e.message); }
  }

  async function deleteBook(b) {
    if (!confirm(`Delete "${b.name}" and its ${plural(b.pages, 'page')}? This cannot be undone.`)) return;
    try { await call('api/book-delete', { id: b.id }); await loadShelf(); } catch (e) { toast(e.message); }
  }

  // Puts a book, or a folder, in a folder ('' = outside any folder).
  async function moveTo(id, to) {
    const folder = folderOf(id), item = folder || bookOf(id);
    if (!item) return;
    const from = (folder ? item.parent : item.folder) || '';
    if (from === (to || '')) return;
    const send = (target) => (folder ? call('api/folder-move', { id, parent: target }) : call('api/move', { ids: [id], folder: target }));
    try {
      await send(to || '');
      await loadShelf();
      toast(to ? `"${item.name}" moved to ${folderOf(to).name}` : `"${item.name}" taken out of the folder`, {
        label: 'Undo',
        run: async () => { try { await send(from); await loadShelf(); } catch (e) { toast(e.message); } },
      });
    } catch (e) { toast('Could not move it: ' + e.message); }
  }

  // ---- menus: "Move to a folder" and right-click (shift + right-click: the browser's menu)
  function moveMenu(id, x, y) {
    const folder = folderOf(id), item = folder || bookOf(id);
    const cur = (folder ? item.parent : item.folder) || '';
    const entry = (to, label, icon) => ({ icon, label, on: cur === to, run: () => moveTo(id, to) });
    openMenu(x, y, [
      { head: 'Move to' },
      entry('', 'No folder (My books)', ICONS.book),
      ...state.folders.filter((f) => !folder || !isInside(f.id, id))   // a folder cannot go inside itself
        .map((f) => entry(f.id, pathName(f.id), ICONS.folder)).sort((a, b) => collator.compare(a.label, b.label)),
      '-',
      { icon: ICONS.add, label: 'New folder…', run: async () => {
        const name = prompt('Name of the new folder', 'New folder');
        if (!name || !name.trim()) return;
        try {
          const f = await call('api/folder-create', { name, parent: openFolderHere() || '' });
          state.folders.push(f);
          await moveTo(id, f.id);
        } catch (e) { toast(e.message); }
      } },
    ]);
  }

  $('#shelf').addEventListener('contextmenu', (e) => {
    if (e.shiftKey || e.target.closest('input, select')) return;
    e.preventDefault();
    const x = e.clientX, y = e.clientY;
    const card = e.target.closest('[data-id], [data-folder]');
    const newTab = (url) => ({ icon: ICONS.copy, label: 'Open in a new tab', run: () => window.open(url, '_blank') });
    if (card && card.dataset.folder) {
      const f = folderOf(card.dataset.folder);
      return openMenu(x, y, [
        { head: f.name },
        { icon: ICONS.folder, label: 'Open', run: () => showFolder(f.id) },
        newTab(shelfUrl(f.id)),
        '-',
        { icon: ICONS.add, label: 'New book in this folder', run: () => bookDialog(null, f.id) },
        { icon: ICONS.edit, label: 'Rename', run: () => rename(f.id) },
        { icon: ICONS.move, label: 'Move to a folder…', run: () => moveMenu(f.id, x, y) },
        '-',
        { icon: ICONS.del, label: 'Delete folder (keeps its books)', danger: true, run: () => deleteFolder(f.id) },
      ]);
    }
    if (card) {
      const b = bookOf(card.dataset.id), f = folderOf(b.folder);
      return openMenu(x, y, [
        { head: b.name },
        { icon: ICONS.book, label: 'Open', run: () => openBook(b.id, 1, true) },
        newTab('?book=' + encodeURIComponent(b.id)),
        ...(f && f.id !== openFolderHere() ? [{ icon: ICONS.folder, label: `Show in ${f.name}`, run: () => showFolder(f.id) }] : []),
        '-',
        { icon: ICONS.edit, label: 'Edit…', run: () => bookDialog(b) },
        { icon: ICONS.move, label: 'Move to a folder…', run: () => moveMenu(b.id, x, y) },
        '-',
        { icon: ICONS.del, label: 'Delete this book', danger: true, run: () => deleteBook(b) },
      ]);
    }
    const here = openFolderHere();
    openMenu(x, y, [
      { icon: ICONS.add, label: here ? 'New book here' : 'New book', run: () => bookDialog() },
      { icon: ICONS.folder, label: here ? 'New folder here' : 'New folder', run: newFolder },
      '-',
      { icon: ICONS.folder, label: 'Show folders', on: state.view === 'folders', run: () => setView('folders') },
      { icon: ICONS.book, label: 'Show all books', on: state.view === 'all', run: () => setView('all') },
      ...(here ? ['-',
        { icon: ICONS.edit, label: 'Rename this folder', run: () => rename(here) },
        { icon: ICONS.prev, label: 'Back to all folders', run: () => openFolder(null) }] : []),
    ]);
  });
  $('#shelf').addEventListener('scroll', closeMenu, { passive: true });

  // Opens a folder from anywhere: also from a search or from All books.
  function showFolder(id) {
    state.view = 'folders';
    store.set('view', state.view);
    $('#q').value = '';
    openFolder(id);
  }

  // ---- clicks and keys
  $('#shelf').addEventListener('click', (e) => {
    if (e.target.closest('[data-rename-input]')) return e.preventDefault();
    if (e.target.closest('[data-new]')) return bookDialog();
    const card = e.target.closest('[data-id], [data-folder]');
    const act = e.target.closest('[data-act]');
    if (act) {
      e.preventDefault();
      const id = card ? card.dataset.id || card.dataset.folder : state.folder;   // no card: the buttons next to the path
      const r = act.getBoundingClientRect();
      return { edit: () => bookDialog(bookOf(id)), move: () => moveMenu(id, r.right - 230, r.bottom + 6), delete: () => deleteBook(bookOf(id)),
        rename: () => rename(id), 'delete-folder': () => deleteFolder(id) }[act.dataset.act]();
    }
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;   // the link opens in a new tab / window
    const crumb = e.target.closest('[data-to]');
    if (!card && !crumb) return;
    e.preventDefault();
    if (crumb) openFolder(crumb.dataset.to);
    else if (card.dataset.folder) showFolder(card.dataset.folder);
    else openBook(card.dataset.id, 1, true);
  });
  $('#shelf').addEventListener('keydown', (e) => {
    const input = e.target.closest('[data-rename-input]');
    if (!input) return;
    if (e.key === 'Enter') { e.preventDefault(); finishRename(input, true); }
    if (e.key === 'Escape') finishRename(input, false);
  });
  $('#shelf').addEventListener('focusout', (e) => { if (state.renaming && e.target.closest('[data-rename-input]')) finishRename(e.target, true); });
  document.addEventListener('keydown', (e) => {
    if (state.book || document.querySelector('dialog[open], .menu') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // e.code: the same keys on an Arabic keyboard
    const run = { KeyN: () => bookDialog(), KeyF: newFolder, Slash: () => $('#q').focus() }[e.code];
    if (run) { e.preventDefault(); run(); }
  });
  $('#q').addEventListener('input', renderShelf);
  $('#view').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });
  $('#sort').value = state.sort;
  $('#sort').addEventListener('change', (e) => { state.sort = e.target.value; store.set('sort', state.sort); renderShelf(); });
  $('#new-folder').addEventListener('click', newFolder);
  $('#new-book').addEventListener('click', () => bookDialog());

  // ---- drag a book or a folder onto a folder (or onto a folder in the path, to take it out)
  let dragged = null;
  function endDrag() {
    dragged = null;
    document.body.classList.remove('moving');
    document.querySelectorAll('.drop-on').forEach((x) => x.classList.remove('drop-on'));
  }
  // The folder under the mouse that takes what is dragged: {el, to}.
  function dropTarget(e) {
    const el = dragged && e.target.closest('.folder, [data-to]');
    if (!el) return null;
    const to = el.dataset.folder || el.dataset.to || '';
    return folderOf(dragged) && isInside(to, dragged) ? null : { el, to };
  }
  $('#shelf').addEventListener('dragstart', (e) => {
    const card = e.target.closest && e.target.closest('[data-id], [data-folder]');
    if (!card) return;
    dragged = card.dataset.id || card.dataset.folder;
    e.dataTransfer.setData('application/x-devtools-book', dragged);
    e.dataTransfer.effectAllowed = 'move';
    document.body.classList.add('moving');
    closeMenu();
  });
  $('#shelf').addEventListener('dragend', endDrag);
  $('#shelf').addEventListener('dragover', (e) => {
    const t = dropTarget(e);
    document.querySelectorAll('.drop-on').forEach((x) => { if (!t || x !== t.el) x.classList.remove('drop-on'); });
    if (!t) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    t.el.classList.add('drop-on');
  });
  $('#shelf').addEventListener('drop', (e) => {
    const t = dropTarget(e), id = dragged;
    if (!t) return;
    e.preventDefault();
    endDrag();
    moveTo(id, t.to);
  });

  // The Folder field of the book dialog.
  function folderOptions(selected) {
    const opts = state.folders.map((f) => ({ id: f.id, label: pathName(f.id) })).sort((a, b) => collator.compare(a.label, b.label));
    return '<option value="">No folder</option>'
      + opts.map((o) => `<option value="${esc(o.id)}"${o.id === selected ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  }

  // New book, or rename / recolour one.
  function bookDialog(book, folder = openFolderHere()) {
    const dlg = $('#book-dialog'), form = $('#book-form');
    let color = book ? book.color : state.colors[Math.floor(Math.random() * state.colors.length)] || '#b45309';
    let direction = book ? book.direction : store.get('direction', 'ltr');
    $('#book-dialog-title').textContent = book ? 'Edit book' : 'New book';
    form.name.value = book ? book.name : '';
    $('#book-folder').innerHTML = folderOptions(book ? book.folder : folder);
    const paint = () => {
      $('#cover-colors').innerHTML = state.colors.map((c) => `<button type="button" class="${c === color ? 'on' : ''}" style="--c:${c}" data-color="${c}" title="Cover colour"></button>`).join('');
      document.querySelectorAll('#directions button').forEach((b) => b.classList.toggle('on', b.dataset.direction === direction));
    };
    paint();
    $('#cover-colors').onclick = (e) => { const b = e.target.closest('[data-color]'); if (b) { color = b.dataset.color; paint(); } };
    $('#directions').onclick = (e) => { const b = e.target.closest('[data-direction]'); if (b) { direction = b.dataset.direction; paint(); } };
    $('#book-cancel').onclick = () => dlg.close();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const name = form.name.value.trim();
      if (!name) return;
      const inFolder = form.folder.value || null;
      dlg.close();
      if (book) {
        await call('api/book-update', { id: book.id, name, color, direction, folder: inFolder });
        if (state.book && state.book.id === book.id) { Object.assign(state.book, { name, color, direction, folder: inFolder }); showCrumb(); render(); }
        else loadShelf();
      } else {
        store.set('direction', direction);   // the next new book starts from the same side
        const r = await call('api/book-create', { name, color, direction, folder: inFolder });
        openBook(r.id, 1, true);
      }
    };
    dlg.showModal();
    form.name.focus();
  }

  // ---------------------------------------------------------------- open book
  // push: a new entry in the browser's history, so Back returns to the shelf.
  async function openBook(id, pageNo, push) {
    try { state.book = await call('api/book?id=' + encodeURIComponent(id)); }
    catch (e) { toast(e.message); return showShelf(); }
    if (push) history.pushState(null, '', `?book=${encodeURIComponent(id)}`);
    state.book.pages.forEach((p) => { p._undo = []; });
    const index = Math.max(0, Math.min(state.book.pages.length - 1, (pageNo || 1) - 1));
    $('#shelf').hidden = true;
    $('#reader').hidden = false;
    $('#tools').hidden = false;
    state.at = startOf(index);              // after the reader shows: one or two pages depends on its width
    state.active = state.book.pages[index];
    showCrumb();
    setMode(state.mode);
    render();
  }

  function showShelf() {
    state.book = null;
    $('#reader').hidden = true;
    $('#tools').hidden = true;
    $('#crumb').hidden = true;
    $('#shelf').hidden = false;
    status('');
    $('.brand').href = './';
    const url = shelfUrl(openFolderHere());
    if (url !== './' + location.search) history.replaceState(null, '', url);
    loadShelf().catch((e) => toast(e.message));
  }

  // Back / forward: between folders, and between a book and the shelf.
  window.addEventListener('popstate', async () => {
    const q = new URLSearchParams(location.search);
    closeMenu();
    if (state.book) await flush();
    if (q.get('book')) return openBook(q.get('book'), parseInt(q.get('page'), 10) || 1);
    state.folder = q.get('folder') || null;
    state.renaming = null;
    if (state.folder) state.view = 'folders';
    if (state.book) showShelf(); else renderShelf();
  });

  function showCrumb() {
    const c = $('#crumb');
    c.hidden = false;
    c.textContent = state.book.name;
    c.title = 'Rename this book';
    c.dir = 'auto';
    document.title = `${state.book.name} · Book`;
    $('.brand').href = shelfUrl(state.book.folder);   // back to its folder
  }
  $('#crumb').addEventListener('click', () => bookDialog(state.book));

  // ---------------------------------------------------------------- layout
  const wide = () => $('#desk').clientWidth >= 900;
  const startOf = (index) => (wide() ? index - (index % 2) : index);
  const visible = () => state.book.pages.slice(state.at, state.at + (wide() ? 2 : 1));

  function fit() {
    const desk = $('#desk'), spread = $('#spread');
    const cs = getComputedStyle(desk);
    const w = desk.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const h = desk.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const s = Math.max(0.2, Math.min(w / (wide() ? 2 * W : W), h / H, 1.5));
    spread.style.setProperty('--s', s);
    spread.style.transform = `translate(-50%, -50%) scale(${s})`;
  }

  let lastWide = null;
  window.addEventListener('resize', () => {
    if (!state.book) return;
    if (wide() !== lastWide) { state.at = startOf(state.book.pages.indexOf(state.active)); render(); }
    else fit();
  });

  function render(flip) {
    const book = state.book, spread = $('#spread');
    lastWide = wide();
    const rtl = book.direction === 'rtl';
    const pages = visible();
    spread.innerHTML = '';
    spread.classList.toggle('rtl', rtl);
    $('#reader').classList.toggle('rtl', rtl);
    // The first page of a spread sits on the side the book opens from.
    const side = (i) => (!lastWide ? 'single' : (i === 0) !== rtl ? 'left' : 'right');
    const place = (el) => (rtl ? spread.prepend(el) : spread.append(el));
    pages.forEach((p, i) => place(pageEl(p, side(i))));
    if (lastWide && pages.length === 1) {   // an odd last page: the other side is an empty sheet
      const blank = document.createElement('div');
      blank.className = `page ${side(1)} blank`;
      blank.innerHTML = '<div style="display:grid;place-items:center;height:100%"><button class="btn" data-add-here>+ Add a page</button></div>';
      place(blank);
    }
    if (flip && rtl) flip = flip === 'flip-next' ? 'flip-prev' : 'flip-next';   // pages turn the other way
    if (flip) { spread.classList.remove('flip-next', 'flip-prev'); void spread.offsetWidth; spread.classList.add(flip); }
    fit();
    const first = state.at + 1, last = state.at + pages.length;
    $('#where').textContent = `${first === last ? `Page ${first}` : `Pages ${first}–${last}`} of ${book.pages.length}`;
    $('#prev').disabled = state.at === 0;
    $('#prev').title = `Previous page (${rtl ? '→' : '←'})`;
    $('#next').title = `Next page (${rtl ? '←' : '→'})`;
    $('#delete-page').disabled = book.pages.length === 1;
    if (!pages.includes(state.active)) state.active = pages[0];
    history.replaceState(null, '', `?book=${encodeURIComponent(book.id)}&page=${first}`);
  }

  // ---------------------------------------------------------------- a page
  function pageEl(page, side) {
    const el = document.createElement('div');
    el.className = `page ${side}`;
    el.dataset.id = page.id;
    el.innerHTML = `
      <div class="rules"></div><div class="margin"></div>
      <div class="meta"></div>
      <textarea spellcheck="false" dir="auto" aria-label="Page ${page.position}"></textarea>
      <div class="shapes"></div>
      <svg class="ink" viewBox="0 0 ${W} ${H}"></svg>
      <div class="num">${page.position}</div>`;
    meta(el, page);
    const ta = $('textarea', el);
    ta.dir = state.book.direction;                 // an empty line starts on the book's side; each line still follows its own text
    ta.value = page.text;
    page._good = page.text;
    ta.addEventListener('focus', () => { state.active = page; });
    ta.addEventListener('input', () => onType(ta, page));
    ta.addEventListener('keydown', (e) => onTypeKey(e, ta, page));
    drawShapes(el, page);
    drawInk(el, page);
    el.addEventListener('pointerdown', (e) => onPagePointer(e, el, page));
    return el;
  }

  function pageView(page) {
    return document.querySelector(`.page[data-id="${CSS.escape(page.id)}"]`);
  }

  // The time you wrote on the page (set by the server the first time it gets content).
  function meta(el, page) {
    const m = $('.meta', el);
    if (!page.written) { m.innerHTML = '<span class="empty-note">empty page</span>'; return; }
    const edited = page.updated && page.updated - page.written > 60 ? `<span class="edited">edited ${esc(when(page.updated, true))}</span>` : '';
    m.innerHTML = `<span title="First written on this page">${esc(when(page.written))}</span>${edited}`;
  }

  // ---------------------------------------------------------------- writing
  let fullWarned = 0;
  function onType(ta, page) {
    if (ta.scrollHeight > ta.clientHeight + 2 || ta.value.split('\n').length > LINES) {
      const atEnd = ta.selectionStart >= ta.value.length - 1;
      const caret = Math.min(ta.selectionStart - 1, page._good.length);
      ta.value = page._good;                          // the page is full: keep what fits
      ta.setSelectionRange(caret, caret);
      if (atEnd) { ta.blur(); return goTo(state.book.pages.indexOf(page) + 1, { focus: true, create: true }); }
      if (Date.now() - fullWarned > 4000) { toast('This page is full: go on on the next page'); fullWarned = Date.now(); }
      return;
    }
    page._good = ta.value;
    page.text = ta.value;
    scheduleSave(page);
  }

  function onTypeKey(e, ta, page) {
    const atEnd = ta.selectionStart === ta.value.length;
    if (e.key === 'Enter' && atEnd && ta.value.split('\n').length >= LINES) {
      e.preventDefault();
      ta.blur();                                      // what you type next belongs to the next page
      goTo(state.book.pages.indexOf(page) + 1, { focus: true, create: true });
    } else if (e.key === 'Backspace' && ta.selectionStart === 0 && ta.selectionEnd === 0) {
      const i = state.book.pages.indexOf(page);
      if (i > 0) { e.preventDefault(); goTo(i - 1, { focus: 'end' }); }
    }
  }

  // ---------------------------------------------------------------- drawing
  function pathOf(points) {
    if (points.length === 1) return `M${points[0][0]} ${points[0][1]}l0.1 0`;
    let d = `M${points[0][0]} ${points[0][1]}`;
    for (let i = 1; i < points.length - 1; i++) {
      const [x, y] = points[i], [nx, ny] = points[i + 1];
      d += `Q${x} ${y} ${((x + nx) / 2).toFixed(1)} ${((y + ny) / 2).toFixed(1)}`;
    }
    const [lx, ly] = points[points.length - 1];
    return d + `L${lx} ${ly}`;
  }

  function strokeEl(s) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', pathOf(s.points));
    p.setAttribute('stroke', s.color);
    p.setAttribute('stroke-width', s.width);
    return p;
  }

  function drawInk(el, page) {
    const svg = $('svg.ink', el);
    svg.innerHTML = '';
    page.strokes.forEach((s) => svg.append(strokeEl(s)));
  }

  function pointOf(e, el) {
    const r = el.getBoundingClientRect();
    return [+((e.clientX - r.left) / r.width * W).toFixed(1), +((e.clientY - r.top) / r.height * H).toFixed(1)];
  }

  function distToSegment([px, py], [ax, ay], [bx, by]) {
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function eraseAt(page, p) {
    const before = page.strokes.length;
    page.strokes = page.strokes.filter((s) => {
      const reach = 8 + s.width / 2;
      if (s.points.length === 1) return Math.hypot(p[0] - s.points[0][0], p[1] - s.points[0][1]) > reach;
      for (let i = 1; i < s.points.length; i++) if (distToSegment(p, s.points[i - 1], s.points[i]) <= reach) return false;
      return true;
    });
    return page.strokes.length !== before;
  }

  function onPagePointer(e, el, page) {
    state.active = page;
    if (e.target.closest('[data-add-here]')) return;
    if (state.mode === 'draw' || state.mode === 'erase') return inkPointer(e, el, page);
    if (state.mode === 'shapes') return state.shapeTool ? placePointer(e, el, page) : shapePointer(e, el, page);
  }

  function inkPointer(e, el, page) {
    if (!e.target.closest('svg.ink') || e.button > 0) return;
    e.preventDefault();
    const svg = $('svg.ink', el);
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* not an active pointer */ }
    snapshot(page);
    let changed = false, path = null, stroke = null;
    if (state.mode === 'draw') {
      stroke = { color: state.pen.color, width: state.pen.width, points: [pointOf(e, el)] };
      page.strokes.push(stroke);
      path = strokeEl(stroke);
      svg.append(path);
      changed = true;
    } else if (eraseAt(page, pointOf(e, el))) { drawInk(el, page); changed = true; }

    const move = (ev) => {
      const p = pointOf(ev, el);
      if (stroke) {
        const last = stroke.points[stroke.points.length - 1];
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1.5) return;
        stroke.points.push(p);
        path.setAttribute('d', pathOf(stroke.points));
      } else if (eraseAt(page, p)) { drawInk(el, page); changed = true; }
    };
    const up = () => {
      svg.removeEventListener('pointermove', move);
      svg.removeEventListener('pointerup', up);
      svg.removeEventListener('pointercancel', up);
      if (changed) scheduleSave(page, 200);
      else page._undo.pop();
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
  }

  // ---------------------------------------------------------------- shapes on a page
  const svgUrl = (svg) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

  function drawShapes(el, page) {
    const layer = $('.shapes', el);
    const only = state.selected.size === 1;
    layer.innerHTML = page.shapes.map((s) => `
      <div class="shape${state.selected.has(s.id) ? ` sel${only ? ' only' : ''}` : ''}" data-shape="${esc(s.id)}" style="left:${s.x}px;top:${s.y}px;width:${s.w}px;height:${s.h}px">
        <img src="${svgUrl(s.svg)}" alt="" draggable="false">
        <button class="x" data-remove title="Delete (Delete key)">✕</button><span class="rs" title="Drag to resize"></span>
      </div>`).join('');
  }

  // The selection: shapes of one page (Shift / Ctrl + click adds, a box on an empty spot selects several).
  const selectedOf = (page) => page.shapes.filter((s) => state.selected.has(s.id));
  const selectionPage = () => state.book && state.book.pages.find((p) => p.shapes.some((s) => state.selected.has(s.id)));

  function select(ids) {
    state.selected = new Set(ids ? [].concat(ids) : []);
    const only = state.selected.size === 1;
    document.querySelectorAll('.page .shape').forEach((n) => {
      const on = state.selected.has(n.dataset.shape);
      n.classList.toggle('sel', on);
      n.classList.toggle('only', on && only);
    });
    showSelectionStyle();
  }

  function removeShapes(page, ids) {
    const gone = new Set([].concat(ids));
    state.selected = new Set();
    changeShapes(page, (list) => { for (let i = list.length - 1; i >= 0; i--) if (gone.has(list[i].id)) list.splice(i, 1); });
    showSelectionStyle();
  }
  const removeShape = (page, id) => removeShapes(page, [id]);

  function shapePointer(e, el, page) {
    const node = e.target.closest('.shape');
    if (!node) return marquee(e, el, page);
    e.preventDefault();
    const shape = page.shapes.find((s) => s.id === node.dataset.shape);
    if (e.target.closest('[data-remove]')) return removeShapes(page, [...state.selected]);
    const adding = e.shiftKey || e.ctrlKey || e.metaKey;
    if (adding) {                                   // toggle it in the selection, on this page only
      const ids = selectedOf(page).map((s) => s.id);
      return select(ids.includes(shape.id) ? ids.filter((id) => id !== shape.id) : [...ids, shape.id]);
    }
    if (!state.selected.has(shape.id) || !selectedOf(page).length) select(shape.id);
    snapshot(page);
    const resize = !!e.target.closest('.rs') && state.selected.size === 1;
    const start = pointOf(e, el);
    const moving = selectedOf(page).map((s) => ({ s, x: s.x, y: s.y, w: s.w, h: s.h, node: $(`.shape[data-shape="${CSS.escape(s.id)}"]`, el) }));
    let moved = false;
    try { node.setPointerCapture(e.pointerId); } catch (err) { /* not an active pointer */ }
    const move = (ev) => {
      const p = pointOf(ev, el), dx = p[0] - start[0], dy = p[1] - start[1];
      moved = true;
      for (const m of moving) {
        if (resize) {
          m.s.w = Math.max(24, Math.min(W * 1.5, m.w + dx));
          m.s.h = m.s.w * (m.h / m.w);
        } else {
          m.s.x = Math.max(-m.s.w + 20, Math.min(W - 20, m.x + dx));
          m.s.y = Math.max(-m.s.h + 20, Math.min(H - 20, m.y + dy));
        }
        Object.assign(m.node.style, { left: m.s.x + 'px', top: m.s.y + 'px', width: m.s.w + 'px', height: m.s.h + 'px' });
      }
    };
    const up = () => {
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      if (moved) return scheduleSave(page, 200);
      page._undo.pop();
      if (state.selected.size > 1) select(shape.id);   // a click without dragging: just this one, like Excalidraw
    };
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up);
  }

  // Drag on an empty spot: a box; the shapes it touches get selected (Shift / Ctrl adds them to the selection).
  function marquee(e, el, page) {
    if (e.button > 0) return;
    const adding = e.shiftKey || e.ctrlKey || e.metaKey;
    const before = adding ? selectedOf(page).map((s) => s.id) : [];
    if (!adding) select(null);
    const start = pointOf(e, el);
    const box = document.createElement('div');
    box.className = 'marquee';
    el.append(box);
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* not an active pointer */ }
    const move = (ev) => {
      const [x1, y1] = pointOf(ev, el);
      const x = Math.min(start[0], x1), y = Math.min(start[1], y1), w = Math.abs(x1 - start[0]), h = Math.abs(y1 - start[1]);
      Object.assign(box.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
      const hit = page.shapes.filter((s) => s.x < x + w && s.x + s.w > x && s.y < y + h && s.y + s.h > y).map((s) => s.id);
      select([...new Set([...before, ...hit])]);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      box.remove();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  }

  function shapeAt(page, [x, y]) {
    for (let i = page.shapes.length - 1; i >= 0; i--) {   // the topmost first
      const s = page.shapes[i];
      if (x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) return s;
    }
    return null;
  }

  function changeShapes(page, change) {
    snapshot(page);
    change(page.shapes);
    const el = pageView(page);
    if (el) drawShapes(el, page);
    scheduleSave(page, 100);
  }

  function duplicateShapes(page, shapes) {
    const copies = shapes.map((s) => ({ ...s, id: Math.random().toString(36).slice(2, 10), x: s.x + 24, y: s.y + 24 }));
    state.selected = new Set(copies.map((c) => c.id));
    changeShapes(page, (list) => list.push(...copies));
  }

  // Front / back keep the selected shapes in their order among themselves.
  const toFront = (page, shapes) => changeShapes(page, (list) => { const keep = list.filter((s) => !shapes.includes(s)); list.splice(0, list.length, ...keep, ...list.filter((s) => shapes.includes(s))); });
  const toBack = (page, shapes) => changeShapes(page, (list) => { const keep = list.filter((s) => !shapes.includes(s)); list.splice(0, list.length, ...list.filter((s) => shapes.includes(s)), ...keep); });

  // ---------------------------------------------------------------- restyling the selection
  const CLOSED = new Set(['rectangle', 'diamond', 'ellipse']);
  const PASTELS = new Set(Object.values(FILLS));

  // The toolbar shows the colour and fill of the selected shape(s).
  function showSelectionStyle() {
    const page = selectionPage();
    const first = page && selectedOf(page)[0];
    const el = first && first.elements.find((x) => x.strokeColor);
    if (!el) return paintShapeStyle();
    const closed = first.elements.find((x) => CLOSED.has(x.type));
    const fill = !closed || closed.backgroundColor === 'transparent' ? 'none' : closed.fillStyle === 'solid' ? 'solid' : 'hachure';
    paintShapeStyle({ stroke: el.strokeColor, fill });
  }

  // A new colour or fill for every selected shape: change their Excalidraw elements and draw them again.
  async function restyle(change) {
    const page = selectionPage();
    if (!page) return false;
    const shapes = selectedOf(page);
    snapshot(page);
    status('Changing the style…');
    try {
      for (const shape of shapes) {
        const elements = shape.elements.map((x) => {
          const y = { ...x, version: (x.version || 1) + 1, updated: Date.now() };
          if (change.stroke && x.type !== 'image') {
            y.strokeColor = change.stroke;
            if (PASTELS.has(x.backgroundColor)) y.backgroundColor = FILLS[change.stroke];   // keep the fill matching the stroke
          }
          if (change.fill && CLOSED.has(x.type)) {
            y.backgroundColor = change.fill === 'none' ? 'transparent' : FILLS[y.strokeColor] || '#a5d8ff';
            y.fillStyle = change.fill === 'solid' ? 'solid' : 'hachure';
          }
          return y;
        });
        const r = await toSvg(elements);
        shape.elements = elements;
        shape.svg = r.svg;                         // same place and size on the page
      }
    } catch (err) { page._undo.pop(); status(''); toast('Could not change the style: ' + err.message); return true; }
    const el = pageView(page);
    if (el) drawShapes(el, page);
    scheduleSave(page, 100);
    return true;
  }

  // Drag on the page with a shape tool: a dashed preview, then the real shape drawn by Excalidraw.
  function placePointer(e, el, page) {
    if (e.button > 0) return;
    e.preventDefault();
    const tool = state.shapeTool, svg = $('svg.ink', el), start = pointOf(e, el);
    const NS = 'http://www.w3.org/2000/svg';
    const preview = document.createElementNS(NS, { rectangle: 'rect', ellipse: 'ellipse', diamond: 'polygon' }[tool] || 'line');
    preview.setAttribute('class', 'preview');
    preview.setAttribute('stroke', state.shapeStyle.stroke);
    svg.append(preview);
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* not an active pointer */ }
    let end = start;
    const paint = () => {
      const [x0, y0] = start, [x1, y1] = end;
      const x = Math.min(x0, x1), y = Math.min(y0, y1), w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
      if (tool === 'rectangle') Object.entries({ x, y, width: w, height: h, rx: 8 }).forEach(([k, v]) => preview.setAttribute(k, v));
      else if (tool === 'ellipse') Object.entries({ cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2 }).forEach(([k, v]) => preview.setAttribute(k, v));
      else if (tool === 'diamond') preview.setAttribute('points', `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`);
      else Object.entries({ x1: x0, y1: y0, x2: x1, y2: y1 }).forEach(([k, v]) => preview.setAttribute(k, v));
    };
    const move = (ev) => { end = pointOf(ev, el); paint(); };
    const up = () => {
      svg.removeEventListener('pointermove', move);
      svg.removeEventListener('pointerup', up);
      svg.removeEventListener('pointercancel', up);
      preview.remove();
      let [x0, y0] = start, [x1, y1] = end;
      if (Math.hypot(x1 - x0, y1 - y0) < 8) {   // a click: a shape of a default size
        if (tool === 'arrow' || tool === 'line') { x1 = x0 + 140; y1 = y0; }
        else { x0 -= 70; y0 -= 45; x1 = x0 + 140; y1 = y0 + 90; }
      }
      drawNewShape(page, tool, x0, y0, x1, y1);
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
  }

  async function drawNewShape(page, tool, x0, y0, x1, y1) {
    const { stroke, fill } = state.shapeStyle;
    const common = { strokeColor: stroke, strokeWidth: 2, roughness: 1 };
    const x = Math.min(x0, x1), y = Math.min(y0, y1), w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
    const skeleton = tool === 'arrow' || tool === 'line'
      ? { ...common, type: tool, x: x0, y: y0, points: [[0, 0], [x1 - x0, y1 - y0]], ...(tool === 'arrow' ? { endArrowhead: 'arrow' } : {}) }
      : { ...common, type: tool, x, y, width: Math.max(w, 10), height: Math.max(h, 10),
          backgroundColor: fill === 'none' ? 'transparent' : FILLS[stroke] || '#a5d8ff', fillStyle: fill === 'solid' ? 'solid' : 'hachure',
          ...(tool === 'rectangle' ? { roundness: { type: 3 } } : {}) };
    status('Drawing the shape…');
    try {
      const X = await excalidrawLib();
      const elements = X.convertToExcalidrawElements([skeleton]);
      const r = await toSvg(elements);
      const shape = { id: Math.random().toString(36).slice(2, 10), x: x - 6, y: y - 6, w: r.w, h: r.h, elements, svg: r.svg };   // 6 = the export padding
      state.selected = new Set([shape.id]);
      changeShapes(page, (list) => list.push(shape));
      showSelectionStyle();
      setTool('select');   // like Excalidraw: back to selecting after one shape
    } catch (err) { status(''); toast('Could not draw the shape: ' + err.message); }
  }

  // ---------------------------------------------------------------- Excalidraw shapes
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('could not load ' + src));
      document.head.append(s);
    });
  }

  let excalidraw = null;
  function excalidrawLib() {
    if (!excalidraw) {
      excalidraw = (async () => {
        window.EXCALIDRAW_ASSET_PATH = EXCALIDRAW;
        for (const src of EXCALIDRAW_SCRIPTS) await loadScript(src);
        return window.ExcalidrawLib;
      })().catch((e) => { excalidraw = null; throw e; });
    }
    return excalidraw;
  }

  // Excalidraw elements -> an SVG image of them (transparent, light colours, so they sit on the paper).
  async function toSvg(elements, files) {
    const X = await excalidrawLib();
    const svg = await X.exportToSvg({
      elements: elements.filter((el) => !el.isDeleted),
      appState: { exportBackground: false, viewBackgroundColor: 'transparent', exportWithDarkMode: false, exportEmbedScene: false },
      files: files || {},
      exportPadding: 6,
    });
    return { svg: svg.outerHTML, w: parseFloat(svg.getAttribute('width')) || 200, h: parseFloat(svg.getAttribute('height')) || 150 };
  }

  async function insertShape(elements, files, page) {
    if (!page) return;
    status('Adding the shape…');
    let r;
    try { r = await toSvg(elements, files); }
    catch (e) { status(''); return toast('Could not draw the shape: ' + e.message); }
    const scale = Math.min(1, 440 / r.w, 520 / r.h);
    const w = r.w * scale, h = r.h * scale;
    const shape = { id: Math.random().toString(36).slice(2, 10), x: (W - w) / 2, y: Math.max(96, (H - h) / 2), w, h, elements, svg: r.svg };
    snapshot(page);
    page.shapes.push(shape);
    state.selected = new Set([shape.id]);
    const el = pageView(page);
    if (el) drawShapes(el, page);
    scheduleSave(page, 100);
    toast('Shape added. Shapes mode (S) moves and resizes it.');
  }

  // Ctrl+V of shapes copied in Excalidraw (their clipboard is JSON of type "excalidraw/clipboard").
  document.addEventListener('paste', (e) => {
    if (!state.book) return;
    const text = e.clipboardData && e.clipboardData.getData('text/plain');
    if (!text || !text.includes('excalidraw/clipboard')) return;
    let data;
    try { data = JSON.parse(text); } catch (err) { return; }
    if (data.type !== 'excalidraw/clipboard' || !Array.isArray(data.elements) || !data.elements.length) return;
    e.preventDefault();
    insertShape(data.elements, data.files, state.active);
  });

  // Library: your Excalidraw library.
  async function openLibrary() {
    const dlg = $('#shape-dialog'), lib = $('#library');
    lib.innerHTML = '<p class="note">Loading your Excalidraw library…</p>';
    dlg.showModal();
    let items;
    try {
      const res = await fetch('/excalidraw/api/library');
      if (!res.ok) throw new Error();
      items = ((await res.json()).items || []).filter((it) => Array.isArray(it.elements) && it.elements.length);
    } catch (e) { lib.innerHTML = '<p class="note">The Excalidraw app is not there, so there is no library. Copy and paste shapes instead.</p>'; return; }
    if (!items.length) { lib.innerHTML = '<p class="note">Your Excalidraw library is empty. In Excalidraw, select shapes and use “Add to library”.</p>'; return; }
    lib.innerHTML = '';
    for (const item of items) {
      try {
        const r = await toSvg(item.elements);
        const b = document.createElement('button');
        b.title = 'Insert on the page';
        b.innerHTML = `<img src="${svgUrl(r.svg)}" alt="">`;
        b.onclick = () => { dlg.close(); insertShape(item.elements, {}, state.active); };
        lib.append(b);
      } catch (e) { lib.innerHTML = `<p class="note">${esc(e.message)}</p>`; return; }
    }
  }
  $('#open-library').addEventListener('click', openLibrary);
  $('#shape-close').addEventListener('click', () => $('#shape-dialog').close());

  // ---------------------------------------------------------------- undo (drawing and shapes)
  function snapshot(page) {
    page._undo.push(JSON.stringify({ strokes: page.strokes, shapes: page.shapes }));
    if (page._undo.length > 60) page._undo.shift();
  }

  function undo() {
    const page = state.active;
    if (!page || !page._undo.length) return toast('Nothing to undo on this page');
    Object.assign(page, JSON.parse(page._undo.pop()));
    const el = pageView(page);
    if (el) { drawInk(el, page); drawShapes(el, page); }
    scheduleSave(page, 100);
  }
  $('#undo').addEventListener('click', undo);

  // ---------------------------------------------------------------- saving
  function scheduleSave(page, delay = 700) {
    status('Not saved yet');
    clearTimeout(state.timers.get(page.id));
    state.timers.set(page.id, setTimeout(() => save(page), delay));
  }

  async function save(page, keepalive) {
    state.timers.delete(page.id);
    status('Saving…');
    const body = { id: page.id, text: page.text, strokes: page.strokes, shapes: page.shapes.map(({ id, x, y, w, h, elements, svg }) => ({ id, x, y, w, h, elements, svg })) };
    try {
      const res = await fetch('api/page-save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: !!keepalive });
      const r = await res.json();
      if (!res.ok) throw new Error(r.error || res.statusText);
      page.written = r.written;
      page.updated = r.updated;
      const el = pageView(page);
      if (el) meta(el, page);
      if (!state.timers.size) status('Saved');
    } catch (e) { status('Not saved: ' + e.message); }
  }

  function flush(keepalive) {
    if (!state.book) return;
    const saves = [];
    for (const [id, t] of [...state.timers]) {
      clearTimeout(t);
      const page = state.book.pages.find((p) => p.id === id);
      if (page) saves.push(save(page, keepalive));
    }
    return Promise.all(saves);
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(true); });
  window.addEventListener('pagehide', () => flush(true));

  // ---------------------------------------------------------------- pages
  const hasContent = (p) => !!(p.text.trim() || p.strokes.length || p.shapes.length);

  // A new empty page right after (or before) `ref`, or at the end.
  async function addPage(ref, where = 'after') {
    const page = await call('api/page-add', { book: state.book.id, [where]: ref ? ref.id : null });
    page._undo = [];
    const pages = state.book.pages;
    pages.splice(ref ? pages.indexOf(ref) + (where === 'after' ? 1 : 0) : pages.length, 0, page);
    pages.forEach((p, i) => { p.position = i + 1; });
    return page;
  }

  async function addAndShow(ref, where) {
    try {
      const page = await addPage(ref, where);
      state.active = page;
      state.at = startOf(state.book.pages.indexOf(page));
      render();
    } catch (e) { toast(e.message); }
  }

  async function deletePage(page) {
    const pages = state.book.pages;
    if (!page) return;
    if (pages.length === 1) return toast('A book keeps at least one page');
    if (hasContent(page) && !confirm(`Delete page ${page.position} and everything on it?`)) return;
    clearTimeout(state.timers.get(page.id));
    state.timers.delete(page.id);
    try { await call('api/page-delete', { id: page.id }); } catch (e) { return toast(e.message); }
    const i = pages.indexOf(page);
    pages.splice(i, 1);
    pages.forEach((p, n) => { p.position = n + 1; });
    state.active = pages[Math.min(i, pages.length - 1)];
    state.at = startOf(pages.indexOf(state.active));
    render();
    toast(`Page deleted`);
  }

  // Empty a page: its writing, drawing and shapes (drawing and shapes come back with Ctrl Z).
  function clearPage(page) {
    if (!hasContent(page)) return toast('This page is already empty');
    if (!confirm(`Empty page ${page.position}? Its writing, drawing and shapes are removed.`)) return;
    snapshot(page);
    page.text = page._good = '';
    page.strokes = [];
    page.shapes = [];
    const el = pageView(page);
    if (el) { $('textarea', el).value = ''; drawInk(el, page); drawShapes(el, page); }
    scheduleSave(page, 100);
  }

  async function goTo(index, { focus = false, create = false } = {}) {
    const pages = state.book.pages;
    if (index < 0) return;
    if (index >= pages.length) {
      const last = pages[pages.length - 1];
      if (!create && !hasContent(last)) return toast('This is the last page');
      await addPage(last);
      index = pages.length - 1;
    }
    const flip = index > state.at ? 'flip-next' : index < state.at ? 'flip-prev' : null;
    const start = startOf(index);
    state.active = pages[index];
    if (start !== state.at || !pageView(pages[index])) { state.at = start; render(flip); }
    if (focus) {
      setMode('write');
      const ta = $('textarea', pageView(pages[index]));
      ta.focus();
      const pos = focus === 'end' ? ta.value.length : 0;
      ta.setSelectionRange(pos, pos);
    }
  }

  const step = () => (wide() ? 2 : 1);
  $('#prev').addEventListener('click', () => goTo(Math.max(0, state.at - step())));
  $('#next').addEventListener('click', () => goTo(state.at + step()));
  $('#spread').addEventListener('click', (e) => {
    if (e.target.closest('[data-add-here]')) addAndShow(state.book.pages[state.book.pages.length - 1], 'after');
  });
  $('#add-page').addEventListener('click', () => addAndShow(state.active, 'after'));
  $('#delete-page').addEventListener('click', () => deletePage(state.active));

  // ---------------------------------------------------------------- right-click menu on a page
  const ICONS = {
    left: '<svg viewBox="0 0 24 24"><path d="M14 4h6v16h-6z"/><path d="M9 12H3M6 9l-3 3 3 3"/></svg>',
    right: '<svg viewBox="0 0 24 24"><path d="M4 4h6v16H4z"/><path d="M15 12h6M18 9l3 3-3 3"/></svg>',
    clear: '<svg viewBox="0 0 24 24"><path d="M8 20h12M5 15l7-9 7 6-6 8H9z"/></svg>',
    del: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>',
    shape: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="8" height="8" rx="1.5"/><circle cx="16.5" cy="16.5" r="3.5"/></svg>',
    prev: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>',
    folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    move: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13h5M13 10.5l2.5 2.5-2.5 2.5"/></svg>',
    book: '<svg viewBox="0 0 24 24"><path d="M6 3h13v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 3v18"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    add: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
    front: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2" fill="currentColor" fill-opacity=".3"/><path d="M15 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h4"/></svg>',
    back: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="11" height="11" rx="2" fill="currentColor" fill-opacity=".3"/><path d="M9 15v4a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-4"/></svg>',
  };

  function closeMenu() { const m = $('.menu'); if (m) m.remove(); }

  function openMenu(x, y, items) {
    closeMenu();
    const m = document.createElement('div');
    m.className = 'menu';
    m.setAttribute('role', 'menu');
    m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : it.head
      ? `<div class="menu-head">${esc(it.head)}</div>`
      : `<button role="menuitem" data-i="${i}" class="${it.danger ? 'danger' : it.on ? 'on' : ''}"${it.disabled ? ' disabled' : ''}>${it.icon || ''}<span dir="auto">${esc(it.label)}</span>${it.on ? ICONS.check : ''}</button>`).join('');
    document.body.append(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
    m.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
    m.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      closeMenu();
      items[+b.dataset.i].run();
    });
    const first = m.querySelector('button:not([disabled])');
    if (first) first.focus();
  }
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu')) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); }, true);
  window.addEventListener('blur', closeMenu);

  $('#spread').addEventListener('contextmenu', (e) => {
    const ta = e.target.closest('textarea');
    // Shift + right click, or right click on selected text: the browser's own menu (copy, paste, spelling).
    if (e.shiftKey || (ta && ta.selectionStart !== ta.selectionEnd)) return;
    const el = e.target.closest('.page');
    if (!el) return;
    e.preventDefault();
    const pages = state.book.pages;
    if (el.classList.contains('blank')) {
      return openMenu(e.clientX, e.clientY, [{ icon: ICONS.add, label: 'Add a page here', run: () => addAndShow(pages[pages.length - 1], 'after') }]);
    }
    const page = pages.find((p) => p.id === el.dataset.id);
    state.active = page;
    const shape = shapeAt(page, pointOf(e, el));
    if (shape && !(state.selected.has(shape.id) && selectedOf(page).length)) select(shape.id);   // a click outside the selection selects just that one
    const chosen = shape ? selectedOf(page) : [];
    const n = chosen.length, what = n === 1 ? 'shape' : `${n} shapes`;
    const shapeItems = n ? [
      { head: n === 1 ? 'Shape' : `${n} shapes selected` },
      { icon: ICONS.del, label: `Delete ${what}`, danger: true, run: () => removeShapes(page, chosen.map((s) => s.id)) },
      { icon: ICONS.copy, label: `Duplicate ${what}`, run: () => duplicateShapes(page, chosen) },
      { icon: ICONS.front, label: 'Bring to front', disabled: page.shapes.slice(-n).every((s) => chosen.includes(s)), run: () => toFront(page, chosen) },
      { icon: ICONS.back, label: 'Send to back', disabled: page.shapes.slice(0, n).every((s) => chosen.includes(s)), run: () => toBack(page, chosen) },
      '-',
    ] : [];
    // Left / right on the paper: before / after in a book that opens from the left, the other way round from the right.
    const rtl = state.book.direction === 'rtl';
    openMenu(e.clientX, e.clientY, [
      ...shapeItems,
      { head: `Page ${page.position}` + (page.written ? ` · ${when(page.written, true)}` : ' · empty') },
      { icon: ICONS.left, label: 'Add a page on the left', run: () => addAndShow(page, rtl ? 'after' : 'before') },
      { icon: ICONS.right, label: 'Add a page on the right', run: () => addAndShow(page, rtl ? 'before' : 'after') },
      '-',
      { icon: ICONS.shape, label: 'Draw a shape…', run: () => setMode('shapes') },
      { icon: ICONS.add, label: 'Insert from the library…', run: openLibrary },
      { icon: ICONS.clear, label: 'Empty this page', disabled: !hasContent(page), run: () => clearPage(page) },
      { icon: ICONS.del, label: 'Delete this page', danger: true, disabled: pages.length === 1, run: () => deletePage(page) },
    ]);
  });

  // ---------------------------------------------------------------- tools
  function setMode(mode) {
    state.mode = mode;
    store.set('mode', mode);
    document.body.className = 'mode-' + mode;
    document.querySelectorAll('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    if (mode !== 'shapes') { select(null); state.shapeTool = null; }
    if (mode !== 'write' && document.activeElement && document.activeElement.tagName === 'TEXTAREA') document.activeElement.blur();
    // Shapes mode shows the shapes toolbar.
    const bar = mode === 'shapes' && !!state.book;
    $('#shapebar').hidden = !bar;
    $('#reader').classList.toggle('with-bar', bar);
    $('#insert-shape').classList.toggle('on', bar);
    if (bar) { excalidrawLib().catch(() => {}); setTool(state.shapeTool ? state.shapeTool : 'select'); }
    if (state.book) fit();
  }

  function setTool(tool) {
    state.shapeTool = tool === 'select' ? null : tool;
    document.body.classList.toggle('placing', !!state.shapeTool);
    if (state.shapeTool) select(null);
    document.querySelectorAll('#shape-tools .tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
  }
  $('#shape-tools').addEventListener('click', (e) => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });
  $('#insert-shape').addEventListener('click', () => setMode(state.mode === 'shapes' ? 'write' : 'shapes'));

  function paintShapeStyle(st = state.shapeStyle) {
    $('#shape-strokes').innerHTML = INKS.map((c) => `<button class="${c === st.stroke ? 'on' : ''}" style="--c:${c}" data-stroke="${c}" title="Stroke colour"></button>`).join('');
    document.querySelectorAll('#shape-fills button').forEach((b) => b.classList.toggle('on', b.dataset.fill === st.fill));
  }
  // With shapes selected, a colour or fill changes them; otherwise it is the style of the next shape.
  async function pickStyle(change) {
    Object.assign(state.shapeStyle, change);
    store.set('shapeStyle', state.shapeStyle);
    if (state.selected.size) { paintShapeStyle({ ...state.shapeStyle }); await restyle(change); showSelectionStyle(); }
    else paintShapeStyle();
  }
  $('#shape-strokes').addEventListener('click', (e) => { const b = e.target.closest('[data-stroke]'); if (b) pickStyle({ stroke: b.dataset.stroke }); });
  $('#shape-fills').addEventListener('click', (e) => { const b = e.target.closest('[data-fill]'); if (b) pickStyle({ fill: b.dataset.fill }); });
  paintShapeStyle();
  $('#modes').addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });

  function paintPen() {
    $('#inks').innerHTML = INKS.map((c) => `<button class="${c === state.pen.color ? 'on' : ''}" style="--c:${c}" data-ink="${c}" title="Ink"></button>`).join('');
    document.querySelectorAll('#widths button').forEach((b) => b.classList.toggle('on', +b.dataset.width === state.pen.width));
  }
  $('#inks').addEventListener('click', (e) => { const b = e.target.closest('[data-ink]'); if (b) { state.pen.color = b.dataset.ink; store.set('pen', state.pen); paintPen(); } });
  $('#widths').addEventListener('click', (e) => { const b = e.target.closest('[data-width]'); if (b) { state.pen.width = +b.dataset.width; store.set('pen', state.pen); paintPen(); } });
  paintPen();

  document.addEventListener('keydown', (e) => {
    if (!state.book || document.querySelector('dialog[open]')) return;
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !typing) { e.preventDefault(); return undo(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !typing && state.mode === 'shapes' && state.active) {
      e.preventDefault();
      return select(state.active.shapes.map((s) => s.id));   // every shape on the page
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const rtl = state.book.direction === 'rtl';
    if (e.key === 'PageUp' || e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) { e.preventDefault(); $('#prev').click(); }
    else if (e.key === 'PageDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) { e.preventDefault(); $('#next').click(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected.size && state.mode === 'shapes') {
      const page = selectionPage();
      if (page) removeShapes(page, [...state.selected]);
    } else if (e.key === 'Escape') { if (state.shapeTool) setTool('select'); else select(null); }
    else {
      const key = e.key.toLowerCase();
      const tool = state.mode === 'shapes' && { v: 'select', r: 'rectangle', d: 'diamond', o: 'ellipse', a: 'arrow', l: 'line' }[key];
      if (tool) return setTool(tool);
      const mode = { w: 'write', d: 'draw', e: 'erase', s: 'shapes' }[key];
      if (mode) setMode(mode);
    }
  });

  // ---------------------------------------------------------------- start
  setMode(state.mode);
  const params = new URLSearchParams(location.search);
  loadShelf().then(() => {
    if (params.get('book')) openBook(params.get('book'), parseInt(params.get('page'), 10) || 1);
  }).catch((e) => { $('#covers').innerHTML = `<p class="empty">Cannot reach the Dev Tools server: ${esc(e.message)}</p>`; });
})();
