import { useEffect } from 'react';
import { setKnownWords } from '../editor/autocomplete';
import type { NotesApi } from '../shared/api';

const REFRESH_DELAY = 1500;

/** Keeps the editor's word suggestions in step with the notes, or empty when they are off. */
export function useWordSuggestions(api: NotesApi, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api.words().then(
        (words) => void (!stopped && setKnownWords(words)),
        (error) => console.error('Reading the words in your notes failed:', error),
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
      setKnownWords([]);
    };
  }, [enabled]);
}
