import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import { latexSource, matchWords, openMath, setKnownWords, wordSource } from '../src/editor/autocomplete';
import { noteLanguage } from '../src/editor/markdown';

/** The cursor is at the bar. */
function at(source: string) {
  const pos = source.indexOf('|');
  const state = EditorState.create({ doc: source.replace('|', ''), extensions: noteLanguage() });
  return new CompletionContext(state, pos, false);
}

describe('where LaTeX commands are suggested', () => {
  it.each(['$\\al|$', '$\\al|', 'so $x + \\al|', '$$\\|$$', 'so $$\\|$$', '$$\nx\n\\al|\n$$', '$$\n\\al|', '- $$\\al|$$', 'costs $5 and $\\al|', '$a \\\\\\al|$', '$\\begin{pm|}$'])(
    '%j',
    (source) => expect(latexSource(at(source))).not.toBeNull(),
  );
  it.each(['\\al|', '$x$ \\al|', '`$\\al|`', '```\n$\\al|\n```', '$a \\\\|$', '\\$x \\al|', '$x$ costs $5$ \\al|'])('not in %j', (source) =>
    expect(latexSource(at(source))).toBeNull(),
  );
});

it('knows which equation is still open', () => {
  expect(['$', '$x', '$x$', '$$', '$$x$', '$$x$$', '$5 and ', '$5 and $x', '`$x` '].map(openMath)).toEqual([
    null, 'inline', null, 'display', 'display', null, 'inline', 'inline', null,
  ]);
});

describe('words', () => {
  afterEach(() => setKnownWords([]));

  it('finishes what was typed, most used first', () => {
    const words = ['Interference', 'interval', 'interference', 'Internet', 'other', 'inter'];
    expect(matchWords(words, 'inter')).toEqual(['interference', 'interval', 'Internet']);
    expect(matchWords(words, 'Inter')).toEqual(['Interference', 'Interval', 'Internet']);
    expect(matchWords(['Euler'], 'eul')).toEqual(['Euler']);
    expect(matchWords(['waves'], 'wave')).toEqual([]);
  });

  it.each(['some inter|', '- inter|', '# inter|', 'Größe inter|', 'costs $5 for inter|'])('suggests in %j', (source) => {
    setKnownWords(['interference']);
    expect(wordSource(at(source))?.options).toEqual([{ label: 'interference' }]);
  });
  it.each(['in|', 'inter|nal', '$inter|$', '$x + inter|', '`inter|`', '```\ninter|\n```', '[[inter|', 'https://inter|', '\\inter|', '---\na: inter|\n---'])(
    'stays quiet in %j',
    (source) => {
      setKnownWords(['interference']);
      expect(wordSource(at(source))).toBeNull();
    },
  );
});
