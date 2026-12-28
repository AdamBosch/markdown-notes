import { expect, it } from 'vitest';
import { filesIn, findFiles } from '../src/renderer/match';
import type { TreeNode } from '../src/shared/api';

const note = (path: string): TreeNode => ({ name: path.split('/').pop()!, path, kind: 'note' });
const files = ['Heatwaves.md', 'Physics/Wave equation.md', 'Physics/Waves.md', 'Schrödinger.md', 'Todo.md'].map(note);
const find = (query: string, recent: string[] = []) => findFiles(files, query, recent).map((file) => file.path);

it('lists files inside folders', () => {
  const tree: TreeNode[] = [{ name: 'A', path: 'A', kind: 'folder', children: [note('A/b.md')] }, note('c.md')];
  expect(filesIn(tree).map((file) => file.path)).toEqual(['A/b.md', 'c.md']);
});

it('puts names that start with the words before names that only contain them', () => {
  expect(find('wave')).toEqual(['Physics/Waves.md', 'Physics/Wave equation.md', 'Heatwaves.md']);
  expect(find('waves')[0]).toBe('Physics/Waves.md');
});

it('matches words in any order, folders, skipped letters and missing accents', () => {
  expect(find('equation wave')).toEqual(['Physics/Wave equation.md']);
  expect(find('physics waves')).toEqual(['Physics/Waves.md']);
  expect(find('wveq')).toEqual(['Physics/Wave equation.md']);
  expect(find('schrodinger')).toEqual(['Schrödinger.md']);
  expect(find('nothing')).toEqual([]);
});

it('shows recent files first when nothing is typed, and never ones that are gone', () => {
  expect(find('', ['Todo.md', 'Gone.md', 'Physics/Waves.md']).slice(0, 3)).toEqual([
    'Todo.md',
    'Physics/Waves.md',
    'Heatwaves.md',
  ]);
});
