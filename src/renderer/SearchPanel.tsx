import { type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from 'react';
import { MAX_SEARCH_FILES, type NotesApi, type SearchHit } from '../shared/api';
import { searchedText } from '../shared/tags';
import { errorMessage } from './documents';
import { folderOf, type Place, titleOf } from './workspace';

const TYPING_DELAY = 150;

interface Props {
  api: NotesApi;
  query: string;
  setQuery(query: string): void;
  /** Goes up each time the person asks to search, to bring them back to the input. */
  asked: number;
  /** Saves open notes, so that what was typed last is found too. */
  saveAll(): Promise<unknown>;
  /** Opens a note, at a line if one is given. */
  open(path: string, place: Place, line?: number): void;
  close(): void;
}

/** Searches the text of all notes. Takes the place of the file tree while it is open. */
export function SearchPanel({ api, query, setQuery, asked, saveAll, open, close }: Props) {
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<{ query: string; hits: SearchHit[]; error?: string } | null>(null);
  const [changes, setChanges] = useState(0);
  const text = query.trim();

  useEffect(() => input.current?.select(), [asked]);

  // Keep the results right while notes change.
  useEffect(
    () =>
      api.onEvent(({ type }) => {
        if (type === 'file-changed' || type === 'file-removed' || type === 'tree-changed') setChanges((n) => n + 1);
      }),
    [],
  );

  useEffect(() => {
    if (!text) return setResult(null);
    let outdated = false;
    const timer = setTimeout(async () => {
      let next: typeof result;
      try {
        await saveAll();
        next = { query: text, hits: await api.search(text) };
      } catch (error) {
        next = { query: text, hits: [], error: errorMessage(error) };
      }
      if (!outdated) setResult(next);
    }, TYPING_DELAY);
    return () => {
      outdated = true;
      clearTimeout(timer);
    };
  }, [text, changes]);

  const placeFor = (event: MouseEvent | KeyboardEvent): Place => (event.ctrlKey || event.metaKey ? 'right' : 'tab');

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      return close();
    }
    const results = [...panel.current!.querySelectorAll<HTMLElement>('.hit')];
    if (event.key === 'Enter' && event.target === input.current) {
      event.preventDefault();
      // Results for an earlier word may still be showing.
      if (result?.query !== text || !result.hits.length) return;
      const [{ path, lines }] = result.hits;
      return open(path, placeFor(event), lines[0]?.line);
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = results.indexOf(document.activeElement as HTMLElement) + step;
    if (next < 0) input.current!.focus();
    else results[next]?.focus();
  };

  return (
    <nav className="sidebar search" aria-label="Search" ref={panel} onKeyDown={onKeyDown}>
      <header>
        <input
          ref={input}
          autoFocus
          type="text"
          aria-label="Search all notes"
          placeholder="Search all notes"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button title="Back to files (Escape)" aria-label="Close search" onClick={close}>
          ×
        </button>
      </header>
      <div className="results" aria-live="polite">
        {result?.error && <p className="empty">The search failed. {result.error}</p>}
        {result && !result.error && !result.hits.length && <p className="empty">Nothing found for “{result.query}”.</p>}
        {result?.hits.map(({ path, lines, more }) => (
          <section key={path}>
            <button className="hit note-name" title={path} onClick={(event) => open(path, placeFor(event))}>
              <span className="name">
                <Marked text={titleOf(path)} query={searchedText(result.query)} />
              </span>
              <span className="folder">{folderOf(path)}</span>
            </button>
            {lines.map(({ line, text }) => (
              <button key={line} className="hit line" onClick={(event) => open(path, placeFor(event), line)}>
                <Marked text={text} query={searchedText(result.query)} />
              </button>
            ))}
            {more ? <p className="more">{more === 1 ? '1 more line' : `${more} more lines`}</p> : null}
          </section>
        ))}
        {result?.hits.length === MAX_SEARCH_FILES && (
          <p className="empty">Only the first {MAX_SEARCH_FILES} notes are shown. Type more to narrow it down.</p>
        )}
      </div>
    </nav>
  );
}

/** Text with the first match marked. */
function Marked({ text, query }: { text: string; query: string }) {
  const at = text.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return text;
  const end = at + query.length;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, end)}</mark>
      {text.slice(end)}
    </>
  );
}
