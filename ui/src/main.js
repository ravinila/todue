// todue: the window around the text. Pure text rules live in todo.js; this file is editor + chrome.
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/jetbrains-mono';
import { Annotation, Compartment, EditorState, Prec, RangeSetBuilder, StateEffect, StateField, Transaction } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, drawSelection, highlightActiveLine, keymap } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, indentWithTab, moveLineDown, moveLineUp } from '@codemirror/commands';
import { codeFolding, foldGutter, foldService, indentUnit, toggleFold } from '@codemirror/language';
import * as T from './todo.js';

const $ = id => document.getElementById(id);
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const K = s => mac ? s : s.replace(/⌘/g, 'Ctrl+').replace(/⌥/g, 'Alt+').replace(/⇧/g, 'Shift+').replace(/↵/g, 'Enter');

// Tiny DOM builder: text always goes in as text nodes, so file content can never become markup.
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e ? e[k] = v : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
}
const svg = (body, box = 16) => {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 ${box} ${box}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  return t.content.firstChild;
};
const ICON = {
  all: '<path d="M3 4h10M3 8h10M3 12h10"/>',
  today: '<circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5"/>',
  upcoming: '<rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 7h11M5.5 2v3M10.5 2v3"/>',
  overdue: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.5l2 1.5"/>',
  project: '<path d="M2.5 4.5h4l1.5 2h5.5v6h-11z"/>',
  tag: '<path d="M2.5 2.5h5l6 6-5 5-6-6z"/><circle cx="5.5" cy="5.5" r=".8"/>',
  open: '<rect x="2" y="2" width="14" height="14" rx="4.5"/>',
  done: '<rect x="2" y="2" width="14" height="14" rx="4.5" fill="currentColor" fill-opacity=".18"/><path d="M5.5 9.5l2.5 2.5 4.5-5.5"/>',
  cancel: '<rect x="2" y="2" width="14" height="14" rx="4.5"/><path d="M6.5 6.5l5 5M11.5 6.5l-5 5"/>',
  down: '<path d="M3.5 5.5L7 9l3.5-3.5"/>',
  right: '<path d="M5.5 3.5L9 7l-3.5 3.5"/>',
};
const VIEWS = [
  { id: 'all', label: 'All tasks', count: 'open' },
  { id: 'today', label: 'Today', count: 'today' },
  { id: 'upcoming', label: 'Upcoming', count: 'upcoming' },
  { id: 'overdue', label: 'Overdue', count: 'overdue' },
];
const today = () => T.stamp().slice(0, 10);

// ---------- editor state ----------
// ponytail: whole-document re-analysis on every change (and "today" only refreshes on an edit); fine for a
// personal list, make it incremental if files reach tens of thousands of lines.
const statsField = StateField.define({
  create: s => T.analyze(s.doc.toString()),
  update: (v, tr) => tr.docChanged ? T.analyze(tr.newDoc.toString()) : v,
});

const setFilter = StateEffect.define();
const hide = Decoration.replace({ block: true });
function hiddenRanges(state, spec) {
  if (spec.view === 'all' && !spec.q.trim()) return Decoration.none;
  const keep = state.selection.ranges.map(r => state.doc.lineAt(r.head).number);
  const vis = T.visibleLines(state.doc.toString(), spec, keep), b = new RangeSetBuilder();
  for (let i = 0; i < vis.length; i++) {
    if (vis[i]) continue;
    let j = i;
    while (j + 1 < vis.length && !vis[j + 1]) j++;
    b.add(state.doc.line(i + 1).from, state.doc.line(j + 1).to, hide);
    i = j;
  }
  return b.finish();
}
const filterField = StateField.define({
  create: () => ({ spec: { view: 'all', tag: '', q: '' }, deco: Decoration.none }),
  update(v, tr) {
    let spec = v.spec;
    for (const e of tr.effects) if (e.is(setFilter)) spec = { ...spec, ...e.value };
    if (spec === v.spec && !tr.docChanged && !tr.selection) return v;
    return { spec, deco: hiddenRanges(tr.state, spec) };
  },
  provide: f => [
    EditorView.decorations.from(f, v => v.deco),
    EditorView.atomicRanges.of(view => view.state.field(f).deco),
  ],
});

