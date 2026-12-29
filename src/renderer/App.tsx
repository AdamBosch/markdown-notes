import { DockviewReact, type DockviewTheme } from 'dockview-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type NoteLink, revealHeading } from '../editor/links';
import { refreshPreview } from '../editor/preview';
import { revealLine } from '../editor/reveal';
import { shareClipboard } from '../editor/vimClipboard';
import { CALENDAR_FOLDER, type Entry, entryChanges, type EntryFields, fileNameFor, readEntry } from '../shared/calendar';
import { searchedText } from '../shared/tags';
import type { AppState, Command, NotesApi, TreeNode } from '../shared/api';
import { CalendarContext, type CalendarHost, CalendarPane } from './calendar/CalendarPane';
import { Documents, errorMessage, type FileMove } from './documents';
import { linkHostFor, LinkIndex, newNotePath } from './links';
import { MenuBar } from './MenuBar';
import { DocumentsContext, ImagePane, LinksContext, NotePane, VimKeysContext } from './panes';
import { QuickOpen } from './QuickOpen';
import { SearchPanel } from './SearchPanel';
import { Sidebar, type TreeActions } from './Sidebar';
import { useSuggestions } from './words';
import { editors, focusEditor, folderOf, joinPath, type Place, titleOf, withEditor, Workspace } from './workspace';

const components = { note: NotePane, image: ImagePane, calendar: CalendarPane };
const theme: DockviewTheme = { name: 'notes', className: 'dockview-theme-notes', dndOverlayMounting: 'absolute' };

const MAX_RECENT = 50;

/** The files used last, newest first. Remembered separately for each notes folder. */
function loadRecent(folder: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(`recent:${folder}`) ?? '[]');
  } catch {
    return [];
  }
}

export function App({ api }: { api: NotesApi }) {
  const [state, setState] = useState<AppState | null>(null);

  useEffect(() => {
    const stop = api.onEvent((event) => {
      if (event.type === 'state') setState(event.state);
    });
    void api.getState().then(setState);
    return stop;
  }, []);

  const shareVim = !!state?.vimKeys && state.vimClipboard;
  useEffect(() => (shareVim ? shareClipboard() : undefined), [shareVim]);

  if (!state) return null;
  return (
    <>
      <MenuBar api={api} />
      {state.folder ? (
        <VimKeysContext value={state.vimKeys}>
          {/* The key starts everything afresh when another folder is chosen. */}
          <Notes key={state.folder} api={api} folder={state.folder} layout={state.layout} wordSuggestions={state.wordSuggestions} />
        </VimKeysContext>
      ) : (
        <Welcome api={api} />
      )}
    </>
  );
}

function Welcome({ api }: { api: NotesApi }) {
  // With no folder open there is nothing to save, so the window can always close.
  useEffect(() => api.onEvent((event) => event.type === 'closing' && void api.readyToClose([])), []);
  return (
    <main className="welcome">
      <h1>Markdown Notes</h1>
      <p>Your notes are plain files in a folder you pick. An existing Obsidian vault works as it is.</p>
      <button className="primary" autoFocus onClick={() => void api.chooseFolder()}>
        Choose notes folder
      </button>
    </main>
  );
}

