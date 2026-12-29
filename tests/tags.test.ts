import { describe, expect, it } from 'vitest';
import { searchedTag, tagMatches, tagsIn, toTags } from '../src/shared/tags';

const names = (text: string) => tagsIn(text).map(({ name }) => name);

describe('tags in a note', () => {
  it.each<[string, string[]]>([
    ['#work and #Home/garden, #a-b_c.', ['work', 'Home/garden', 'a-b_c']],
    ['# Heading #tag', ['tag']],
    ['#2026 #y2026 #été #🎉', ['y2026', 'été', '🎉']],
    ['a#b https://x.org/#c [t](#d) [[N #e]] \\#f', []],
    ['`#a` ``x ` #b`` $x #c$ costs $5 #d', ['d']],
    ['```\n#a\n~~~\n```\n#b', ['b']],
    ['| #a | b |', ['a']],
    ['---\ntags: [a, "#b"]\n---\n#c', ['a', 'b', 'c']],
    ['---\ntags: a, b c\nx: "#d"\n---\n', ['a', 'b', 'c']],
    ['---\ntags: [a\n---\n#c', ['c']],
  ])('%j', (text, expected) => expect(names(text)).toEqual(expected));

  it('says which line each is on', () => {
    expect(tagsIn('---\ndate: x\ntags:\n  - a\n  - b\n---\n\ntext #c')).toEqual([
      { name: 'a', line: 4 }, { name: 'b', line: 5 }, { name: 'c', line: 8 },
    ]);
  });
});

it('matches inner tags, but not longer words', () => {
  expect(['Work', 'work/meeting', 'workshop'].map((tag) => tagMatches(tag, 'work'))).toEqual([true, true, false]);
  expect(['tag:#a/b', 'tag:a', '#a', 'tag: '].map(searchedTag)).toEqual(['a/b', 'a', null, null]);
  expect(toTags('#a, b  #A')).toEqual(['a', 'b']);
});