class Box extends WidgetType {
  constructor(kind) { super(); this.kind = kind; }
  eq(o) { return o.kind === this.kind; }
  toDOM(view) {
    const el = h('span', { className: 'box b-' + this.kind, title: K('Done / reopen  ⌘D') }, svg(ICON[this.kind], 18));
    el.setAttribute('aria-hidden', 'true');  // the ☐ ✔ ✘ character underneath is what assistive tech reads
    el.onmousedown = e => {
      e.preventDefault();
      const line = view.state.doc.lineAt(view.posAtDOM(el));
      view.dispatch({ changes: lineChange(line, T.setState(line.text, 'done')), userEvent: 'input' });
    };
    return el;
  }
  ignoreEvent() { return true; }
}
class Progress extends WidgetType {
  constructor(open, total) { super(); this.open = open; this.total = total; }
  eq(o) { return o.open === this.open && o.total === this.total; }
  toDOM() {
    const fin = this.total - this.open, bar = h('b');
    bar.style.width = Math.round(fin / this.total * 100) + '%';
    return h('span', { className: 'prog' }, `${fin} / ${this.total}`, h('i', {}, bar));
  }
  ignoreEvent() { return true; }
}

const strike = Decoration.mark({ class: 'strike' });
const KNOWN = new Set(['critical', 'high', 'low', 'today', 'doing']);
function decorate(view) {
  const { doc } = view.state, stats = view.state.field(statsField), b = new RangeSetBuilder(), td = today();
  const projects = new Map(stats.projects.map(p => [p.line, p]));
  let last = -1;  // hidden or folded lines split visibleRanges mid-document; never decorate a line twice
  for (const { from, to } of view.visibleRanges) {
    for (let pos = Math.max(from, last + 1); pos <= to;) {
      const line = doc.lineAt(pos), text = line.text, m = text.match(T.TASK);
      const arch = stats.archiveLine && line.number >= stats.archiveLine ? ' t-arch' : '';
      if (m) {
        const kind = m[2] === T.BOX ? 'open' : m[2] === T.DONE ? 'done' : 'cancel';
        const at = line.from + m[1].length;
        b.add(line.from, line.from, Decoration.line({ class: 't-' + kind + arch }));
        b.add(at, at + 1, Decoration.replace({ widget: new Box(kind) }));
        if (kind === 'cancel' && line.to > at + 2) b.add(at + 2, line.to, strike);
        for (const g of m[3].matchAll(/(^|\s)(@([\w-]+)(?:\(([^)]*)\))?)/g)) {
          const s = at + 2 + g.index + g[1].length;
          const late = g[3] === 'due' && kind === 'open' && g[4] && g[4] < td;
          b.add(s, s + g[2].length, Decoration.mark({ class: 'tag' + (KNOWN.has(g[3]) ? ' tg-' + g[3] : '') + (late ? ' tg-late' : '') }));
        }
      } else if (T.isProject(text)) {
        b.add(line.from, line.from, Decoration.line({ class: 't-proj' + arch }));
        const p = projects.get(line.number);
        if (p && p.total) b.add(line.to, line.to, Decoration.widget({ widget: new Progress(p.open, p.total), side: -1 }));
      } else if (arch && text.trim()) b.add(line.from, line.from, Decoration.line({ class: arch.trim() }));
      pos = (last = line.to) + 1;
    }
  }
  return b.finish();
}
const decorations = ViewPlugin.fromClass(class {
  constructor(view) { this.deco = decorate(view); }
  update(u) {
    if (u.docChanged || u.viewportChanged || u.startState.field(filterField) !== u.state.field(filterField)) this.deco = decorate(u.view);
  }
}, { decorations: v => v.deco });

