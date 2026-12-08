// Pure text logic for todue: no DOM, no editor. Bundled into the app, imported directly by test.js.
export const BOX = '☐', DONE = '✔', CANCEL = '✘';
export const TASK = /^([ \t]*)([☐✔✘])\s(.*)$/;
export const ARCHIVE = /^Archive:\s*$/;

export const stamp = (d = new Date()) => {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// Any non-task line ending in ":" is a project header.
export const isProject = l => !TASK.test(l) && /\S.*:\s*$/.test(l);
export const toTask = l => l.replace(/^([ \t]*)/, `$1${BOX} `);

// state: 'done' | 'cancelled'. Applying the same state twice reopens the task.
export function setState(line, state, now = stamp()) {
  const m = line.match(TASK);
  if (!m) return line;
  const [, ind, mark, rest] = m;
  const clean = rest.replace(/\s*@(done|cancelled)\([^)]*\)/g, '');
  const target = state === 'done' ? DONE : CANCEL;
  return mark === target ? `${ind}${BOX} ${clean}` : `${ind}${target} ${clean} @${state}(${now})`;
}

// Toggles @tag; other tags in `group` are removed (so priorities stay mutually exclusive).
export function toggleTag(line, tag, group = [tag]) {
  if (!line.trim()) return line;
  const has = new RegExp(`(^|\\s)@${tag}\\b`).test(line);
  const stripped = line.replace(new RegExp(`\\s*@(${group.join('|')})\\b(\\([^)]*\\))?`, 'g'), '');
  return has ? stripped : `${stripped} @${tag}`;
}

// Moves done/cancelled tasks (and their indented notes) to the top of "Archive:", tagged with their project.
export function archive(text) {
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

// What one open task's text says about it.
export function classify(rest, today = stamp().slice(0, 10)) {
  const c = { tags: [], today: false, doing: false, overdue: false, upcoming: false };
  for (const m of rest.matchAll(/(?:^|\s)@([\w-]+)(?:\(([^)]*)\))?/g)) {
    c.tags.push(m[1]);
    if (m[1] === 'today') c.today = true;
    if (m[1] === 'doing') c.doing = true;
    if (m[1] === 'due' && m[2]) m[2] < today ? c.overdue = true : c.upcoming = true;
  }
  return c;
}

const SMART = new Set(['due', 'today']);  // these have their own views, so they are not listed as tags

// Everything the chrome shows: counts, projects, tags, open tasks, and the name the app wears.
// Archived tasks don't count. State: overdue beats @doing beats plain pending.
export function analyze(text, today = stamp().slice(0, 10)) {
  const counts = { open: 0, done: 0, cancelled: 0, today: 0, upcoming: 0, overdue: 0 };
  const projects = [], tasks = [], tagCount = new Map(), lines = text.split('\n');
  let project = null, doing = false, archiveLine = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], m = l.match(TASK);
    if (ARCHIVE.test(l)) { archiveLine = i + 1; break; }
    if (!m) {
      if (isProject(l)) projects.push(project = { name: l.trim().slice(0, -1), line: i + 1, open: 0, total: 0 });
      continue;
    }
    if (project) project.total++;
    if (m[2] !== BOX) { counts[m[2] === DONE ? 'done' : 'cancelled']++; continue; }
    counts.open++;
    if (project) project.open++;
    const c = classify(m[3], today);
    if (c.today) counts.today++;
    if (c.overdue) counts.overdue++;
    if (c.upcoming) counts.upcoming++;
    if (c.doing) doing = true;
    for (const t of new Set(c.tags)) if (!SMART.has(t)) tagCount.set(t, (tagCount.get(t) || 0) + 1);
    tasks.push({ line: i + 1, text: m[3], project: project ? project.name : '' });
  }
  const tags = [...tagCount].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const state = counts.overdue ? 'overdue' : doing ? 'todoing' : counts.open ? 'todue'
    : counts.done + counts.cancelled ? 'todone' : 'todo';
  return { counts, projects, tags, tasks, archiveLine, state };
}

export const appState = (text, today) => analyze(text, today).state;

// Which lines a view shows. view: all | today | upcoming | overdue | tag (with `tag`); q narrows any view by text.
// Notes follow their task, a project shows when one of its tasks does, `keep` (1-based line numbers) always shows.
export function visibleLines(text, { view = 'all', tag = '', q = '' } = {}, keep = [], today = stamp().slice(0, 10)) {
  const lines = text.split('\n'), vis = new Array(lines.length).fill(true);
  q = q.trim().toLowerCase();
  if (view === 'all' && !q) return vis;
  const inView = rest => {
    const c = classify(rest, today);
    return view === 'tag' ? c.tags.includes(tag) : c[view];
  };
  let project = -1, taskShown = false, archived = false;
  lines.forEach((l, i) => {
    const m = l.match(TASK);
    archived = archived || ARCHIVE.test(l);
    if (archived && view !== 'all') vis[i] = false;   // views are about live work; text search still reaches the archive
    else if (m) {
      taskShown = vis[i] = (view === 'all' || (m[2] === BOX && inView(m[3]))) && (!q || l.toLowerCase().includes(q));
      if (taskShown && project >= 0) vis[project] = true;
    } else if (isProject(l)) { project = i; vis[i] = taskShown = false; }
    else vis[i] = !!l.trim() && taskShown;
  });
  // keep one blank line above each shown project so groups stay apart
  let any = false;
  for (let i = 1; i < lines.length; i++) {
    if (any && vis[i] && isProject(lines[i]) && !lines[i - 1].trim()) vis[i - 1] = true;
    any = any || vis[i - 1];
  }
  for (const n of keep) if (n >= 1 && n <= lines.length) vis[n - 1] = true;
  return vis;
}
