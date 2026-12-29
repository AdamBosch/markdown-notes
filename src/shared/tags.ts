import { findFrontmatter, readFrontmatter } from './frontmatter';

/*
 * Tags as Obsidian has them: #word in the text after a space or at the start of a line, or listed
 * under `tags` in the settings at the top. #work/meeting is also a #work tag. Capitals do not matter.
 */

const CHAR = String.raw`[\p{L}\p{M}\p{N}\p{Extended_Pictographic}\u200d\ufe0f_/-]`;
/** The end of `text`, while a tag is being typed. */
export const TYPING_TAG = new RegExp(`(?<=^|\\s)#${CHAR}*$`, 'u');
export const TAG_NAME = new RegExp(`^${CHAR}*$`, 'u');
const TAG_AT_START = new RegExp(`^#(${CHAR}+)`, 'u');
const TAGS = new RegExp(`(?<=^|[\\s|])#(${CHAR}+)`, 'gu');

/** #2026 is a number, not a tag. */
const isTag = (name: string) => !/^[\d/]*$/.test(name);

/** The tag that `text` starts with, without its #. */
export function tagAtStart(text: string): string | null {
  const name = TAG_AT_START.exec(text)?.[1];
  return name && isTag(name) ? name : null;
}

/** Reads what a person typed, or a `tags` setting: "#work, home" or ["work", "home"]. */
export function toTags(value: unknown): string[] {
  const parts = (Array.isArray(value) ? value : [value]).flatMap((part) =>
    typeof part === 'string' || typeof part === 'number' ? String(part).split(/[\s,]+/) : [],
  );
  const seen = new Map<string, string>();
  for (const part of parts) {
    const name = part.replace(/^#+/, '');
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  return [...seen.values()];
}

/** What is wrong with a tag, or null. */
export const tagProblem = (name: string) =>
  !TAG_NAME.test(name) ? `#${name} has a character that tags cannot have.` : !isTag(name) ? `#${name} needs at least one letter.` : null;

/** True if `tag` is `wanted` or inside it, as #work/meeting is inside #work. */
export function tagMatches(tag: string, wanted: string): boolean {
  const [a, b] = [tag.toLowerCase(), wanted.toLowerCase().replace(/\/+$/, '')];
  return a === b || a.startsWith(b + '/');
}

export interface FoundTag {
  name: string;
  /** Counted from 1. */
  line: number;
}

const blank = (text: string) => ' '.repeat(text.length);

/** Every tag in a note, in order. */
export function tagsIn(text: string): FoundTag[] {
  const found: FoundTag[] = [];
  const lines = text.split('\n');
  let start = 0;

  const block = findFrontmatter(text);
  if (block) {
    start = text.slice(0, block.to).split('\n').length;
    // Reading the settings is slow, so skip it for the many notes without tags in them.
    if (/^tags?[ \t]*:/m.test(block.source)) {
      try {
        const settings = readFrontmatter(text);
        const at = lines.findIndex((line, i) => i > 0 && /^tags?[ \t]*:/.test(line));
        for (const name of toTags([settings.tags, settings.tag].flat())) {
          const own = lines.slice(at, start).findIndex((line) => line.replace(/^tags?[ \t]*:/, '').includes(name));
          found.push({ name, line: at + Math.max(0, own) + 1 });
        }
      } catch {
        // Settings that cannot be read have no tags.
      }
    }
  }

  let fence = '';
  for (let i = start; i < lines.length; i++) {
    const mark = /^[\s>]*(`{3,}|~{3,})(.*)$/.exec(lines[i]);
    if (fence) {
      if (mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = '';
      continue;
    }
    if (mark && !(mark[1][0] === '`' && mark[2].includes('`'))) {
      fence = mark[1];
      continue;
    }
    if (!lines[i].includes('#')) continue;
    const prose = lines[i].replace(/(`+)(?!`).*?(?<!`)\1(?!`)|\[\[[^\]]*\]\]|\$\S[^$]*\$/g, blank);
    for (const [, name] of prose.matchAll(TAGS)) if (isTag(name)) found.push({ name, line: i + 1 });
  }
  return found;
}

/** What to mark in the results of a search: the tag without `tag:`, or the text itself. */
export const searchedText = (query: string) => searchedTag(query) ?? query.trim();

/** The tag that a search such as `tag:#work` asks for. Null for any other search. */
export const searchedTag = (query: string) => /^\s*tag:\s*#?(\S+)\s*$/i.exec(query)?.[1] ?? null;
