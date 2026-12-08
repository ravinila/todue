const ta = document.getElementById('ta'), hl = document.getElementById('hl'),
      filter = document.getElementById('filter'), st = document.getElementById('st');
const PRIORITY = ['critical', 'high', 'low'];
const SAMPLE = `Welcome to bestodo:
  ☐ ⌘/Ctrl+Enter adds a task (or turns a plain line into one)
  ☐ ⌘/Ctrl+D completes this one, press again to reopen
  ☐ Alt+C cancels, Alt+T marks it for @today
  ☐ Alt+1 / 2 / 3 set priority @high
  ☐ Alt+↑ / ↓ move lines, Tab indents
    Indented plain lines like this are notes.
  ☐ Dates turn red when overdue @due(2026-01-01)
  ✔ Open the app @done(${stamp()})

Someday:
  ☐ Alt+A sweeps finished tasks into an Archive at the bottom
`;

let flashTimer;
function flash(msg) {
  st.textContent = msg;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => st.textContent = '', 2500);
}

// ---------- rendering ----------
const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function render() {
  const today = stamp().slice(0, 10), q = filter.value.trim().toLowerCase();
  const lines = ta.value.split('\n');
  const open = {};  // project line index -> open task count
  let cur = -1, arch = false;
  lines.forEach((l, i) => {
    if (isProject(l)) open[cur = i] = 0;
    else if (cur >= 0 && l.match(TASK)?.[2] === BOX) open[cur]++;
  });
  hl.innerHTML = lines.map((l, i) => {
    const m = l.match(TASK), proj = isProject(l);
    if (ARCHIVE.test(l)) arch = true;
    let cls = 'l' + (proj ? ' proj' : m ? (m[2] === BOX ? ' todo' : m[2] === DONE ? ' done' : ' cancel') : '');
    if (arch) cls += ' arch';
    if (q && !proj && !l.toLowerCase().includes(q)) cls += ' hide';
    let h = esc(l).replace(/(^|\s)(@([\w-]+)(?:\(([^)]*)\))?)/g, (_, sp, tag, name, arg) =>
      `${sp}<span class="tag t-${name}${name === 'due' && arg < today ? ' overdue' : ''}">${tag}</span>`);
    if (m) h = h.replace(/[☐✔✘]/, '<span class="mark">$&</span>');
    return `<div class="${cls}"${open[i] ? ` data-n="${open[i]}"` : ''}>${h || '​'}</div>`;
  }).join('');
  brand();
}

// The app's name follows the list: todo / todue / overdue / todoing / todone (header, title, window).
const brandEl = document.getElementById('brand');
let shown;
function brand() {
  const s = appState(ta.value);
  if (s === shown) return;
  shown = brandEl.dataset.s = document.title = s;
  const cut = s === 'overdue' ? 4 : 2;
  document.getElementById('pre').textContent = s.slice(0, cut);
  document.getElementById('stem').textContent = s.slice(cut);
  window.__TAURI__?.window.getCurrentWindow().setTitle(s);
}

// ---------- editing primitives (execCommand keeps native undo/redo working) ----------
const bol = (v, i) => i ? v.lastIndexOf('\n', i - 1) + 1 : 0;

function edit(s, e, text, a = s + text.length, b = a) {
  ta.focus();
  ta.setSelectionRange(s, e);
  if (text) document.execCommand('insertText', false, text);
  else if (s !== e) document.execCommand('delete');
  ta.setSelectionRange(a, b);
}

// [start, end) of the full lines touched by the selection (end excludes the trailing newline).
function lineRange() {
  const v = ta.value, a = ta.selectionStart;
  let b = ta.selectionEnd;
  if (b > a && v[b - 1] === '\n') b--;
  let e = v.indexOf('\n', b);
  if (e < 0) e = v.length;
  return [bol(v, a), e];
}

function mapLines(fn) {
  const [s, e] = lineRange(), a = ta.selectionStart, b = ta.selectionEnd;
  const old = ta.value.slice(s, e), neu = old.split('\n').map(fn).join('\n');
  if (neu === old) return;
  const end = s + neu.length;
  if (a !== b) return edit(s, e, neu, s, end);
  const caret = a === e ? end : old.slice(0, a - s) === neu.slice(0, a - s) ? a : a + neu.length - old.length;
  edit(s, e, neu, Math.max(s, Math.min(caret, end)));
}

// ---------- commands ----------
function newTask() {
  const [s, e] = lineRange(), line = ta.value.slice(s, e), multi = line.includes('\n');
  if (multi || (!TASK.test(line) && !isProject(line)))
    return mapLines(l => TASK.test(l) || isProject(l) || (multi && !l.trim()) ? l : toTask(l));
  const ind = line.match(/^[ \t]*/)[0] + (isProject(line) ? '  ' : '');
  edit(e, e, `\n${ind}${BOX} `);
}

