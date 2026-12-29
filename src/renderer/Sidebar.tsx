import { type DragEvent, type MouseEvent, useEffect, useRef, useState } from 'react';
import type { TreeNode } from '../shared/api';
import type { FileMove } from './documents';
import { DragLabel, noDragImage } from './DragLabel';
import { folderOf, isWithin, joinPath, type Place } from './workspace';

export interface TreeActions {
  open(node: TreeNode, place?: Place): void;
  createNote(folder: string): void;
  createFolder(folder: string): void;
  move(moves: FileMove[]): void;
  /** None of them may be inside another. */
  trash(nodes: TreeNode[]): void;
}

interface Props {
  title: string;
  tree: TreeNode[];
  activePath: string | null;
  /** The path whose name is being edited. */
  renaming: string | null;
  setRenaming(path: string | null): void;
  search(): void;
  calendar(): void;
  actions: TreeActions;
}

const OPEN_FOLDERS = 'open-folders';
const DRAG_TYPE = 'application/x-note-paths';

/** Leaves out what is inside a folder that is also in the list, as it goes along with the folder. */
const outermost = (nodes: TreeNode[]) =>
  nodes.filter((node) => !nodes.some((other) => other !== node && isWithin(node.path, other.path)));

const movesTo = (folder: string, nodes: TreeNode[]): FileMove[] =>
  nodes
    .filter(({ path }) => folderOf(path) !== folder && !isWithin(folder, path))
    .map(({ path, name }) => ({ from: path, to: joinPath(folder, name) }));

function loadOpenFolders(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(OPEN_FOLDERS) ?? '[]'));
  } catch {
    return new Set();
  }
}

