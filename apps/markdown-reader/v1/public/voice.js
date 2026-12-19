/* Markdown Reader: read the open doc aloud with the browser's own speech (Web Speech API).
   Nothing to install; the voices are the system's (local ones never leave the computer).

   The doc is cut into blocks (headings, paragraphs, list items, table rows, code / diagrams) and each
   block into sentences. One sentence is spoken at a time, so a new speed or voice applies at once (the
   sentence restarts), and the sentence and its words are highlighted with the CSS Custom Highlight API,
   which marks text without touching the doc's HTML.

   window.MdrVoice: toggle() play / pause, stop(), supported. app.js calls stop() when a doc renders. */
(() => {
  'use strict';
  const synth = window.speechSynthesis;
  const supported = !!(synth && window.SpeechSynthesisUtterance);
  const $ = (s) => document.querySelector(s);

  // Blocks that are read; parts of a block that are not (the section's # link and fold arrow, nested lists,
  // which are their own blocks, and code / diagrams, which are announced).
  const BLOCKS = 'h1, h2, h3, h4, h5, h6, p, li, tr, dt, dd, .callout-title, .code-block, .mermaid-block';
  const SKIP = '.anchor, .sec-fold, .sec-pill, .mmd-tools, button, ul, ol, .code-block, .mermaid-block, script, style';
  const ARABIC = /[\u0600-\u06FF]/;
  const highlights = window.CSS && CSS.highlights && window.Highlight;

  const store = {
    get(k, d) { try { const v = localStorage.getItem('mdr.voice.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('mdr.voice.' + k, JSON.stringify(v)); } catch (e) { /* private window */ } },
  };

  const v = {
    blocks: [],        // [{el, text, parts: [{node|null, start}], sentences: [{start, end}]}]
    b: 0, s: 0,        // the block and sentence being read
    on: false,         // reading (or paused): the bar is shown
    paused: false,
    token: 0,          // bumps on every stop / restart, so events of a cancelled sentence are ignored
    rate: store.get('rate', 1),
    voiceURI: store.get('voice', ''),
  };

  // ---------------------------------------------------------------- the doc as blocks and sentences
  function textOf(el) {
    if (el.matches('.code-block')) return { text: 'Code block.', parts: [] };
    if (el.matches('.mermaid-block')) return { text: 'Diagram.', parts: [] };
    const parts = [];
    let text = '';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        for (let p = n.parentElement; p && p !== el; p = p.parentElement) if (p.matches(SKIP)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let lastCell = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const cell = el.tagName === 'TR' ? n.parentElement.closest('td, th') : null;
      if (el.tagName === 'TR' && !cell) continue;   // the whitespace between a row's cells
      if (cell && lastCell && cell !== lastCell) { parts.push({ node: null, start: text.length }); text += ', '; }   // a pause between cells
      lastCell = cell || lastCell;
      parts.push({ node: n, start: text.length });
      text += n.data;
    }
    // Line breaks become spaces (same length, so the offsets still match the page): a paragraph written over
    // several lines in the Markdown file must not be cut into sentences at each line.
    return { text: text.replace(/[\r\n\t]/g, ' '), parts };
  }

  function sentencesOf(text) {
    const out = [];
    if (window.Intl && Intl.Segmenter) {
      for (const seg of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text)) {
        if (seg.segment.trim()) out.push({ start: seg.index, end: seg.index + seg.segment.length });
      }
    } else {
      const re = /[^.!?؟\n]+[.!?؟]*\s*/g;
      for (let m = re.exec(text); m; m = re.exec(text)) if (m[0].trim()) out.push({ start: m.index, end: m.index + m[0].length });
    }
    return out.length ? out : [{ start: 0, end: text.length }];
  }

  function collect() {
    const doc = $('#doc');
    const kept = new Set();
    const blocks = [];
    for (const el of doc.querySelectorAll(BLOCKS)) {
      if (el.closest('.md-sec.folded > .sec-body')) continue;                     // folded: not on screen, not read
      if (el.parentElement.closest('.code-block, .mermaid-block')) continue;      // inside a block that is announced
      if (el.tagName === 'LI' && el.querySelector(':scope > p')) continue;       // a loose list item: its paragraphs are read
      const outer = el.tagName === 'LI' ? el.parentElement.closest('tr, dd, p') : el.parentElement.closest('li, tr, dd, p, h1, h2, h3, h4, h5, h6');
      if (outer && kept.has(outer)) continue;                                     // already read as part of its block
      const { text, parts } = textOf(el);
      if (!text.trim()) continue;
      kept.add(el);
      blocks.push({ el, text, parts, sentences: sentencesOf(text) });
    }
    return blocks;
  }

  // A text offset of a block as a DOM position (for highlighting).
  function pointAt(block, offset) {
    let part = null;
    for (const p of block.parts) { if (p.start > offset) break; if (p.node) part = p; }
    if (!part) return null;
    return [part.node, Math.max(0, Math.min(part.node.length, offset - part.start))];
  }
  function rangeOf(block, start, end) {
    const a = pointAt(block, start), z = pointAt(block, Math.max(start, end - 1));
    if (!a || !z) return null;
    const r = document.createRange();
    r.setStart(a[0], a[1]);
    r.setEnd(z[0], Math.min(z[0].length, z[1] + 1));
    return r;
  }

  // ---------------------------------------------------------------- highlight
  function mark(name, range) {
    if (!highlights) return;
    if (range) CSS.highlights.set(name, new Highlight(range)); else CSS.highlights.delete(name);
  }
  function showBlock(block) {
    document.querySelectorAll('.voice-reading').forEach((el) => el.classList.remove('voice-reading'));
    if (!block) return;
    block.el.classList.add('voice-reading');
    const r = block.el.getBoundingClientRect();
    if (r.top < 80 || r.bottom > innerHeight - 90) block.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function clearMarks() { mark('mdr-voice-sentence', null); mark('mdr-voice-word', null); showBlock(null); }

  // ---------------------------------------------------------------- voices
  const voices = () => (supported ? synth.getVoices() : []);
  function chosenVoice() {
    const all = voices();
    return all.find((x) => x.voiceURI === v.voiceURI) || all.find((x) => x.default) || all[0] || null;
  }
  // Arabic text with a voice that cannot read it: an Arabic voice, if the system has one.
  function voiceFor(text) {
    const chosen = chosenVoice();
    if (ARABIC.test(text) && !(chosen && /^ar/i.test(chosen.lang))) return voices().find((x) => /^ar/i.test(x.lang)) || chosen;
    return chosen;
  }
  function fillVoices() {
    const sel = $('#voice-voice');
    const all = voices();
    if (!sel || !all.length) return;
    const chosen = chosenVoice();
    const label = (x) => `${x.name.replace(/^Microsoft\s+/, '')} · ${x.lang}${x.localService ? '' : ' · online'}`;
    sel.innerHTML = [...all].sort((a, b) => (b.localService - a.localService) || a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name))
      .map((x) => `<option value="${x.voiceURI.replace(/"/g, '&quot;')}"${x === chosen ? ' selected' : ''}>${label(x).replace(/</g, '&lt;')}</option>`).join('');
  }

  // ---------------------------------------------------------------- reading
  function speak() {
    const block = v.blocks[v.b];
    if (!block) return stop();
    const sent = block.sentences[v.s];
    if (!sent) { v.b += 1; v.s = 0; return speak(); }
    const token = ++v.token;
    const text = block.text.slice(sent.start, sent.end);
    showBlock(block);
    mark('mdr-voice-sentence', block.parts.length ? rangeOf(block, sent.start, sent.end) : null);
    mark('mdr-voice-word', null);
    const u = new SpeechSynthesisUtterance(text);
    const voice = voiceFor(text);
    if (voice) { u.voice = voice; u.lang = voice.lang; }
    u.rate = v.rate;
    u.onboundary = (e) => {
      if (token !== v.token || e.name !== 'word' || !block.parts.length) return;
      const at = sent.start + e.charIndex;
      const len = e.charLength || (/^\S+/.exec(block.text.slice(at)) || [''])[0].length;
      if (len) mark('mdr-voice-word', rangeOf(block, at, at + len));
    };
    u.onend = () => {
      if (token !== v.token) return;     // stopped, paused or restarted meanwhile
      v.s += 1;
      speak();
    };
    u.onerror = (e) => {
      if (token !== v.token || e.error === 'interrupted' || e.error === 'canceled') return;
      stop();
      toast('Reading stopped: ' + e.error);
    };
    synth.speak(u);
  }

  // Where to start: the selected text, else the first block on screen.
  function startIndex() {
    const sel = getSelection();
    if (sel && sel.rangeCount && !sel.isCollapsed && $('#doc').contains(sel.anchorNode)) {
      const i = v.blocks.findIndex((b) => b.el.contains(sel.anchorNode));
      if (i >= 0) return i;
    }
    const top = ($('.topbar') ? $('.topbar').getBoundingClientRect().bottom : 0) + 8;
    const i = v.blocks.findIndex((b) => b.el.getBoundingClientRect().bottom > top);
    return Math.max(0, i);
  }

  function start(index) {
    if (!supported || $('#doc').hidden || $('#doc').closest('[hidden]')) return toast('Nothing to read here');
    v.blocks = collect();
    if (!v.blocks.length) return toast('Nothing to read in this doc');
    synth.cancel();
    v.b = index == null ? startIndex() : index;
    v.s = 0;
    v.on = true;
    v.paused = false;
    paint();
    speak();
  }

  function stop() {
    v.token += 1;
    if (supported) synth.cancel();
    v.on = false;
    v.paused = false;
    clearMarks();
    paint();
  }

  // Pausing cancels the sentence and resuming says it again: the browsers' own pause is unreliable.
  function pause() { v.token += 1; synth.cancel(); v.paused = true; paint(); }
  function resume() { v.paused = false; paint(); speak(); }
  function restartSentence() { if (v.on && !v.paused) { synth.cancel(); speak(); } }

  function toggle() {
    if (!v.on) start();
    else if (v.paused) resume();
    else pause();
  }

  function jump(delta) {
    if (!v.on) return;
    v.b = Math.max(0, Math.min(v.blocks.length - 1, v.b + delta));
    v.s = 0;
    v.paused = false;
    paint();
    synth.cancel();
    speak();
  }

  // ---------------------------------------------------------------- the bar
  function paint() {
    const bar = $('#voice-bar');
    bar.hidden = !v.on;
    bar.classList.toggle('paused', v.paused);
    $('#voice-play').title = v.paused ? 'Resume (p)' : 'Pause (p)';
    $('#toggle-voice').classList.toggle('on', v.on);
    $('#toggle-voice').title = !v.on ? 'Read aloud (p)' : v.paused ? 'Resume reading (p)' : 'Pause reading (p)';
    document.body.classList.toggle('voice-on', v.on);
  }

  function toast(msg) {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  function bind() {
    if (!supported) return;
    $('#toggle-voice').hidden = false;
    $('#toggle-voice').addEventListener('click', toggle);
    $('#voice-play').addEventListener('click', toggle);
    $('#voice-stop').addEventListener('click', stop);
    $('#voice-prev').addEventListener('click', () => jump(-1));
    $('#voice-next').addEventListener('click', () => jump(1));
    const rate = $('#voice-rate');
    const showRate = () => { $('#voice-rate-out').textContent = v.rate.toFixed(1) + '×'; };
    rate.value = v.rate;
    showRate();
    rate.addEventListener('input', () => { v.rate = +rate.value; showRate(); });
    rate.addEventListener('change', () => { store.set('rate', v.rate); restartSentence(); });
    $('#voice-voice').addEventListener('change', (e) => { v.voiceURI = e.target.value; store.set('voice', v.voiceURI); restartSentence(); });
    fillVoices();
    synth.addEventListener('voiceschanged', fillVoices);   // Chrome lists the voices a moment after load
    // While reading, a click on a paragraph reads from there (links and buttons still do their own thing).
    $('#doc').addEventListener('click', (e) => {
      if (!v.on || e.target.closest('a, button, input, summary') || !getSelection().isCollapsed) return;
      const i = v.blocks.findIndex((b) => b.el.contains(e.target));
      if (i >= 0) { v.b = i; v.s = 0; v.paused = false; paint(); synth.cancel(); speak(); }
    });
    addEventListener('pagehide', stop);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind); else bind();
  window.MdrVoice = { supported, toggle, stop, get reading() { return v.on; } };
})();
