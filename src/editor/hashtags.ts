import type { Extension } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import { inlineRule, type PreviewRule } from './preview';

/** Attributes for a #tag. `shown` is false while the cursor is in it, so that a click moves the cursor. */
export const tagAttributes = (source: string, shown = true) => ({
  class: shown ? 'cm-hashtag cm-link-shown' : 'cm-hashtag',
  'data-tag': source.replace(/^#/, ''),
});

const drawTags: PreviewRule = {
  nodes: ['Hashtag'],
  render(node, cx) {
    const attributes = tagAttributes(cx.state.sliceDoc(node.from, node.to), !cx.active(node.from, node.to));
    cx.add(Decoration.mark({ attributes }).range(node.from, node.to));
  },
};

/** Draws #tags. Clicks on them are handled with those on links, in links.ts. */
export const hashtags: Extension = inlineRule.of(drawTags);