// A project folds from its header to its last non-blank line.
const projectFold = foldService.of((state, from) => {
  const line = state.doc.lineAt(from);
  if (!T.isProject(line.text)) return null;
  let end = line.to;
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const l = state.doc.line(n);
    if (T.isProject(l.text)) break;
    if (l.text.trim()) end = l.to;
  }
  return end > line.to ? { from: line.to, to: end } : null;
});

// ---------- editing commands ----------
// Smallest edit that turns the line into `text`, so the cursor stays where it was.
function lineChange(line, text) {
  const old = line.text;
  let a = 0, z = 0;
  while (a < old.length && a < text.length && old[a] === text[a]) a++;
  while (z < old.length - a && z < text.length - a && old[old.length - 1 - z] === text[text.length - 1 - z]) z++;
  return { from: line.from + a, to: line.to - z, insert: text.slice(a, text.length - z) };
}
function eachLine(view, fn) {
  const { state } = view, changes = [], seen = new Set();
  for (const r of state.selection.ranges) {
    for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = state.doc.line(n), text = fn(line.text);
      if (text !== line.text) changes.push(lineChange(line, text));
    }
  }
  if (changes.length) view.dispatch({ changes, userEvent: 'input', scrollIntoView: true });
  return true;
}
const indentOf = text => /^[ \t]*/.exec(text)[0];

function newTask(view) {
  const { state } = view, r = state.selection.main, line = state.doc.lineAt(r.head);
  const multi = state.doc.lineAt(r.from).number !== state.doc.lineAt(r.to).number;
  if (multi) return eachLine(view, l => T.TASK.test(l) || T.isProject(l) || !l.trim() ? l : T.toTask(l));
  if (!T.TASK.test(line.text) && !T.isProject(line.text)) {   // plain line becomes a task
    const text = T.toTask(line.text), atEnd = r.head === line.to;
    view.dispatch({ changes: lineChange(line, text), selection: atEnd ? { anchor: line.from + text.length } : undefined, userEvent: 'input' });
    return true;
  }
  const ind = indentOf(line.text), ins = `\n${ind}${T.isProject(line.text) ? '  ' : ''}${T.BOX} `;
  let end = line.to;  // a task's notes stay with it: insert below them
  for (let n = line.number + 1; T.TASK.test(line.text) && n <= state.doc.lines; n++) {
    const l = state.doc.line(n);
    if (!l.text.trim() || T.TASK.test(l.text) || T.isProject(l.text) || indentOf(l.text).length <= ind.length) break;
    end = l.to;
  }
  view.dispatch({ changes: { from: end, insert: ins }, selection: { anchor: end + ins.length }, scrollIntoView: true, userEvent: 'input' });
  return true;
}

// Enter continues a task list; on an empty bullet it removes the bullet instead.
function enter(view) {
  const { state } = view, r = state.selection.main;
  if (!r.empty || state.selection.ranges.length > 1) return false;
  const line = state.doc.lineAt(r.head), m = line.text.match(T.TASK);
  if (m && !m[3].trim()) {
    view.dispatch({ changes: { from: line.from, to: line.to }, userEvent: 'delete' });
    return true;
  }
  const ind = indentOf(line.text);
  const ins = '\n' + ind + (m && r.head > line.from + ind.length ? T.BOX + ' ' : '');
  view.dispatch(state.replaceSelection(ins), { scrollIntoView: true, userEvent: 'input' });
  return true;
}

function doArchive(view) {
  const old = view.state.doc.toString(), neu = T.archive(old);
  if (neu === old) return status('Nothing to archive');
  view.dispatch({ changes: { from: 0, to: old.length, insert: neu }, selection: { anchor: Math.min(view.state.selection.main.head, neu.length) }, userEvent: 'input' });
}

