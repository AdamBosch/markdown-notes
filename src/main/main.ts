import { app, BrowserWindow, dialog, ipcMain, Menu, type MenuItem, nativeTheme, net, protocol, session, shell } from 'electron';
import { watch, type FSWatcher } from 'chokidar';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AppEvent, AppState, Command, MenuEntry, NotesApi } from '../shared/api';
import { Settings, type Theme, THEMES } from './settings';
import { kindOf, Vault } from './vault';

const UI = 'app://ui';
const RENDERER = path.join(__dirname, 'renderer');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// The app itself never contacts the internet, so Chromium should not either.
app.commandLine.appendSwitch('disable-component-update');

let window: BrowserWindow | null = null;
let settings: Settings;
let vault: Vault | null = null;
let watcher: FSWatcher | null = null;
let canClose = false;

const send = (event: AppEvent) => window?.webContents.send('event', event);

function requireVault(): Vault {
  if (!vault) throw new Error('No notes folder is open.');
  return vault;
}

function state(): AppState {
  return {
    folder: vault?.root ?? null,
    layout: vault ? (settings.data.layouts[vault.root] ?? null) : null,
    wordSuggestions: settings.data.wordSuggestions,
    vimKeys: settings.data.vimKeys,
    vimClipboard: settings.data.vimClipboard,
  };
}

async function openVault(folder: string): Promise<void> {
  const next = await Vault.open(folder);
  await watcher?.close();
  vault = next;
  settings.data.folder = next.root;
  settings.save();

  let treeTimer: NodeJS.Timeout | undefined;
  const treeChanged = () => {
    clearTimeout(treeTimer);
    treeTimer = setTimeout(() => send({ type: 'tree-changed' }), 100);
  };
  const rel = (full: string) => path.relative(next.root, full).split(path.sep).join('/');
  watcher = watch(next.root, {
    ignoreInitial: true,
    followSymlinks: false,
    // Hidden files belong to other programs, such as .obsidian and .git.
    ignored: (full) => rel(full).split('/').some((part) => part.startsWith('.') && part !== '..'),
  });
  watcher
    .on('add', (full) => (treeChanged(), send({ type: 'file-changed', path: rel(full) })))
    .on('change', (full) => send({ type: 'file-changed', path: rel(full) }))
    .on('unlink', (full) => (treeChanged(), send({ type: 'file-removed', path: rel(full) })))
    .on('addDir', treeChanged)
    .on('unlinkDir', treeChanged)
    .on('error', (error) => console.error('Watching the notes folder failed:', error));
}

/** On Linux the system's menu bar ignores dark mode, so the page draws it. See MenuBar.tsx. */
const DRAW_MENU = process.platform !== 'darwin';

const shortcut = (item: MenuItem) => {
  // Entries with a role, such as Copy, keep their shortcut here. Electron's types leave it out.
  const { getDefaultRoleAccelerator } = item as { getDefaultRoleAccelerator?: () => string | undefined };
  return String(item.accelerator ?? getDefaultRoleAccelerator?.call(item) ?? '')
    .replace(/CmdOrCtrl|CommandOrControl|Control/g, 'Ctrl')
    .replace(/Plus$/, '+');
};

/** An entry's id is its place in the menu, such as 2.0. */
const menuEntries = (menu: Menu, prefix = ''): MenuEntry[] =>
  menu.items.map((item, index) => ({
    id: `${prefix}${index}`,
    label: item.label.replace('&', ''),
    type: item.type,
    checked: item.checked,
    shortcut: shortcut(item),
    mnemonic: (/&(.)/.exec(item.label)?.[1] ?? item.label.charAt(0)).toLowerCase(),
    submenu: item.submenu ? menuEntries(item.submenu, `${prefix}${index}.`) : undefined,
  }));

