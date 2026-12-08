# todue

A keyboard-first, plain-text todo app for the desktop (Tauri 2 + Rust, CodeMirror 6).
Your list is one text file, `~/todue.todo`, in the PlainTasks format, so any editor can open it.

The app wears the state of your list. Its name, window title and dock icon change with it:

| List state | Name |
|---|---|
| Nothing added | `todo` |
| Tasks pending | `todue` |
| Something past its `@due` date | `overdue` |
| A task tagged `@doing` | `todoing` |
| Everything finished | `todone` |

## Format

```
Project name:                    a line ending in ":" starts a project
  ☐ open task @today @high @due(2026-12-31)
    indented plain lines are notes
  ✔ finished @done(2026-12-08 10:00)
  ✘ dropped @cancelled(2026-12-08 10:00)

Archive:
```

## Run

```
npm install
npm run dev      # desktop app with live rebuild
npm test         # text-logic checks
npm run build    # installable bundle
```

Press `⌘K` in the app for every command and its shortcut, `⌘/` for the full list.
Set `TODUE_FILE=/path/to/file.todo` to use a different file.

## Layout

- `ui/src/todo.js`: pure text rules (states, tags, archive, views). Covered by `test.js`.
- `ui/src/main.js`: editor, sidebar, palette, shortcuts. One `CMDS` table drives all of them.
- `ui/index.html`: shell and styles.
- `src-tauri/src/main.rs`: file load/save (atomic), window title and dock icon per state.
- `src-tauri/icons/state/`: the five logo marks (SVG sources and rendered PNGs).