function setView(spec) {
  view.dispatch({ effects: setFilter.of(spec) });
  view.focus();
}
function goTo(lineNo) {
  const f = view.state.field(filterField).spec;
  const effects = [];
  if (f.view !== 'all' || f.q) { effects.push(setFilter.of({ view: 'all', tag: '', q: '' })); $('filter').value = ''; }
  const pos = view.state.doc.line(Math.min(lineNo, view.state.doc.lines)).from;
  effects.push(EditorView.scrollIntoView(pos, { y: 'start', yMargin: 24 }));
  view.dispatch({ selection: { anchor: pos }, effects });
  view.focus();
}

const PRIORITY = ['critical', 'high', 'low'];
const tag = (name, group) => v => eachLine(v, l => T.toggleTag(l, name, group));
// One table drives the editor keymap, the global shortcuts, the palette and the shortcut sheet.
// bind: a CodeMirror key, or "G:<KeyboardEvent.code>" for shortcuts that work wherever focus is.
const CMDS = [
  { g: 'Tasks', label: 'New task', keys: '⌘↵', bind: 'Mod-Enter', run: newTask },
  { g: 'Tasks', label: 'Done / reopen', keys: '⌘D', bind: 'Mod-d', run: v => eachLine(v, l => T.setState(l, 'done')) },
  { g: 'Tasks', label: 'Cancel / reopen', keys: '⌥C', bind: 'Alt-c', run: v => eachLine(v, l => T.setState(l, 'cancelled')) },
  { g: 'Tasks', label: 'Toggle @today', keys: '⌥T', bind: 'Alt-t', run: tag('today') },
  { g: 'Tasks', label: 'Toggle @doing (working on it)', keys: '⌥D', bind: 'Alt-d', run: tag('doing') },
  { g: 'Tasks', label: 'Priority: critical', keys: '⌥1', bind: 'Alt-1', run: tag('critical', PRIORITY) },
  { g: 'Tasks', label: 'Priority: high', keys: '⌥2', bind: 'Alt-2', run: tag('high', PRIORITY) },
  { g: 'Tasks', label: 'Priority: low', keys: '⌥3', bind: 'Alt-3', run: tag('low', PRIORITY) },
  { g: 'Arrange', label: 'Move line up', keys: '⌥↑', run: moveLineUp },
  { g: 'Arrange', label: 'Move line down', keys: '⌥↓', run: moveLineDown },
  { g: 'Arrange', label: 'Indent', keys: 'Tab', run: indentMore },
  { g: 'Arrange', label: 'Outdent', keys: '⇧Tab', run: indentLess },
  { g: 'Arrange', label: 'Fold / unfold project', keys: '⌥F', bind: 'Alt-f', run: toggleFold },
  { g: 'Arrange', label: 'Archive finished tasks', keys: '⌥A', bind: 'Alt-a', run: doArchive },
  { g: 'Navigate', label: 'Command palette', keys: '⌘K', bind: 'G:KeyK', run: () => openPalette(), dialog: 'palette', hide: true },
  { g: 'Navigate', label: 'Filter by text', keys: '⌘F', bind: 'G:KeyF', run: () => { document.body.classList.remove('focus'); $('filter').select(); } },
  { g: 'Navigate', label: 'All tasks', keys: '⌘0', bind: 'G:Digit0', run: () => setView({ view: 'all', tag: '' }) },
  { g: 'Navigate', label: 'Today', keys: '⌘1', bind: 'G:Digit1', run: () => setView({ view: 'today', tag: '' }) },
  { g: 'Navigate', label: 'Upcoming', keys: '⌘2', bind: 'G:Digit2', run: () => setView({ view: 'upcoming', tag: '' }) },
  { g: 'Navigate', label: 'Overdue', keys: '⌘3', bind: 'G:Digit3', run: () => setView({ view: 'overdue', tag: '' }) },
  { g: 'Navigate', label: 'Focus mode', keys: '⌘.', bind: 'G:Period', run: () => { document.body.classList.toggle('focus'); view.focus(); } },
  { g: 'Navigate', label: 'Keyboard shortcuts', keys: '⌘/', bind: 'G:Slash', run: () => $('keys').showModal(), dialog: 'keys' },
  { g: 'File', label: 'Save now', keys: '⌘S', bind: 'G:KeyS', run: () => { dirty = true; save(); } },
  { g: 'File', label: 'Switch light / dark theme', keys: '⌘⇧L', bind: 'G:Shift+KeyL', run: toggleTheme },
];

