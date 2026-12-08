// Pure text logic for bestodo. Loaded as a plain script in the browser, require()d by test.js.
const BOX = '☐', DONE = '✔', CANCEL = '✘';
const TASK = /^([ \t]*)([☐✔✘])\s(.*)$/;
const ARCHIVE = /^Archive:\s*$/;

const stamp = (d = new Date()) => {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// Any non-task line ending in ":" is a project header.
const isProject = l => !TASK.test(l) && /\S.*:\s*$/.test(l);
const toTask = l => l.replace(/^([ \t]*)/, `$1${BOX} `);

// state: 'done' | 'cancelled'. Applying the same state twice reopens the task.
function setState(line, state, now = stamp()) {
  const m = line.match(TASK);
  if (!m) return line;
  const [, ind, mark, rest] = m;
  const clean = rest.replace(/\s*@(done|cancelled)\([^)]*\)/g, '');
  const target = state === 'done' ? DONE : CANCEL;
  return mark === target ? `${ind}${BOX} ${clean}` : `${ind}${target} ${clean} @${state}(${now})`;
}

// Toggles @tag; other tags in `group` are removed (so priorities stay mutually exclusive).
function toggleTag(line, tag, group = [tag]) {
  if (!line.trim()) return line;
  const has = new RegExp(`(^|\\s)@${tag}\\b`).test(line);
  const stripped = line.replace(new RegExp(`\\s*@(${group.join('|')})\\b(\\([^)]*\\))?`, 'g'), '');
  return has ? stripped : `${stripped} @${tag}`;
}

// Moves done/cancelled tasks (and their indented notes) to the top of "Archive:", tagged with their project.
function archive(text) {
  const lines = text.split('\n');
  const ai = lines.findIndex(l => ARCHIVE.test(l));
  const body = ai < 0 ? lines : lines.slice(0, ai), old = ai < 0 ? [] : lines.slice(ai + 1);
  const indent = l => l.match(/^[ \t]*/)[0].length;
  const keep = [], moved = [];
  let project = '';
  for (let i = 0; i < body.length;) {
    const l = body[i], m = l.match(TASK);
    if (m && m[2] !== BOX) {
      moved.push(`  ${m[2]} ${m[3]}${project ? ` @project(${project})` : ''}`);
      for (i++; i < body.length && body[i].trim() && !TASK.test(body[i]) && indent(body[i]) > m[1].length; i++)
        moved.push('    ' + body[i].trim());
      continue;
    }
    // ponytail: nested projects are tagged with the nearest header only; build a path if nesting gets real use
    if (isProject(l)) project = l.trim().slice(0, -1);
    keep.push(l);
    i++;
  }
  if (!moved.length) return text;
  return `${keep.join('\n').trimEnd()}\n\nArchive:\n${[...moved, ...old].join('\n').trimEnd()}\n`;
}

// The name the app wears. Archived tasks don't count; overdue beats @doing beats plain pending.
function appState(text, today = stamp().slice(0, 10)) {
  let open = 0, finished = 0, overdue = false, doing = false;
  for (const l of text.split('\n')) {
    if (ARCHIVE.test(l)) break;
    const m = l.match(TASK);
    if (!m) continue;
    if (m[2] !== BOX) { finished++; continue; }
    open++;
    const due = m[3].match(/(?:^|\s)@due\(([^)]*)\)/);
    if (due && due[1] < today) overdue = true;
    if (/(^|\s)@doing\b/.test(m[3])) doing = true;
  }
  return overdue ? 'overdue' : doing ? 'todoing' : open ? 'todue' : finished ? 'todone' : 'todo';
}

if (typeof module !== 'undefined')
  module.exports = { BOX, DONE, CANCEL, TASK, stamp, isProject, toTask, setState, toggleTag, archive, appState };
