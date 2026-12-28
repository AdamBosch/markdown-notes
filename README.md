# markdown-notes

A local-first desktop notes app, meant to replace Obsidian for everyday notes.

**Status:** step 1 of the plan works: folders, tabs, formatted markdown and safe saving. Equations are recognised but not drawn yet.

## Run it

Needs Node 22 or newer.

```
npm install
npm start
```

On first start it asks for your notes folder. Until the app has had some use, pick a copy of your notes.

## What it is for


- Notes are plain `.md` files in a normal folder tree
- LaTeX renders while you type: `$...$` inline, `$$...$$` block
- Suggestions while you type: LaTeX commands in equations, and words from your notes. `Tab` takes the first one. View > Suggest words turns the words off
- Notes open side by side, to the left or right of the current one: `Ctrl+\` for right, `Ctrl+Shift+\` for left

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

To work on the code, see [CLAUDE.md](CLAUDE.md).
