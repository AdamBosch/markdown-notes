import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { MenuEntry, NotesApi } from '../shared/api';

/**
 * File, Edit and View. The system's own menu bar takes its colours from the desktop, so it stays white in
 * dark mode. This one draws the same menu, which main.ts still defines and which still handles the shortcuts.
 */
export function MenuBar({ api }: { api: NotesApi }) {
  const [menus, setMenus] = useState<MenuEntry[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [byKeyboard, setByKeyboard] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** What had focus before the menu opened. Copy and paste act on it, so it gets focus back first. */
  const before = useRef<HTMLElement | null>(null);

  const show = (index: number, keyboard: boolean) => {
    if (!bar.current?.contains(document.activeElement)) before.current = document.activeElement as HTMLElement | null;
    // Opens at once, so the next key goes to the menu and not to the note. The check marks follow.
    void api.menu().then(setMenus);
    setByKeyboard(keyboard);
    setOpen(index);
  };
  const close = () => {
    setOpen(null);
    if (before.current?.isConnected) before.current.focus({ preventScroll: true });
    before.current = null;
  };
  const run = (entry: MenuEntry) => {
    close();
    void api.runMenuItem(entry.id).then(api.menu).then(setMenus);
  };

  useEffect(() => void api.menu().then(setMenus), []);
  useEffect(() => {
    const keys = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      const index = event.altKey ? menus.findIndex((menu) => menu.mnemonic === event.key.toLowerCase()) : event.key === 'F10' ? 0 : -1;
      if (!menus[index]) return;
      event.preventDefault();
      event.stopPropagation();
      show(index, true);
    };
    addEventListener('keydown', keys, true);
    return () => removeEventListener('keydown', keys, true);
  }, [menus]);
  useEffect(() => {
    if (open === null) return;
    const first = byKeyboard ? list.current?.querySelector('button') : null;
    (first ?? list.current)?.focus();
    const outside = (event: Event) => !bar.current?.contains(event.target as Node) && close();
    addEventListener('mousedown', outside);
    addEventListener('blur', close);
    // A keyboard shortcut can run while a menu is open.
    const stop = api.onEvent((event) => event.type === 'command' && close());
    return () => {
      removeEventListener('mousedown', outside);
      removeEventListener('blur', close);
      stop();
    };
  }, [open, byKeyboard]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (open === null) return;
    const across = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const down = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (event.key === 'Escape') close();
    else if (across) show((open + across + menus.length) % menus.length, true);
    else if (down) {
      const buttons = [...list.current!.querySelectorAll('button')];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[at < 0 ? (down > 0 ? 0 : buttons.length - 1) : (at + down + buttons.length) % buttons.length]?.focus();
    } else if (event.key !== 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
  };

  const rows = (entries: MenuEntry[]) =>
    entries.map((entry) => {
      if (entry.type === 'separator') return <hr key={entry.id} />;
      if (entry.submenu) {
        return (
          <div key={entry.id} role="group" aria-label={entry.label}>
            <div className="group-label">{entry.label}</div>
            {rows(entry.submenu)}
          </div>
        );
      }
      const role = entry.type === 'checkbox' ? 'menuitemcheckbox' : entry.type === 'radio' ? 'menuitemradio' : 'menuitem';
      return (
        <button
          key={entry.id}
          role={role}
          aria-checked={role === 'menuitem' ? undefined : entry.checked}
          onMouseEnter={(event) => event.currentTarget.focus()}
          onClick={() => run(entry)}
        >
          <span className="check" aria-hidden="true">
            {entry.checked && '✓'}
          </span>
          <span className="label">{entry.label}</span>
          <kbd aria-hidden="true">{entry.shortcut}</kbd>
        </button>
      );
    });

  // On a Mac the menu is at the top of the screen, and there is nothing to draw.
  if (!menus.length) return null;
  return (
    <div className="menu-bar" role="menubar" aria-label="Main menu" ref={bar} onKeyDown={onKeyDown}>
      {menus.map((menu, index) => (
        <div key={menu.id} className="top">
          <button
            role="menuitem"
            tabIndex={-1}
            aria-haspopup="menu"
            aria-expanded={open === index}
            // Keeps focus, and so the selection, in the note.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => (open === index ? close() : show(index, false))}
            onMouseEnter={() => open !== null && open !== index && show(index, false)}
          >
            {menu.label}
          </button>
          {open === index && (
            <div className="menu" role="menu" aria-label={menu.label} tabIndex={-1} ref={list}>
              {rows(menu.submenu ?? [])}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
