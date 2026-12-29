# Working on markdown-notes

## Commands

- `npm start` builds and runs the app
- `npm run typecheck` and `npm test` are fast. `npm run test:app` builds, then drives the real app
- `npm run package` builds the Linux packages into `release/`. `npm run test:package` also tests the packaged app
- On a machine without a screen: `xvfb-run -a npm run test:app`

## Where things are

| Path | What it holds |
| --- | --- |
| `src/shared/api.ts` | Everything the interface can ask the file side to do |
| `src/shared/calendar.ts` | What a calendar entry looks like as a note: `readEntry` and `entryChanges` |
| `src/shared/frontmatter.ts` | Reads the settings at the top of a note, and changes them without touching the other lines |
| `src/shared/tags.ts` | What counts as a `#tag`, and finding them |
| `src/main/vault.ts` | All file access. Paths are checked in `resolve` |
| `src/main/main.ts` | Window, menu, file watching |
| `src/editor/` | The editor. It knows nothing about files or React |
| `src/editor/extensions.ts` | The list of editor features |
| `src/editor/preview.ts` | Decides when to redraw. `inlineRule` and `blockRule` decide what |
| `src/editor/markdown.ts` | `$`, `$$`, `[[links]]`, `#tags` and settings blocks as syntax |
| `src/editor/links.ts`, `images.ts`, `tables.ts` | Drawing links, pictures and tables. `LinkHost` is how they ask about other files |
| `src/editor/inlineDom.ts` | Formats text inside table cells. New inline elements need a case here too |
| `src/renderer/links.ts` | Finds what a link leads to, and updates links after a rename or move |
| `src/editor/autocomplete.ts` | Suggestions while typing, and closing `$$`. New kinds go in `override` |
| `src/editor/mathPreview.ts` | Draws equations, and moves the cursor into them |
| `src/editor/vim.ts` | Vim keys, and which shortcuts stay with the app (`APP_KEYS`). A new Ctrl shortcut that Vim also uses goes there |
| `src/editor/vimClipboard.ts` | Keeps Vim's own register and the clipboard the same |
| `src/renderer/documents.ts` | Open notes: saving, conflicts, one note in several panes |
| `src/renderer/workspace.ts` | Opening, finding and closing tabs. Saving and restoring the panes |
| `src/renderer/SearchPanel.tsx`, `QuickOpen.tsx` | Searching text, and opening a note by name. `match.ts` ranks names |
| `src/renderer/Sidebar.tsx`, `DragLabel.tsx` | The file list: selecting, dragging and renaming. The label that follows the pointer while dragging |
| `src/renderer/calendar/` | The calendar tab. `CalendarHost` is how it changes notes. `layout.ts` places overlapping entries |
| `src/renderer/MenuBar.tsx` | Draws the menu that `buildMenu` in `main.ts` defines, except on a Mac |
| `src/renderer/styles.css` | Every colour, as a variable with a light and a dark value |
| `src/renderer/App.tsx` | Puts it together. Menu commands go in `commands` |

## Rules

- A note must never be lost. Every save goes through `NoteDocument.save`, which checks that the file is still the version the edits started from. Moves and deletes go through `Documents`.
- The interface has no file access. Add a function to `NotesApi`, handle it in `main.ts`, and list it in `preload.ts`.
- Never put a note's text into the page as HTML. Build elements and set `textContent`. KaTeX output is the one exception.
- The app contacts the internet only for pictures a note links to.
- Anything that replaces whole lines or adds blocks in the editor must be a `blockRule`. CodeMirror throws if an `inlineRule` does it.
- Colours come from the variables at the top of `styles.css`, so both modes work. CodeMirror always thinks the page is light, so override its colours there too.
- Dates and times are plain text without a time zone. Count days with `src/shared/dates.ts`, not with `Date`.
- Every feature gets a test in `e2e/` that uses it the way a person would.