const handlers: Omit<NotesApi, 'onEvent'> = {
  getState: async () => state(),
  chooseFolder: async () => {
    const picked = await dialog.showOpenDialog(window!, {
      title: 'Choose your notes folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled) return;
    await openVault(picked.filePaths[0]);
    send({ type: 'state', state: state() });
  },
  saveLayout: async (folder, layout) => {
    settings.data.layouts[folder] = layout;
    settings.save();
  },
  tree: () => requireVault().tree(),
  read: (rel) => requireVault().read(rel),
  write: (rel, text, baseHash) => requireVault().write(rel, text, baseHash),
  createNote: (folder, name) => requireVault().createNote(folder, name),
  createFolder: (folder, name) => requireVault().createFolder(folder, name),
  move: (from, to) => requireVault().move(from, to),
  linkingNotes: () => requireVault().linkingNotes(),
  calendarNotes: () => requireVault().calendarNotes(),
  tags: () => requireVault().tags(),
  trash: async (rel) => {
    const full = await requireVault().resolve(rel);
    if (full === requireVault().root) throw new Error('The notes folder itself cannot be deleted.');
    await shell.trashItem(full);
  },
  search: (query) => requireVault().search(query),
  words: () => requireVault().words(),
  saveImage: (name, bytes) => requireVault().saveImage(name, bytes),
  openPdf: async (rel) => {
    if (kindOf(rel) !== 'pdf') throw new Error('Only PDF files open in another program.');
    const problem = await shell.openPath(await requireVault().resolve(rel));
    if (problem) throw new Error(problem);
  },
  openExternal: async (url) => {
    if (!/^(https?|mailto):/i.test(url)) throw new Error('Only web and email links can be opened.');
    await shell.openExternal(url);
  },
  menu: async () => (DRAW_MENU ? menuEntries(Menu.getApplicationMenu()!) : []),
  runMenuItem: async (id) => {
    let menu: Menu | undefined = Menu.getApplicationMenu()!;
    let item: MenuItem | undefined;
    for (const index of id.split('.')) {
      item = menu?.items[Number(index)];
      menu = item?.submenu;
    }
    if (!item || item.submenu) throw new Error('There is no such menu item.');
    if (item.role === 'undo' || item.role === 'redo') {
      // The role misses changes the editor made itself, such as a paste. The keys reach the note's own history.
      const key = { keyCode: 'Z', modifiers: item.role === 'undo' ? ['control' as const] : ['control' as const, 'shift' as const] };
      window?.webContents.sendInputEvent({ type: 'rawKeyDown', ...key });
      window?.webContents.sendInputEvent({ type: 'keyUp', ...key });
      return;
    }
    item.click({}, window, window?.webContents);
  },
  readyToClose: async (unsaved) => {
    if (unsaved.length) {
      const { response } = await dialog.showMessageBox(window!, {
        type: 'warning',
        message: 'Some notes are not saved',
        detail: `${unsaved.join('\n')}\n\nIf you close now, your latest changes to them are lost.`,
        buttons: ['Go back', 'Close anyway'],
        defaultId: 0,
        cancelId: 0,
      });
      if (response === 0) return;
    }
    canClose = true;
    window?.close();
  },
};

for (const [name, handler] of Object.entries(handlers)) {
  ipcMain.handle(name, (event, ...args) => {
    if (!event.senderFrame?.url.startsWith(`${UI}/`)) throw new Error('Refused.');
    return (handler as (...a: unknown[]) => unknown)(...args);
  });
}

/** Serves the interface from app://ui and pictures in the notes folder from app://files. */
async function serve(request: Request): Promise<Response> {
  const url = new URL(request.url);
  try {
    const rel = decodeURIComponent(url.pathname).slice(1);
    let file: string;
    if (url.host === 'files') {
      if (kindOf(rel) !== 'image') return new Response(null, { status: 403 });
      file = await requireVault().resolve(rel);
    } else {
      file = path.join(RENDERER, rel || 'index.html');
      if (!file.startsWith(RENDERER + path.sep)) return new Response(null, { status: 403 });
    }
    return await net.fetch(pathToFileURL(file).toString());
  } catch {
    return new Response(null, { status: 404 });
  }
}

const THEME_LABELS: Record<Theme, string> = { system: 'Same as system', light: 'Light', dark: 'Dark' };

/** Shows behind the page while it loads or the window grows. The same as --page in styles.css. */
const pageColor = () => (nativeTheme.shouldUseDarkColors ? '#1b1d21' : '#ffffff');

function buildMenu(): void {
  const item = (label: string, command: Command, accelerator?: string) => ({
    label,
    accelerator,
    click: () => send({ type: 'command', command }),
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '&File',
        submenu: [
          item('New note', 'new-note', 'CmdOrCtrl+N'),
          item('New folder', 'new-folder', 'CmdOrCtrl+Shift+N'),
          { type: 'separator' },
          item('Open note by name', 'quick-open', 'CmdOrCtrl+O'),
          item('Search all notes', 'search', 'CmdOrCtrl+Shift+F'),
          item('Calendar', 'calendar', 'CmdOrCtrl+Shift+A'),
          { type: 'separator' },
          item('Close tab', 'close-tab', 'CmdOrCtrl+W'),
          { type: 'separator' },
          { label: 'Choose notes folder…', click: () => void handlers.chooseFolder().catch(showError) },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      { role: 'editMenu' },
      {
        label: '&View',
        submenu: [
          item('Show or hide sidebar', 'toggle-sidebar', 'CmdOrCtrl+Shift+E'),
          {
            label: 'Suggest words',
            type: 'checkbox',
            checked: settings.data.wordSuggestions,
            click: ({ checked }) => {
              settings.data.wordSuggestions = checked;
              settings.save();
              send({ type: 'state', state: state() });
            },
          },
          {
            label: 'Vim keys',
            type: 'checkbox',
            checked: settings.data.vimKeys,
            click: ({ checked }) => {
              settings.data.vimKeys = checked;
              settings.save();
              send({ type: 'state', state: state() });
            },
          },
          {
            label: 'Vim keys use the clipboard',
            type: 'checkbox',
            checked: settings.data.vimClipboard,
            click: ({ checked }) => {
              settings.data.vimClipboard = checked;
              settings.save();
              send({ type: 'state', state: state() });
            },
          },
          {
            label: 'Appearance',
            submenu: THEMES.map((theme) => ({
              label: THEME_LABELS[theme],
              type: 'radio' as const,
              checked: settings.data.theme === theme,
              click: () => {
                // The page's colours follow this by themselves.
                nativeTheme.themeSource = theme;
                settings.data.theme = theme;
                settings.save();
              },
            })),
          },
          { type: 'separator' },
          item('Open to the right', 'open-right', 'CmdOrCtrl+\\'),
          item('Open to the left', 'open-left', 'CmdOrCtrl+Shift+\\'),
          { type: 'separator' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { role: 'resetZoom' },
          { role: 'togglefullscreen' },
          { role: 'toggleDevTools' },
        ],
      },
    ]),
  );
}

const showError = (error: unknown) =>
  dialog.showErrorBox('Markdown Notes', error instanceof Error ? error.message : String(error));

function createWindow(): void {
  canClose = false;
  window = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 480,
    minHeight: 320,
    backgroundColor: pageColor(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // On Linux this would download dictionaries from the internet.
      spellcheck: false,
    },
  });
  // Only hidden: its shortcuts keep working.
  if (DRAW_MENU) window.setMenuBarVisibility(false);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('render-process-gone', () => (canClose = true));
  window.on('close', (event) => {
    if (canClose) return;
    event.preventDefault();
    send({ type: 'closing' });
  });
  window.on('closed', () => (window = null));
  void window.loadURL(`${UI}/index.html`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  void app.whenReady().then(async () => {
    settings = new Settings(path.join(app.getPath('userData'), 'settings.json'));
    nativeTheme.themeSource = settings.data.theme;
    nativeTheme.on('updated', () => window?.setBackgroundColor(pageColor()));
    // The Vim keys copy to the clipboard and paste from it. Nothing else is allowed.
    const allowed = ['clipboard-read', 'clipboard-sanitized-write'];
    session.defaultSession.setPermissionRequestHandler((_contents, permission, decide) => decide(allowed.includes(permission)));
    session.defaultSession.setSpellCheckerEnabled(false);
    protocol.handle('app', serve);
    // If the folder has moved, the welcome screen asks for it again.
    if (settings.data.folder) await openVault(settings.data.folder).catch(() => undefined);
    buildMenu();
    createWindow();
  });
}
