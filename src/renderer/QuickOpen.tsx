import { useEffect, useMemo, useRef, useState } from 'react';
import type { TreeNode } from '../shared/api';
import { filesIn, findFiles } from './match';
import { folderOf, type Place, titleOf } from './workspace';

const MAX_SHOWN = 50;

interface Props {
  tree: TreeNode[];
  /** Paths used last, newest first. */
  recent: string[];
  open(file: TreeNode, place: Place): void;
  close(): void;
}

/** Finds a note by name and opens it. */
export function QuickOpen({ tree, recent, open, close }: Props) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const files = useMemo(() => filesIn(tree), [tree]);
  const found = useMemo(() => findFiles(files, query, recent).slice(0, MAX_SHOWN), [files, query, recent]);
  // Files can disappear while the list is showing.
  const current = Math.min(selected, found.length - 1);

  useEffect(() => {
    // Recent Chromium returns a promise here, which React would take for a cleanup function.
    void list.current?.children[current]?.scrollIntoView({ block: 'nearest' });
  }, [current, found]);

  return (
    <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <div className="quick-open" role="dialog" aria-modal="true" aria-label="Open a note">
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="quick-open-list"
          aria-activedescendant={found.length ? `quick-open-${current}` : undefined}
          aria-label="Note name"
          placeholder="Open a note by name"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
            if (step && found.length) setSelected((current + step + found.length) % found.length);
            else if (event.key === 'Enter' && found[current]) open(found[current], event.ctrlKey || event.metaKey ? 'right' : 'tab');
            else if (event.key === 'Escape') close();
            // Focus stays here while the dialog is open.
            else if (event.key !== 'Tab') return;
            event.preventDefault();
          }}
        />
        <ul role="listbox" id="quick-open-list" aria-label="Notes" ref={list}>
          {found.map((file, index) => (
            <li
              key={file.path}
              id={`quick-open-${index}`}
              role="option"
              aria-selected={index === current}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => open(file, event.ctrlKey || event.metaKey ? 'right' : 'tab')}
            >
              <span className="name">{titleOf(file.path)}</span>
              <span className="folder">{folderOf(file.path)}</span>
            </li>
          ))}
        </ul>
        {!found.length && <p className="empty">{files.length ? 'No note has that name.' : 'There are no notes yet.'}</p>}
        <footer>Enter to open, Ctrl+Enter to open to the right</footer>
      </div>
    </div>
  );
}
