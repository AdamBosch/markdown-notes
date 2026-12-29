import { parseDocument, isMap, isScalar, stringify } from 'yaml';

/*
 * The block of settings between --- lines at the top of a note, called properties in Obsidian.
 * Edits replace only the lines of the settings that change, so everything else in the block
 * stays exactly as it was written, including comments and settings this app does not know.
 */

const BLOCK = /^---[ \t]*\n((?:(?!---[ \t]*(?:\n|$)).*\n)*)---[ \t]*(?=\n|$)/;

interface Block {
  source: string;
  /** Where `source` starts in the note. */
  from: number;
  /** Just past the closing ---. */
  to: number;
}

export function findFrontmatter(text: string): Block | null {
  const match = BLOCK.exec(text);
  return match && { source: match[1], from: text.indexOf('\n') + 1, to: match[0].length };
}

function parse(source: string) {
  const document = parseDocument(source);
  if (document.errors.length) throw new Error(document.errors[0].message.split('\n')[0].replace(/:$/, ''));
  const { contents } = document;
  if (contents === null) return { document, items: [] };
  if (!isMap(contents) || contents.flow) throw new Error('The settings at the top are not a list of names and values.');
  return { document, items: contents.items };
}

/** The settings as plain values. Empty when the note has none. Throws if they cannot be read. */
export function readFrontmatter(text: string): Record<string, unknown> {
  const block = findFrontmatter(text);
  if (!block) return {};
  const { document, items } = parse(block.source);
  return items.length ? (document.toJS() as Record<string, unknown>) : {};
}

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** The edits that set each of `values` in a note. `undefined` removes a setting. */
export function frontmatterChanges(text: string, values: Record<string, unknown>): TextChange[] {
  const line = (key: string, value: unknown) => stringify({ [key]: value }, { lineWidth: 0 });
  const added = (names: string[]) => names.filter((key) => values[key] !== undefined).map((key) => line(key, values[key])).join('');

  const block = findFrontmatter(text);
  if (!block) {
    const insert = added(Object.keys(values));
    return insert ? [{ from: 0, to: 0, insert: `---\n${insert}---\n` }] : [];
  }

  const { source, from: offset } = block;
  const { items } = parse(source);
  const changes: TextChange[] = [];
  const missing: string[] = [];
  for (const key of Object.keys(values)) {
    const pair = items.find((item) => isScalar(item.key) && String(item.key.value) === key);
    if (!pair) {
      missing.push(key);
      continue;
    }
    const [from, keyEnd] = (pair.key as { range: [number, number, number] }).range;
    const colon = source.indexOf(':', keyEnd) + 1;
    let to = Math.max(colon, (pair.value as { range?: [number, number, number] } | null)?.range?.[1] ?? colon);
    while (to > colon && /\s/.test(source[to - 1])) to--;
    if (values[key] === undefined) {
      // Take the whole line, with any comment after the value.
      const end = source.indexOf('\n', to);
      changes.push({ from: offset + from, to: offset + (end < 0 ? source.length : end + 1), insert: '' });
    } else {
      changes.push({ from: offset + from, to: offset + to, insert: line(key, values[key]).trimEnd() });
    }
  }
  const insert = added(missing);
  const end = offset + source.length;
  if (insert) changes.push({ from: end, to: end, insert });
  return changes.sort((a, b) => a.from - b.from || a.to - b.to);
}