function Notes({ api, folder, layout, wordSuggestions }: { api: NotesApi; folder: string; layout: unknown; wordSuggestions: boolean }) {
  useSuggestions(api, wordSuggestions);
  const documents = useMemo(() => new Documents(api), []);
  const workspace = useRef<Workspace | null>(null);
  const linkIndex = useRef(new LinkIndex([]));
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [sidebar, setSidebar] = useState(true);
  const [recent, setRecent] = useState(() => loadRecent(folder));
  const [quickOpen, setQuickOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchAsked, setSearchAsked] = useState(0);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  /** Runs something that can fail, and shows the reason if it does. */
  const attempt = useCallback(async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
    } catch (problem) {
      setError(errorMessage(problem));
    }
  }, []);
  const refresh = useCallback(async () => {
    const next = await api.tree();
    setTree(next);
    linkIndex.current = LinkIndex.fromTree(next);
    // Links and pictures look different when what they lead to is missing.
    for (const view of editors.values()) view.dispatch({ effects: refreshPreview.of(null) });
    return next;
  }, []);

  useEffect(() => {
    if (!activePath) return;
    const next = [activePath, ...recent.filter((path) => path !== activePath)].slice(0, MAX_RECENT);
    localStorage.setItem(`recent:${folder}`, JSON.stringify(next));
    setRecent(next);
  }, [activePath]);
  // The note being read is the one you do not need to go to, so it is not listed as recent.
  const recentOthers = useMemo(() => recent.filter((path) => path !== activePath), [recent, activePath]);

  const focusCurrent = () => {
    const view = workspace.current?.activeEditor;
    if (view) focusEditor(view);
  };
  const showFiles = () => {
    setSidebar(true);
    setSearching(false);
  };
  const showSearch = () => {
    setSidebar(true);
    setSearching(true);
    setSearchAsked((n) => n + 1);
  };
  /** Opens a file and moves the cursor into it, to a line that contains `query` if one is given. */
  const goTo = (file: Pick<TreeNode, 'path' | 'kind'>, place: Place, line?: number) => {
    if (file.kind === 'pdf') return void attempt(() => api.openPdf(file.path));
    const id = workspace.current?.open(file, place);
    if (!id || file.kind !== 'note') return;
    withEditor(id, (view) => {
      focusEditor(view);
      if (line) revealLine(view, line, searchedText(query));
    });
  };

  /** Moves or renames files and folders, and everything that refers to them. One that cannot move does not stop the others. */
  const moveFiles = async (moves: FileMove[]) => {
    const before = LinkIndex.fromTree(await api.tree());
    const done: FileMove[] = [];
    const problems: string[] = [];
    for (const move of moves) {
      try {
        await documents.move(move.from, move.to);
        workspace.current?.moved(move.from, move.to);
        done.push(move);
      } catch (problem) {
        problems.push(errorMessage(problem));
      }
    }
    if (done.length) {
      setActivePath(workspace.current?.activePath ?? null);
      await refresh();
      const failed = await documents.updateLinks(before, done);
      if (failed.length) problems.push(`Moved, but the links in these notes could not be updated: ${failed.map(titleOf).join(', ')}`);
    }
    if (problems.length) throw new Error(problems.join(' '));
  };

  const actions: TreeActions = {
    open: (node, place) => {
      if (node.kind === 'pdf') void attempt(() => api.openPdf(node.path));
      else workspace.current?.open(node, place);
    },
    createNote: (parent) =>
      void attempt(async () => {
        const path = await api.createNote(parent, 'Untitled');
        await refresh();
        workspace.current?.open({ path, kind: 'note' });
        showFiles();
        setRenaming(path);
      }),
    createFolder: (parent) =>
      void attempt(async () => {
        const path = await api.createFolder(parent, 'New folder');
        await refresh();
        showFiles();
        setRenaming(path);
      }),
    move: (moves) => void attempt(() => moveFiles(moves)),
    trash: (nodes) =>
      void attempt(async () => {
        const [first] = nodes;
        if (nodes.length > 1) {
          if (!confirm(`Move these ${nodes.length} items to the trash?\n\n${nodes.map((node) => node.name).join('\n')}`)) return;
        } else if (first.children?.length && !confirm(`Move "${first.name}" and everything in it to the trash?`)) return;
        try {
          for (const { path } of nodes) {
            await documents.trash(path);
            workspace.current?.closeUnder(path);
          }
        } finally {
          await refresh();
        }
      }),
  };

  const createEntry = async (fields: EntryFields) => {
    const path = await api.createNote(CALENDAR_FOLDER, fileNameFor(fields.title));
    await documents.change(path, (text) => entryChanges(path, text, fields));
    await refresh();
  };
  const updateEntry = async (entry: Entry, fields: Partial<EntryFields>) => {
    let path = entry.path;
    // The file is named after the title, unless it was given another name or that one is taken.
    if (fields.title && fields.title !== entry.title && titleOf(entry.path) === fileNameFor(entry.title)) {
      const wanted = joinPath(folderOf(entry.path), `${fileNameFor(fields.title)}.md`);
      const taken = LinkIndex.fromTree(await api.tree()).paths.some((other) => other.toLowerCase() === wanted.toLowerCase());
      if (!taken) path = wanted;
    }
    // The note may be newer than what the calendar shows, so start from what it says now.
    await documents.change(entry.path, (text) => entryChanges(path, text, { ...(readEntry(entry.path, text) ?? entry), ...fields }));
    if (path !== entry.path) await moveFiles([{ from: entry.path, to: path }]);
  };
  const calendarHost = useMemo(
    (): CalendarHost => ({
      api,
      create: createEntry,
      update: updateEntry,
      trash: (path) => actions.trash([{ path, name: titleOf(path), kind: 'note' }]),
      open: (path) => goTo({ path, kind: 'note' }, 'tab'),
      failed: (problem) => setError(errorMessage(problem)),
    }),
    [],
  );

  /** Opens what a link in the note `from` leads to. A note that does not exist yet is created. */
  const openLink = async (link: NoteLink, from: string, beside: boolean) => {
    let path = linkIndex.current.resolve(link, from);
    if (!path) {
      const wanted = newNotePath(link, from);
      if (!wanted) throw new Error(`"${link.target}" is not in your notes folder.`);
      path = await api.createNote(folderOf(wanted), titleOf(wanted));
      await refresh();
    }
    const kind = /\.md$/i.test(path) ? 'note' : /\.pdf$/i.test(path) ? 'pdf' : 'image';
    if (kind === 'pdf') return api.openPdf(path);
    const id = workspace.current?.open({ path, kind }, beside ? 'right' : 'tab');
    if (!id || kind !== 'note') return;
    withEditor(id, (view) => {
      focusEditor(view);
      if (link.heading) revealHeading(view, link.heading);
    });
  };
  const linksOf = useMemo(
    () =>
      linkHostFor({
        index: () => linkIndex.current,
        open: (link, from, beside) =>
          void attempt(() => (link.style === 'web' ? api.openExternal(link.url) : openLink(link, from, beside))),
        openTag: (tag) => {
          setQuery(`tag:#${tag}`);
          showSearch();
        },
        saveImage: async (name, bytes) => {
          const path = await api.saveImage(name, bytes);
          await refresh();
          return path;
        },
        failed: (problem) => setError(errorMessage(problem)),
      }),
    [],
  );

  /** New features add their menu commands here, and their menu items in main.ts. */
  const commands: Partial<Record<Command, () => void>> = {
    'new-note': () => actions.createNote(folderOf(workspace.current?.activePath ?? '')),
    'new-folder': () => actions.createFolder(folderOf(workspace.current?.activePath ?? '')),
    'quick-open': () => setQuickOpen(true),
    search: showSearch,
    calendar: () => workspace.current?.openCalendar(),
    'close-tab': () => workspace.current?.closeActive(),
    'open-left': () => workspace.current?.openBeside('left'),
    'open-right': () => workspace.current?.openBeside('right'),
    'toggle-sidebar': () => setSidebar((shown) => !shown),
  };
  const latest = useRef(commands);
  latest.current = commands;

  useEffect(() => {
    // Dockview is ready by now, so these are the tabs from last time. Some files may be gone since.
    const restored = [...(workspace.current?.dock.panels ?? [])];
    void attempt(async () => workspace.current?.closeMissing(restored, await refresh()));

    const saveLayout = (next: unknown) =>
      api.saveLayout(folder, next).catch((problem) => console.error('Saving the panes failed:', problem));
    const stopSaving = workspace.current?.onLayoutChange((next) => void saveLayout(next));

    const stopEvents = api.onEvent((event) => {
      if (event.type === 'command') {
        setQuickOpen(false);
        latest.current[event.command]?.();
      }
      if (event.type === 'tree-changed') void refresh();
      if (event.type === 'file-changed') documents.fileChanged(event.path);
      if (event.type === 'file-removed') documents.fileRemoved(event.path);
      if (event.type === 'closing') {
        const layoutSaved = workspace.current && saveLayout(workspace.current.dock.toJSON());
        void Promise.all([documents.saveAll(), layoutSaved]).then(([unsaved]) => api.readyToClose(unsaved));
      }
    });
    return () => {
      stopSaving?.();
      stopEvents();
    };
  }, []);

  return (
    <DocumentsContext value={documents}>
      <div className="app">
        {sidebar && !searching && (
          <Sidebar
            title={folder.split(/[\\/]/).pop()!}
            tree={tree}
            activePath={activePath}
            renaming={renaming}
            setRenaming={(path) => {
              setRenaming(path);
              // Naming a new note is done, so carry on writing in it.
              if (!path) focusCurrent();
            }}
            search={showSearch}
            calendar={() => workspace.current?.openCalendar()}
            actions={actions}
          />
        )}
        {sidebar && searching && (
          <SearchPanel
            api={api}
            query={query}
            setQuery={setQuery}
            asked={searchAsked}
            saveAll={() => documents.saveAll()}
            open={(path, place, line) => goTo({ path, kind: 'note' }, place, line)}
            close={() => {
              setSearching(false);
              focusCurrent();
            }}
          />
        )}
        <main className="workspace">
          <LinksContext value={linksOf}>
            <CalendarContext value={calendarHost}>
              <DockviewReact
                theme={theme}
                components={components}
                defaultRenderer="always"
                disableFloatingGroups
                watermarkComponent={Empty}
                getTabContextMenuItems={({ panel }) => workspace.current?.tabMenu(panel) ?? []}
                onReady={({ api: dock }) => {
                  workspace.current = new Workspace(dock);
                  dock.onDidActivePanelChange(() => setActivePath(workspace.current!.activePath));
                  workspace.current.restore(layout);
                }}
              />
            </CalendarContext>
          </LinksContext>
        </main>
        {quickOpen && (
          <QuickOpen
            tree={tree}
            recent={recentOthers}
            open={(file, place) => {
              setQuickOpen(false);
              goTo(file, place);
            }}
            close={() => {
              setQuickOpen(false);
              focusCurrent();
            }}
          />
        )}
        {error && (
          <div className="toast" role="alert">
            <span>{error}</span>
            <button aria-label="Dismiss" onClick={() => setError(null)}>
              ×
            </button>
          </div>
        )}
      </div>
    </DocumentsContext>
  );
}

const Empty = () => <p className="pane-message">Pick a note on the left, press Ctrl+O to open one by name, or Ctrl+N to write a new one.</p>;
