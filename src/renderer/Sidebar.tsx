import { type DragEvent, type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from 'react';
import type { TreeNode } from '../shared/api';
import { folderOf, isWithin, joinPath, type Place } from './workspace';

export interface TreeActions {
  open(node: TreeNode, place?: Place): void;
  createNote(folder: string): void;
  createFolder(folder: string): void;
  move(from: string, to: string): void;
  trash(node: TreeNode): void;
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
const DRAG_TYPE = 'application/x-note-path';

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

  const activate = (node: TreeNode, event: MouseEvent | KeyboardEvent) => {
    if (node.kind === 'folder') setFolder(node.path, !openFolders.has(node.path));
    else actions.open(node, event.ctrlKey || event.metaKey ? 'right' : 'tab');
  };

  const openMenu = (event: MouseEvent, node: TreeNode | null) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ node, x: event.clientX, y: event.clientY });
  };

  const dropOn = (folder: string) => ({
    onDragOver(event: DragEvent) {
      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
      event.preventDefault();
      event.stopPropagation();
      setDropTarget(folder);
    },
    onDrop(event: DragEvent) {
      const from = event.dataTransfer.getData(DRAG_TYPE);
      if (!from) return;
      event.preventDefault();
      event.stopPropagation();
      setDropTarget(null);
      if (folderOf(from) === folder || isWithin(folder, from)) return;
      actions.move(from, joinPath(folder, from.slice(from.lastIndexOf('/') + 1)));
    },
  });

  const rows = (nodes: TreeNode[], depth: number) =>
    nodes.map((node) => {
      const isOpen = node.kind === 'folder' && openFolders.has(node.path);
      const className = ['row', node.kind, node.path === activePath && 'current', dropTarget === node.path && 'drop'];
      return (
        <li key={node.path} role="treeitem" aria-expanded={node.kind === 'folder' ? isOpen : undefined}>
          {renaming === node.path ? (
            <NameInput
              node={node}
              depth={depth}
              done={(name) => {
                setRenaming(null);
                if (name) actions.move(node.path, joinPath(folderOf(node.path), name));
              }}
            />
          ) : (
            <button
              className={className.filter(Boolean).join(' ')}
              style={{ paddingLeft: 10 + depth * 16 }}
              title={node.name}
              draggable
              onDragStart={(event) => event.dataTransfer.setData(DRAG_TYPE, node.path)}
              onDragEnd={() => setDropTarget(null)}
              {...dropOn(node.kind === 'folder' ? node.path : folderOf(node.path))}
              onClick={(event) => activate(node, event)}
              onContextMenu={(event) => openMenu(event, node)}
              onKeyDown={(event) => {
                if (event.key === 'F2') setRenaming(node.path);
                if (event.key === 'Delete') actions.trash(node);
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
      <ul role="tree" className={dropTarget === '' ? 'tree drop' : 'tree'} {...dropOn('')}>
        {rows(tree, 0)}
        {tree.length === 0 && <li className="empty">No notes yet. Press Ctrl+N to write one.</li>}
      </ul>
      {menu && (
        <ContextMenu {...menu} close={() => setMenu(null)} actions={actions} rename={(path) => setRenaming(path)} />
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
  x: number;
  y: number;
  close(): void;
  actions: TreeActions;
  rename(path: string): void;
}

function ContextMenu({ node, x, y, close, actions, rename }: MenuProps) {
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
  if (node && node.kind !== 'folder') {
    items.push(['Open', () => actions.open(node)]);
    if (node.kind !== 'pdf') {
      items.push(['Open to the right', () => actions.open(node, 'right')]);
      items.push(['Open to the left', () => actions.open(node, 'left')]);
    }
  }
  items.push(['New note', () => actions.createNote(folder)], ['New folder', () => actions.createFolder(folder)]);
  if (node) items.push(['Rename', () => rename(node.path)], ['Move to trash', () => actions.trash(node)]);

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