// ---------- persistence: Rust owns the file; localStorage only when opened in a plain browser ----------
const invoke = window.__TAURI__?.core.invoke;
const fromDisk = Annotation.define();
const editable = new Compartment();
let chain = Promise.resolve(), saveTimer, statusTimer, dirty = false;

function status(msg, cls = '') {
  const el = $('status');
  el.textContent = msg;
  el.className = cls;
  clearTimeout(statusTimer);
  if (!cls) statusTimer = setTimeout(() => { if (!dirty) status('Saved', 'ok'); }, 2500);
}

function save() {
  clearTimeout(saveTimer);
  if (!dirty) return;
  dirty = false;
  const text = view.state.doc.toString();
  // chained so two writes never overlap or land out of order
  chain = chain
    .then(() => invoke ? invoke('save', { text }) : void (localStorage.todue = text))
    .then(() => { if (!dirty) status('Saved', 'ok'); }, err => { dirty = true; status('NOT SAVED: ' + err, 'bad'); });
}

// Also runs on window focus, so edits made to the file in another editor show up.
async function load() {
  if (dirty) return;
  let text;
  try { text = invoke ? await invoke('load') : localStorage.todue; }
  catch (err) {
    // read-only: never overwrite a file we could not read
    view.dispatch({ effects: editable.reconfigure(EditorView.editable.of(false)) });
    return status('LOAD FAILED: ' + err, 'bad');
  }
  if (dirty) return;
  const firstRun = text == null;
  if (firstRun) text = SAMPLE;
  text = text.replace(/\r\n?/g, '\n');
  const effects = editable.reconfigure(EditorView.editable.of(true));
  if (text === view.state.doc.toString()) return view.dispatch({ effects });
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text }, effects,
    annotations: [fromDisk.of(true), Transaction.addToHistory.of(false)],
  });
  if (firstRun) { dirty = true; save(); } else status('Saved', 'ok');
}

// ---------- chrome ----------
const NAMES = { todo: ['to', 'do'], todue: ['to', 'due'], overdue: ['over', 'due'], todoing: ['to', 'doing'], todone: ['to', 'done'] };
let worn;
// The app wears the list's state: sidebar mark and name, page title, and (via Rust) window title and dock icon.
function wear(state) {
  if (state === worn) return;
  worn = state;
  $('brand').dataset.s = document.title = state;
  $('name').replaceChildren(NAMES[state][0], h('b', {}, NAMES[state][1]));
  invoke?.('set_state', { state }).catch(() => {});
}

const item = (icon, label, count, current, run, cls = '') =>
  h('button', { className: 'item', 'aria-current': String(current), onclick: run },
    svg(icon), h('span', { className: 'label ' + cls }, label), h('span', { className: 'num' + (cls === 'late' && count ? ' late' : '') }, String(count)));

function renderChrome(state) {
  const st = state.field(statsField), { spec } = state.field(filterField), c = st.counts;
  $('views').replaceChildren(...VIEWS.map(v =>
    item(ICON[v.id], v.label, c[v.count], spec.view === v.id, () => setView({ view: v.id, tag: '' }), v.id === 'overdue' ? 'late' : '')));
  $('projects').replaceChildren(...(st.projects.length
    ? st.projects.map(p => item(ICON.project, p.name, p.open, false, () => goTo(p.line)))
    : [h('div', { className: 'empty' }, 'End a line with ":" to start one')]));
  $('tags').replaceChildren(...(st.tags.length
    ? st.tags.slice(0, 10).map(t => item(ICON.tag, '@' + t.name, t.count, spec.view === 'tag' && spec.tag === t.name, () => setView({ view: 'tag', tag: t.name }), 'tagname'))
    : [h('div', { className: 'empty' }, 'No tags on open tasks')]));
  $('title').textContent = spec.view === 'tag' ? '@' + spec.tag : VIEWS.find(v => v.id === spec.view).label;
  $('summary').textContent = `${c.open} open · ${c.done} done · ${c.cancelled} cancelled`;
  wear(st.state);
}

