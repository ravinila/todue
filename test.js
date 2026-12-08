// node test.js
const assert = require('node:assert/strict');
const { isProject, toTask, setState, toggleTag, archive, appState } = require('./ui/todo.js');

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

console.log('ok');
