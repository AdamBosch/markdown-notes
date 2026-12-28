import { describe, expect, it } from 'vitest';
import { parseLink } from '../src/editor/links';
import { linkChanges, LinkIndex, newNotePath } from '../src/renderer/links';

const files = [
  'Todo.md', 'Waves.md', 'v1.2.md', 'Physics/Waves.md', 'Physics/Optics.md', 'Physics/Light/Lens (thin).md',
  'attachments/a b.png', 'Maths/Sets.md', 'Maths/Deep/Rings.md',
];
const index = new LinkIndex(files);
const lead = (source: string, from = 'Todo.md') => {
  const link = parseLink(source);
  return link.style === 'web' ? link.url : index.resolve(link, from);
};

describe('finding what a link leads to', () => {
  it.each([
    ['[[Optics]]', 'Physics/Optics.md'],
    ['[[optics#Lenses|see]]', 'Physics/Optics.md'],
    ['[[Physics/Waves]]', 'Physics/Waves.md'],
    ['[[Light/Lens (thin)]]', 'Physics/Light/Lens (thin).md'],
    ['[[Waves]]', 'Waves.md'],
    ['[[v1.2]]', 'v1.2.md'],
    ['![[a b.png|200]]', 'attachments/a b.png'],
    ['attachments/a%20b.png', 'attachments/a b.png'],
    ['<attachments/a b.png>', 'attachments/a b.png'],
    ['Physics/Light/Lens%20\\(thin\\).md#top', 'Physics/Light/Lens (thin).md'],
    ['[[#Here]]', 'Todo.md'],
    ['[[Nothing]]', null],
    ['[[hysics/Waves]]', null],
    ['../secret.md', null],
    ['https://example.com/a.md', 'https://example.com/a.md'],
    ['mailto:a@b.c', 'mailto:a@b.c'],
  ])('%s', (source, expected) => expect(lead(source)).toBe(expected));

  it('starts a path from the note it is in', () => {
    expect(lead('Waves.md', 'Physics/Optics.md')).toBe('Physics/Waves.md');
    expect(lead('../Todo.md', 'Physics/Optics.md')).toBe('Todo.md');
    expect(lead('/Waves.md', 'Physics/Optics.md')).toBe('Waves.md');
  });

  it('decides where a missing note goes', () => {
    const at = (source: string) => newNotePath(parseLink(source) as never, 'Physics/Optics.md');
    expect(at('[[New]]')).toBe('Physics/New.md');
    expect(at('[[Maths/New]]')).toBe('Maths/New.md');
    expect(at('../New.md')).toBe('New.md');
    expect(at('../../New.md')).toBeNull();
    expect(at('[[gone.png]]')).toBeNull();
  });
});

/** The note's text after a move. `path` is where the note was. */
function after(text: string, from: string, to: string, path = 'Todo.md') {
  const moved = (p: string) => (p === from || p.startsWith(from + '/') ? to + p.slice(from.length) : p);
  let result = text;
  const changes = linkChanges(text, { before: index, after: index.map(moved), moved, oldPath: path, newPath: moved(path) });
  for (const { from: a, to: b, insert } of changes.reverse()) result = result.slice(0, a) + insert + result.slice(b);
  return result;
}

describe('keeping links working after a move', () => {
  it.each([
    ['[[Optics]] and [[Optics#Lenses|the lenses]]', '[[Light rays]] and [[Light rays#Lenses|the lenses]]'],
    ['[[Physics/Optics]] [[Optics.md]]', '[[Physics/Light rays]] [[Light rays.md]]'],
    ['[x](Physics/Optics.md#a "title") <https://a.b/Optics.md>', '[x](Physics/Light%20rays.md#a "title") <https://a.b/Optics.md>'],
    ['[x](Physics/Optics)', '[x](Physics/Light%20rays)'],
    ['[x]: Physics/Optics.md', '[x]: Physics/Light%20rays.md'],
    ['| a |\n| - |\n| [[Optics\\|o]] |', '| a |\n| - |\n| [[Light rays\\|o]] |'],
    ['`[[Optics]]` $[[Optics]]$ Optics [[Other]]', '`[[Optics]]` $[[Optics]]$ Optics [[Other]]'],
    ['```\n[[Optics]]\n```', '```\n[[Optics]]\n```'],
  ])('rename: %j', (text, expected) => expect(after(text, 'Physics/Optics.md', 'Physics/Light rays.md')).toBe(expected));

  it('leaves links alone that still work', () => {
    expect(after('[[Optics]] [x](Physics/Optics.md)', 'Physics/Optics.md', 'Maths/Optics.md')).toBe('[[Optics]] [x](Maths/Optics.md)');
  });
  it('updates paths when a folder moves', () => {
    expect(after('[[Physics/Waves]] [[Optics]]', 'Physics', 'Maths/Science')).toBe('[[Maths/Science/Waves]] [[Optics]]');
  });
  it('updates the links inside a note that moves', () => {
    const text = '[t](../Todo.md) ![](../attachments/a%20b.png) [w](Waves.md) [[Optics]] [me](Optics.md)';
    expect(after(text, 'Physics/Optics.md', 'Optics.md', 'Physics/Optics.md')).toBe(
      '[t](../Todo.md) ![](../attachments/a%20b.png) [w](Waves.md) [[Optics]] [me](Optics.md)'
        .replace('../Todo.md', 'Todo.md')
        .replace('../attachments', 'attachments')
        .replace('[w](Waves.md)', '[w](Physics/Waves.md)'),
    );
  });
  it('writes the full path when the short name now means another note', () => {
    expect(after('[[Sets]]', 'Maths/Sets.md', 'Maths/Waves.md')).toBe('[[Maths/Waves]]');
    expect(after('[[Rings]]', 'Physics/Optics.md', 'Rings.md')).toBe('[[Maths/Deep/Rings]]');
  });
});
