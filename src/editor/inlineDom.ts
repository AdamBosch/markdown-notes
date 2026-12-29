import type { EditorState } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { tagAttributes } from './hashtags';
import { pictureElement, readPicture } from './images';
import { renderLatex } from './latex';
import { linkAttributes, linkHost, linkParts } from './links';
import { fillEquation } from './mathPreview';

/*
 * Builds page elements from the markdown inside a line. The editor's own text does not need this,
 * only widgets that replace several lines, such as tables.
 */

const styled: Record<string, string> = { Emphasis: 'cm-em', StrongEmphasis: 'cm-strong', Strikethrough: 'cm-strike' };
const marks = /^(Emphasis|Strikethrough|Code|Link)Mark$/;

/** Adds the formatted content of `node` between `from` and `to` to `parent`. */
export function renderInline(parent: HTMLElement, node: SyntaxNode, state: EditorState, resized: () => void, from = node.from, to = node.to): void {
  let pos = from;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.from < pos || child.to > to) continue;
    parent.append(state.sliceDoc(pos, child.from));
    renderNode(parent, child, state, resized);
    pos = child.to;
  }
  parent.append(state.sliceDoc(pos, to));
}

/** New kinds of element that should also work inside tables get a case here. */
function renderNode(parent: HTMLElement, node: SyntaxNode, state: EditorState, resized: () => void): void {
  if (marks.test(node.name)) return;
  const text = state.sliceDoc(node.from, node.to);
  const add = (className: string) => {
    const element = document.createElement('span');
    element.className = className;
    parent.append(element);
    return element;
  };
  if (styled[node.name]) return renderInline(add(styled[node.name]), node, state, resized);
  if (node.name === 'InlineCode') {
    const [open, close] = node.getChildren('CodeMark');
    // Inside a table a bar has to be written \|, even in code.
    add('cm-code').textContent = state.sliceDoc(open.to, close.from).replaceAll('\\|', '|');
    return;
  }
  if (node.name === 'InlineMath') {
    const [open, close] = node.getChildren('MathMark');
    const latex = state.sliceDoc(open.to, close.from).replaceAll('\\|', '|').trim();
    return fillEquation(add('cm-math'), renderLatex(latex, open.to - open.from === 2));
  }
  if (node.name === 'Escape') return parent.append(text.slice(1));
  if (node.name === 'HTMLTag' && /^<br\s*\/?>$/i.test(text)) return parent.append(document.createElement('br'));
  if (node.name === 'Hashtag') {
    const element = add('');
    for (const [name, value] of Object.entries(tagAttributes(text))) element.setAttribute(name, value);
    element.textContent = text;
    return;
  }
  const picture = readPicture(node, state);
  if (picture) return parent.append(pictureElement(picture, resized));
  const link = linkParts(node, state);
  if (link) {
    const element = add('');
    for (const [name, value] of Object.entries(linkAttributes(link.source, state.facet(linkHost)))) element.setAttribute(name, value);
    if (node.name === 'Link') renderInline(element, node, state, resized, link.from, link.to);
    else element.textContent = state.sliceDoc(link.from, link.to);
    return;
  }
  parent.append(text);
}