export function Sidebar({ title, tree, activePath, renaming, setRenaming, search, calendar, actions }: Props) {
  const [openFolders, setOpenFolders] = useState(loadOpenFolders);
  const [menu, setMenu] = useState<{ node: TreeNode | null; x: number; y: number } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  /** The row clicked last, where a Shift+click starts from. */
  const [anchor, setAnchor] = useState<string | null>(null);
  const [dragged, setDragged] = useState<TreeNode[]>([]);

  const withOpenFolders = (nodes: TreeNode[]): TreeNode[] =>
    nodes.flatMap((node) => [node, ...(openFolders.has(node.path) ? withOpenFolders(node.children ?? []) : [])]);
  const visible = withOpenFolders(tree);
  // Only what can be seen counts, so nothing in a closed folder is moved by surprise.
  const selected = visible.filter((node) => selection.has(node.path));
  const clearSelection = () => setSelection(new Set());

  const setFolder = (path: string, open: boolean) =>
    setOpenFolders((current) => {
      const next = new Set(current);
      if (open) next.add(path);
      else next.delete(path);
      localStorage.setItem(OPEN_FOLDERS, JSON.stringify([...next]));
      return next;
    });

  // Show a new item by opening the folders around it.
  useEffect(() => {
    for (let folder = folderOf(renaming ?? ''); folder; folder = folderOf(folder)) setFolder(folder, true);
  }, [renaming]);

  const click = (node: TreeNode, event: MouseEvent) => {
    // Enter and Space arrive as clicks too, with no click count. They open.
    const byMouse = event.detail > 0;
    const add = event.ctrlKey || event.metaKey;
    if (byMouse && event.shiftKey) {
      const place = (path: string | null) => visible.findIndex((other) => other.path === path);
      const end = place(node.path);
      const start = [place(anchor), place(activePath), end].find((index) => index >= 0)!;
      const range = visible.slice(Math.min(start, end), Math.max(start, end) + 1).map((other) => other.path);
      setSelection(new Set([...(add ? selected.map((other) => other.path) : []), ...range]));
      setAnchor(visible[start].path);
      return;
    }
    setAnchor(node.path);
    if (byMouse && add) {
      const next = new Set(selected.map((other) => other.path));
      // The note that was just clicked open looks selected, so the selection starts with it.
      if (!next.size && anchor && anchor === activePath && anchor !== node.path) next.add(anchor);
      if (!next.delete(node.path)) next.add(node.path);
      setSelection(next);
      return;
    }
    clearSelection();
    if (node.kind === 'folder') setFolder(node.path, !openFolders.has(node.path));
    else actions.open(node, add ? 'right' : 'tab');
  };

  const openMenu = (event: MouseEvent, node: TreeNode | null) => {
    event.preventDefault();
    event.stopPropagation();
    if (!node || !selected.includes(node)) clearSelection();
    setMenu({ node, x: event.clientX, y: event.clientY });
  };

  const startDrag = (event: DragEvent, node: TreeNode) => {
    const nodes = selected.includes(node) ? outermost(selected) : [node];
    if (!selected.includes(node)) clearSelection();
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(nodes.map(({ path }) => path)));
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setDragImage(noDragImage, 0, 0);
    setDragged(nodes);
  };
  const endDrag = () => {
    setDragged([]);
    setDropTarget(null);
  };

  const dropOn = (folder: string) => ({
    onDragOver(event: DragEvent) {
      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
      event.stopPropagation();
      const possible = movesTo(folder, dragged).length > 0;
      if (possible) event.preventDefault();
      setDropTarget(possible ? folder : null);
    },
    onDrop(event: DragEvent) {
      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
      event.preventDefault();
      event.stopPropagation();
      const moves = movesTo(folder, dragged);
      endDrag();
      clearSelection();
      if (moves.length) actions.move(moves);
    },
  });

  const rows = (nodes: TreeNode[], depth: number) =>
    nodes.map((node) => {
      const isOpen = node.kind === 'folder' && openFolders.has(node.path);
      const isSelected = selected.includes(node);
      const className = [
        'row',
        node.kind,
        node.path === activePath && 'current',
        isSelected && 'selected',
        dragged.includes(node) && 'dragged',
        dropTarget === node.path && 'drop',
      ];
      return (
        <li key={node.path} role="treeitem" aria-selected={isSelected} aria-expanded={node.kind === 'folder' ? isOpen : undefined}>
          {renaming === node.path ? (
            <NameInput
              node={node}
              depth={depth}
              done={(name) => {
                setRenaming(null);
                if (name) actions.move([{ from: node.path, to: joinPath(folderOf(node.path), name) }]);
              }}
            />
          ) : (
            <button
              className={className.filter(Boolean).join(' ')}
              style={{ paddingLeft: 10 + depth * 16 }}
              title={node.name}
              draggable
              onDragStart={(event) => startDrag(event, node)}
              onDragEnd={endDrag}
              {...dropOn(node.kind === 'folder' ? node.path : folderOf(node.path))}
              onClick={(event) => click(node, event)}
              onContextMenu={(event) => openMenu(event, node)}
              onKeyDown={(event) => {
                if (event.key === 'F2') setRenaming(node.path);
                if (event.key === 'Delete') actions.trash(selected.length ? outermost(selected) : [node]);
                if (event.key === 'Escape') clearSelection();
              }}
            >
              <span className="chevron">{node.kind === 'folder' ? (isOpen ? '▾' : '▸') : ''}</span>
              <span className="name">{node.name.replace(/\.md$/i, '')}</span>
            </button>
          )}
          {isOpen && <ul role="group">{rows(node.children ?? [], depth + 1)}</ul>}
        </li>
      );
    });

  return (
    <nav className="sidebar" aria-label="Notes" onContextMenu={(event) => openMenu(event, null)}>
      <header>
        <span className="name" title={title}>
          {title}
        </span>
        <button title="Search all notes (Ctrl+Shift+F)" aria-label="Search all notes" onClick={search}>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <circle cx="6.8" cy="6.8" r="4.6" />
            <path d="M10.3 10.3 14.5 14.5" />
          </svg>
        </button>
        <button title="Calendar (Ctrl+Shift+A)" aria-label="Calendar" onClick={calendar}>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M2 3.5h12v10H2zM2 7h12M5 1.5v3M11 1.5v3" />
          </svg>
        </button>
        <button title="New note (Ctrl+N)" aria-label="New note" onClick={() => actions.createNote('')}>
          ＋
        </button>
      </header>
      <ul
        role="tree"
        aria-multiselectable
        className={['tree', dropTarget === '' && 'drop', selected.length > 0 && 'selecting'].filter(Boolean).join(' ')}
        onClick={(event) => event.target === event.currentTarget && clearSelection()}
        {...dropOn('')}
      >
        {rows(tree, 0)}
        {tree.length === 0 && <li className="empty">No notes yet. Press Ctrl+N to write one.</li>}
      </ul>
      {dragged.length > 0 && (
        <DragLabel
          names={dragged.map((node) => node.name.replace(/\.md$/i, ''))}
          target={dropTarget === null ? null : dropTarget.slice(dropTarget.lastIndexOf('/') + 1) || title}
          leftTree={() => setDropTarget(null)}
        />
      )}
      {menu && (
        <ContextMenu
          {...menu}
          selected={outermost(selected)}
          close={() => setMenu(null)}
          actions={actions}
          rename={(path) => setRenaming(path)}
        />
      )}
    </nav>
  );
}

