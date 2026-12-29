import { useEffect } from 'react';
import { setKnownTags, setKnownWords } from '../editor/autocomplete';
import type { NotesApi } from '../shared/api';

const REFRESH_DELAY = 1500;

/** Gives the editor a list from the notes, keeps it in step with them, and empties it when off. */
function useList(api: NotesApi, enabled: boolean, read: () => Promise<string[]>, set: (list: string[]) => void): void {
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      read().then(
        (list) => void (!stopped && set(list)),
        (error) => console.error('Reading suggestions from your notes failed:', error),
      );
    void load();
    const unsubscribe = api.onEvent((event) => {
      if (event.type !== 'file-changed' && event.type !== 'file-removed') return;
      clearTimeout(timer);
      timer = setTimeout(load, REFRESH_DELAY);
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
      unsubscribe();
      set([]);
    };
  }, [enabled]);
}

/** Tags are always suggested. Words can be turned off. */
export function useSuggestions(api: NotesApi, words: boolean): void {
  useList(api, words, api.words, setKnownWords);
  useList(api, true, api.tags, setKnownTags);
}
