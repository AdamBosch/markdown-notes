# markdown-notes

A local-first desktop notes app, meant to replace Obsidian for everyday notes.

**Status:** every step of the plan below works.

## Install it on Linux

Build the package with Node 22 or newer:

```
npm install
npm run package
```

On Ubuntu, Debian or Mint, install the `.deb`. The app then shows up in your applications menu:

```
sudo apt install ./release/markdown-notes-0.1.0.deb
```

To update, build again and add `--reinstall` to that command. To remove it, run `sudo apt remove markdown-notes`. Your notes and settings stay.

On other distributions, run the AppImage, which needs no install. It needs FUSE 2, which some distributions leave out:

```
chmod +x release/markdown-notes-0.1.0.AppImage
./release/markdown-notes-0.1.0.AppImage
```

## Run it from the code

Needs Node 22 or newer.

```
npm install
npm start
```

On first start it asks for your notes folder. Until the app has had some use, pick a copy of your notes.

## What it is for


- Notes are plain `.md` files in a normal folder tree
- LaTeX renders while you type: `$...$` inline, `$$...$$` block
- `[[links]]`, pictures and tables show formatted, and links follow a note when you rename it
- Drag files and folders in the list to move them. `Ctrl+click` or `Shift+click` selects several first, and links to them keep working
- Suggestions while you type: LaTeX commands in equations, note names after `[[`, and words from your notes. `Tab` takes the first one. View > Suggest words turns the words off
- Calendar: `Ctrl+Shift+A` shows a month or week. Click a day or hour to add an event or task, and drag it to move it. Each one is a note in the `Calendar` folder, with its date, times, location and tags at the top
- `#tags` work in notes and on the calendar. Click one to find everything with it, or search for `tag:#work`, which also finds `#work/meeting`
- Vim keys, if you want them: View > Vim keys. `:w` saves now, `:q` closes the tab. `y`, `d` and `p` use the normal clipboard; View > Vim keys use the clipboard turns that off, and then `"+y` and `"+p` still do. The app keeps `Ctrl+A`, `B`, `F`, `I`, `N`, `O`, `V`, `W` and `X`, so select a block with `Ctrl+Q`
- Light and dark: View > Appearance picks one, or follows the system
- Notes open side by side, to the left or right of the current one: `Ctrl+\` for right, `Ctrl+Shift+\` for left

## Plan

The full plan is in [Notes app plan](https://claude.ai/artifact/KYUi7Yu3i8cVXnUrG72xCb).

1. Files and editor
2. LaTeX
3. Autocomplete: LaTeX commands, words, note names
4. Side panes
5. Daily use: search, quick open, `[[links]]`, images, Linux package
6. Calendar with events and tasks

## Stack

TypeScript, Electron, React, CodeMirror 6, KaTeX, Dockview.

To work on the code, see [CLAUDE.md](CLAUDE.md).