function NameInput({ node, depth, done }: { node: TreeNode; depth: number; done(name: string | null): void }) {
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const ext = node.kind === 'folder' ? '' : node.name.slice(node.name.lastIndexOf('.'));
  const stem = node.name.slice(0, node.name.length - ext.length);

  useEffect(() => input.current?.select(), []);
  const finish = (save: boolean) => {
    // Enter also causes a blur. Only the first of them counts.
    if (finished.current) return;
    finished.current = true;
    const name = input.current!.value.trim();
    done(save && name && name !== stem ? name + ext : null);
  };

  return (
    <input
      ref={input}
      autoFocus
      className="rename"
      aria-label="Name"
      style={{ marginLeft: 22 + depth * 16 }}
      defaultValue={stem}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          // Without this the same key press adds a line to the note, which gets focus next.
          event.preventDefault();
          finish(true);
        }
        if (event.key === 'Escape') finish(false);
      }}
    />
  );
}

interface MenuProps {
  node: TreeNode | null;
  selected: TreeNode[];
  x: number;
  y: number;
  close(): void;
  actions: TreeActions;
  rename(path: string): void;
}

function ContextMenu({ node, selected, x, y, close, actions, rename }: MenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = menu.current!.getBoundingClientRect();
    menu.current!.style.left = `${Math.max(0, Math.min(x, innerWidth - box.width - 4))}px`;
    menu.current!.style.top = `${Math.max(0, Math.min(y, innerHeight - box.height - 4))}px`;
    menu.current!.querySelector('button')?.focus();
    const outside = (event: Event) => !menu.current?.contains(event.target as Node) && close();
    addEventListener('mousedown', outside);
    addEventListener('blur', close);
    return () => {
      removeEventListener('mousedown', outside);
      removeEventListener('blur', close);
    };
  }, [x, y]);

  const folder = !node ? '' : node.kind === 'folder' ? node.path : folderOf(node.path);
  const items: [label: string, action: () => void][] = [];
  const several = selected.length > 1;
  if (!several && node && node.kind !== 'folder') {
    items.push(['Open', () => actions.open(node)]);
    if (node.kind !== 'pdf') {
      items.push(['Open to the right', () => actions.open(node, 'right')]);
      items.push(['Open to the left', () => actions.open(node, 'left')]);
    }
  }
  if (several) items.push([`Move ${selected.length} items to trash`, () => actions.trash(selected)]);
  else {
    items.push(['New note', () => actions.createNote(folder)], ['New folder', () => actions.createFolder(folder)]);
    if (node) items.push(['Rename', () => rename(node.path)], ['Move to trash', () => actions.trash([node])]);
  }

  return (
    <div
      className="menu"
      role="menu"
      ref={menu}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close();
        const step = event.key === 'ArrowDown' ? 'nextElementSibling' : event.key === 'ArrowUp' ? 'previousElementSibling' : null;
        if (step) (document.activeElement?.[step] as HTMLElement | null)?.focus();
      }}
    >
      {items.map(([label, action]) => (
        <button key={label} role="menuitem" onClick={() => (close(), action())}>
          {label}
        </button>
      ))}
    </div>
  );
}