function enter() {
  const p = ta.selectionStart, [s, e] = lineRange(), line = ta.value.slice(s, e), m = line.match(TASK);
  if (ta.selectionEnd !== p) return edit(p, ta.selectionEnd, '\n');
  if (m && !m[3].trim()) return edit(s, e, '');           // Enter on an empty bullet removes it
  const ind = line.match(/^[ \t]*/)[0];
  edit(p, p, '\n' + ind + (m && p > s + ind.length ? BOX + ' ' : ''));
}

function move(dir) {
  const v = ta.value, [s, e] = lineRange(), a = ta.selectionStart, b = ta.selectionEnd, cur = v.slice(s, e);
  if (dir < 0) {
    if (!s) return;
    const ps = bol(v, s - 1), d = s - ps;
    edit(ps, e, cur + '\n' + v.slice(ps, s - 1), a - d, b - d);
  } else {
    if (e === v.length) return;
    let ne = v.indexOf('\n', e + 1);
    if (ne < 0) ne = v.length;
    const next = v.slice(e + 1, ne), d = next.length + 1;
    edit(s, ne, next + '\n' + cur, a + d, b + d);
  }
}

function doArchive() {
  const neu = archive(ta.value);
  if (neu === ta.value) return flash('nothing to archive');
  edit(0, ta.value.length, neu, Math.min(ta.selectionStart, neu.length));
}

// ---------- persistence: Rust owns the file (~/bestodo.todo); localStorage only when opened in a plain browser ----------
const invoke = window.__TAURI__?.core.invoke;
let chain = Promise.resolve(), saveTimer, dirty = false;

function save() {
  clearTimeout(saveTimer);
  if (!dirty) return;
  dirty = false;
  const text = ta.value;
  // chained so two writes never overlap or land out of order
  chain = chain
    .then(() => invoke ? invoke('save', { text }) : void (localStorage.bestodo = text))
    .then(() => st.textContent = '', err => { dirty = true; st.textContent = 'NOT SAVED: ' + err; });
}

// Also runs on window focus, so edits made to the file in another editor show up.
async function load() {
  if (dirty) return;
  let text;
  try { text = invoke ? await invoke('load') : localStorage.bestodo; }
  catch (err) { ta.readOnly = true; return st.textContent = 'LOAD FAILED: ' + err; }  // read-only: never overwrite a file we could not read
  if (dirty) return;
  ta.readOnly = false;
  if (text == null) { text = SAMPLE; dirty = true; }
  if (text !== ta.value) { ta.value = text; render(); }
  save();
}

ta.addEventListener('input', () => {
  render();
  dirty = true;
  clearTimeout(saveTimer);
  // ponytail: quitting within 150ms of the last keystroke can drop it; flush from a Rust close handler if that ever bites
  saveTimer = setTimeout(save, 150);
});
window.addEventListener('blur', save);
window.addEventListener('focus', load);

// ---------- keys ----------
ta.addEventListener('keydown', e => {
  const mod = e.metaKey || e.ctrlKey, alt = e.altKey && !mod, k = e.code;
  const f =
    mod && k === 'Enter' ? newTask :
    mod && k === 'KeyD' ? () => mapLines(l => setState(l, 'done')) :
    alt && k === 'KeyC' ? () => mapLines(l => setState(l, 'cancelled')) :
    alt && k === 'KeyT' ? () => mapLines(l => toggleTag(l, 'today')) :
    alt && k === 'KeyD' ? () => mapLines(l => toggleTag(l, 'doing')) :
    alt && /^Digit[123]$/.test(k) ? () => mapLines(l => toggleTag(l, PRIORITY[k.slice(-1) - 1], PRIORITY)) :
    alt && k === 'ArrowUp' ? () => move(-1) :
    alt && k === 'ArrowDown' ? () => move(1) :
    alt && k === 'KeyA' ? doArchive :
    k === 'Tab' && !mod && !e.altKey ? () => mapLines(e.shiftKey ? l => l.replace(/^( {1,2}|\t)/, '') : l => l.trim() ? '  ' + l : l) :
    k === 'Enter' && !mod && !e.altKey && !e.shiftKey && !e.isComposing ? enter :
    k === 'Escape' && filter.value ? () => { filter.value = ''; render(); } :
    null;
  if (f) { e.preventDefault(); f(); }
});

document.addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey)) return;
  if (e.code === 'KeyF') { e.preventDefault(); filter.select(); }
  if (e.code === 'KeyS') { e.preventDefault(); dirty = true; save(); }
});

filter.addEventListener('input', render);
filter.addEventListener('keydown', e => {
  if (e.key === 'Escape') { filter.value = ''; render(); }
  if (e.key === 'Escape' || e.key === 'Enter') ta.focus();
});

load();
