import type { TreeNode } from '../shared/api';
import { folderOf, titleOf } from './workspace';

/** Lower case and without accents, so "schrodinger" finds "Schrödinger". */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function filesIn(tree: TreeNode[]): TreeNode[] {
  return tree.flatMap((node) => (node.kind === 'folder' ? filesIn(node.children ?? []) : [node]));
}

/** How well one typed word fits a file. Lower is better, and null is no match. */
function rank(word: string, title: string, folder: string): number | null {
  if (title === word) return 0;
  if (title.startsWith(word)) return 1;
  const at = title.indexOf(word);
  if (at > 0) return /[\p{L}\p{N}]/u.test(title[at - 1]) ? 3 : 2;
  if (folder.includes(word)) return 4;
  // Letters in the right order with others between them, so "wveq" finds "Wave equation".
  let next = 0;
  for (const letter of title) if (letter === word[next]) next++;
  return next === word.length ? 5 : null;
}

/** The files that fit every typed word, best first. With nothing typed, the ones used last come first. */
export function findFiles(files: TreeNode[], query: string, recent: string[]): TreeNode[] {
  const phrase = fold(query.trim());
  const words = phrase.split(/\s+/).filter(Boolean);
  const scored: { file: TreeNode; score: number; age: number; length: number }[] = [];
  for (const file of files) {
    const title = fold(titleOf(file.path));
    const folder = fold(folderOf(file.path));
    let score = title === phrase ? -1 : 0;
    for (const word of words) {
      const points = rank(word, title, folder);
      if (points === null) score = NaN;
      else score += points;
    }
    if (Number.isNaN(score)) continue;
    const age = recent.indexOf(file.path);
    scored.push({ file, score, age: age < 0 ? Infinity : age, length: words.length ? title.length : 0 });
  }
  return scored
    .sort((a, b) => a.score - b.score || (a.age === b.age ? a.length - b.length : a.age - b.age))
    .map(({ file }) => file);
}
