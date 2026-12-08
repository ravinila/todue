// node test.js
import assert from 'node:assert/strict';
import { isProject, toTask, setState, toggleTag, archive, appState, analyze, visibleLines } from './ui/src/todo.js';

const D = '2026-01-02';
assert.equal(appState('', D), 'todo');
assert.equal(appState('Work:\n  ☐ a', D), 'todue');
assert.equal(appState('☐ a @due(2026-01-01)', D), 'overdue');
assert.equal(appState('☐ a @due(2026-01-02)', D), 'todue');                    // due today is not overdue
assert.equal(appState('☐ a @doing\n☐ b', D), 'todoing');
assert.equal(appState('☐ a @doing\n☐ b @due(2026-01-01)', D), 'overdue');      // overdue wins
assert.equal(appState('✔ a @done(T) @due(2026-01-01)\n✘ b', D), 'todone');     // finished tasks are never overdue
assert.equal(appState('Archive:\n  ✔ old @done(T)', D), 'todo');               // archived tasks don't count

assert.equal(isProject('Work:'), true);
assert.equal(isProject('  ☐ call bob:'), false);
assert.equal(isProject('see http://x'), false);
assert.equal(toTask('  buy milk'), '  ☐ buy milk');

const done = setState('  ☐ buy milk @today', 'done', 'T');
assert.equal(done, '  ✔ buy milk @today @done(T)');
assert.equal(setState(done, 'done', 'T'), '  ☐ buy milk @today');          // toggles back
assert.equal(setState(done, 'cancelled', 'T'), '  ✘ buy milk @today @cancelled(T)'); // done -> cancelled swaps stamp
assert.equal(setState('a note', 'done', 'T'), 'a note');

assert.equal(toggleTag('☐ x', 'today'), '☐ x @today');
assert.equal(toggleTag('☐ x @today', 'today'), '☐ x');
assert.equal(toggleTag('☐ x @low', 'high', ['critical', 'high', 'low']), '☐ x @high');
assert.equal(toggleTag('☐ x @highlight', 'high'), '☐ x @highlight @high');

const src = `Work:
  ☐ keep me
  ✔ ship @done(T)
    a note about shipping
  ☐ also keep

Home:
  ✘ mow @cancelled(T)

Archive:
  ✔ old @done(T) @project(Work)
`;
assert.equal(archive(src), `Work:
  ☐ keep me
  ☐ also keep

Home:

Archive:
  ✔ ship @done(T) @project(Work)
    a note about shipping
  ✘ mow @cancelled(T) @project(Home)
  ✔ old @done(T) @project(Work)
`);
assert.equal(archive('A:\n  ☐ x'), 'A:\n  ☐ x'); // nothing to archive -> untouched

// analyze: what the sidebar and the name are built from
const doc = `Launch:
  ☐ editor core @critical @today
    a note
  ☐ palette @high @today
  ☐ fold @due(2026-12-12)
  ✔ saves @done(T)

Home:
  ☐ passport @due(2026-12-05)
  ✘ sync @cancelled(T)

Archive:
  ☐ ignored @today
`;
const a = analyze(doc, '2026-12-08');
assert.deepEqual(a.counts, { open: 4, done: 1, cancelled: 1, today: 2, upcoming: 1, overdue: 1 });
assert.deepEqual(a.projects, [{ name: 'Launch', line: 1, open: 3, total: 4 }, { name: 'Home', line: 8, open: 1, total: 2 }]);
assert.deepEqual(a.tags, [{ name: 'critical', count: 1 }, { name: 'high', count: 1 }]);
assert.equal(a.state, 'overdue');
assert.equal(a.archiveLine, 12);
assert.equal(a.tasks.length, 4);

// visibleLines: views hide everything that does not match
const shown = (spec, keep) => visibleLines(doc, spec, keep, '2026-12-08').map((v, i) => v ? i + 1 : 0).filter(Boolean);
assert.deepEqual(shown({}), doc.split('\n').map((_, i) => i + 1));
assert.deepEqual(shown({ view: 'today' }), [1, 2, 3, 4]);          // project, task + its note, task
assert.deepEqual(shown({ view: 'overdue' }), [8, 9]);
assert.deepEqual(shown({ view: 'upcoming' }), [1, 5]);
assert.deepEqual(shown({ view: 'tag', tag: 'high' }), [1, 4]);
assert.deepEqual(shown({ q: 'SYNC' }), [8, 10]);                   // text search also finds finished tasks
assert.deepEqual(shown({ view: 'overdue' }, [5]), [5, 8, 9]);       // the cursor line never disappears
assert.deepEqual(shown({ q: 'a' }).includes(7), true);             // blank line kept between two shown projects

console.log('ok');
