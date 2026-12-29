import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

interface Data {
  folder: string | null;
  layouts: Record<string, unknown>;
  wordSuggestions: boolean;
  vimKeys: boolean;
  vimClipboard: boolean;
  /** `system` follows the computer's own setting. */
  theme: Theme;
}

/** App settings. They live outside the notes folder, so it holds only notes. */
export class Settings {
  readonly data: Data = { folder: null, layouts: {}, wordSuggestions: true, vimKeys: false, vimClipboard: true, theme: 'system' };

  constructor(private file: string) {
    try {
      Object.assign(this.data, JSON.parse(readFileSync(file, 'utf8')));
    } catch {
      // First run, or an unreadable file: start from the defaults.
    }
    if (!THEMES.includes(this.data.theme)) this.data.theme = 'system';
  }

  save(): void {
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2));
    renameSync(`${this.file}.tmp`, this.file);
  }
}
