# markdown-notes

A local-first desktop notes app, meant to replace Obsidian for everyday notes.

**Status:** planning. There is no app code yet.

- Notes are plain `.md` files in a normal folder tree
- LaTeX renders while you type: `$...$` inline, `$$...$$` block
- Notes open side by side, to the left or right of the current one

## Plan

The full plan is in [Notes app plan](https://claude.ai/artifact/KYUi7Yu3i8cVXnUrG72xCb).

1. Files and editor
2. LaTeX
3. Autocomplete: LaTeX commands, words, note names
4. Side panes
5. Daily use: search, quick open, `[[links]]`, images, Linux package
6. Later: calendar with events

## Stack

TypeScript, Electron, React, CodeMirror 6, KaTeX, Dockview.