function toggleTheme() {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  try { localStorage.theme = t; } catch {}
}

// ---------- command palette ----------
const pal = $('palette'), pq = $('pq'), plist = $('plist');
let rows = [], sel = 0;

function renderPalette() {
  const st = view.state.field(statsField);
  const words = pq.value.toLowerCase().split(/\s+/).filter(Boolean);
  // ponytail: every-word substring match, no ranking; swap in fuzzy scoring if lists get long
  const hit = s => words.every(w => s.toLowerCase().includes(w));
  const groups = [
    ['Commands', CMDS.filter(c => !c.hide).map(c => ({ label: c.label, keys: c.keys, run: () => c.run(view) }))],
    ['Projects', st.projects.map(p => ({ label: p.name, sub: `${p.open} open`, run: () => goTo(p.line) }))],
    ['Tags', st.tags.map(t => ({ label: '@' + t.name, sub: `${t.count} open`, run: () => setView({ view: 'tag', tag: t.name }) }))],
    ['Tasks', words.length ? st.tasks.map(t => ({ label: t.text, sub: t.project, task: true, run: () => goTo(t.line) })) : []],
  ];
  rows = [];
  plist.replaceChildren();
  for (const [name, items] of groups) {
    const hits = items.filter(i => hit(i.label)).slice(0, 12);
    if (!hits.length) continue;
    plist.append(h('h3', {}, name));
    for (const it of hits) {
      const row = h('button', { className: 'row', role: 'option', onclick: () => runRow(it) },
        h('span', { className: 'label' + (it.task ? ' task' : '') }, it.label),
        it.sub ? h('span', { className: 'sub' }, it.sub) : null,
        it.keys ? h('kbd', {}, K(it.keys)) : null);
      rows.push({ it, row });
      plist.append(row);
    }
  }
  if (!rows.length) plist.append(h('div', { className: 'empty' }, 'Nothing matches'));
  select(0);
}
function select(i) {
  if (!rows.length) return;
  sel = (i + rows.length) % rows.length;
  rows.forEach((r, n) => r.row.setAttribute('aria-selected', String(n === sel)));
  rows[sel].row.scrollIntoView({ block: 'nearest' });
}
function runRow(it) {
  pal.close();
  view.focus();
  it.run();
}
function openPalette() {
  pq.value = '';
  renderPalette();
  pal.showModal();
}
pq.addEventListener('input', renderPalette);
pq.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); select(sel + (e.key === 'ArrowDown' ? 1 : -1)); }
  if (e.key === 'Enter' && rows[sel]) { e.preventDefault(); runRow(rows[sel].it); }
});
for (const d of [pal, $('keys')]) d.addEventListener('click', e => { if (e.target === d) d.close(); });  // click outside closes

// ---------- static chrome built from the command table ----------
for (const el of document.querySelectorAll('[data-k]')) el.textContent = K(el.dataset.k);
$('filter').placeholder = K('Filter  ⌘F');
$('hints').replaceChildren(...['New task', 'Done / reopen', 'Cancel / reopen', 'Toggle @today', 'Archive finished tasks', 'Keyboard shortcuts']
  .map(l => CMDS.find(c => c.label === l)).map(c => h('span', {}, h('kbd', {}, K(c.keys)), c.label.replace(' / reopen', '').replace('Toggle ', ''))));
$('kgrid').replaceChildren(...[...new Set(CMDS.map(c => c.g))].map(g =>
  h('section', {}, h('h3', {}, g), ...CMDS.filter(c => c.g === g).map(c => h('div', {}, h('span', {}, c.label), h('kbd', {}, K(c.keys)))))));
$('jump').onclick = openPalette;
$('focus').onclick = () => CMDS.find(c => c.label === 'Focus mode').run();

$('filter').addEventListener('input', e => view.dispatch({ effects: setFilter.of({ q: e.target.value }) }));
$('filter').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.target.value = ''; view.dispatch({ effects: setFilter.of({ q: '' }) }); }
  if (e.key === 'Escape' || e.key === 'Enter') view.focus();
});

// Global shortcuts: caught before the editor or any input sees them.
const globals = CMDS.filter(c => c.bind?.startsWith('G:')).map(c => {
  const parts = c.bind.slice(2).split('+');
  return { code: parts.pop(), shift: parts.length > 0, cmd: c };
});
window.addEventListener('keydown', e => {
  if (!(mac ? e.metaKey : e.ctrlKey) || e.altKey) return;
  const g = globals.find(g => g.code === e.code && g.shift === e.shiftKey);
  if (!g) return;
  e.preventDefault();
  e.stopPropagation();
  const open = document.querySelector('dialog[open]');
  if (open) { open.close(); if (open.id === g.cmd.dialog) return view.focus(); }  // same shortcut again closes it
  g.cmd.run(view);
}, true);

// ---------- boot ----------
let theme;
try { theme = localStorage.theme; } catch {}
document.documentElement.dataset.theme = theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');

const soon = new Date(Date.now() + 7 * 864e5);
const SAMPLE = K(`Welcome to todue:
  ☐ ⌘K opens the command palette: every action with its shortcut
  ☐ ⌘↵ adds a task, ⌘D completes it @today
  ☐ ⌥C cancels, ⌥T marks today, ⌥D marks what you are doing
  ☐ ⌥1 ⌥2 ⌥3 set priority @high
    Indented plain lines like this are notes.
  ☐ Dates turn red once they pass @due(${T.stamp(soon).slice(0, 10)})
  ✔ Open the app @done(${T.stamp()})

Someday:
  ☐ ⌥A sweeps finished tasks into an Archive at the bottom
  ☐ ⌥F folds a project, ⌘1 shows only today
`);

const view = new EditorView({
  parent: $('editor'),
  state: EditorState.create({
    doc: '',
    extensions: [
      statsField, filterField, decorations, projectFold,
      history(), drawSelection(), highlightActiveLine(), EditorView.lineWrapping,
      indentUnit.of('  '), EditorState.allowMultipleSelections.of(true),
      codeFolding({ placeholderText: '···' }),
      foldGutter({ markerDOM: open => svg(open ? ICON.down : ICON.right, 14) }),
      editable.of(EditorView.editable.of(true)),
      EditorView.contentAttributes.of({ spellcheck: 'false', 'aria-label': 'Todo list' }),
      Prec.high(keymap.of([
        { key: 'Enter', run: enter },
        ...CMDS.filter(c => c.bind && !c.bind.startsWith('G:')).map(c => ({ key: c.bind, preventDefault: true, run: v => (c.run(v), true) })),
      ])),
      keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
      EditorView.updateListener.of(u => {
        if (u.docChanged || u.startState.field(filterField).spec !== u.state.field(filterField).spec) renderChrome(u.state);
        if (u.docChanged && !u.transactions.some(t => t.annotation(fromDisk))) {
          dirty = true;
          clearTimeout(saveTimer);
          // ponytail: quitting within 150ms of the last keystroke can drop it; flush from a Rust close handler if that ever bites
          saveTimer = setTimeout(save, 150);
        }
      }),
    ],
  }),
});

renderChrome(view.state);
invoke?.('file_path').then(p => $('path').textContent = p.replace(/^\/(Users|home)\/[^/]+/, '~'), () => {});
window.addEventListener('blur', save);
window.addEventListener('focus', load);
load().then(() => view.focus());
