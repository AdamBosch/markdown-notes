import type { EditorState, Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { isImageEmbed, linkHost, parseLink } from './links';
import { parseWikiLink } from './markdown';
import { inlineRule, type PreviewRule } from './preview';

/** The size of pictures seen before, so the page does not jump when one scrolls back into view. */
const sizes = new Map<string, { width: number; height: number }>();

export interface Picture {
  /** What `parseLink` reads. */
  source: string;
  url: string | null;
  alt: string;
  width: number | null;
  height: number | null;
}

/** Reads ![[picture.png|300]] or ![text|300](address). Null if the node is not a picture. */
export function readPicture(node: SyntaxNode, state: EditorState): Picture | null {
  const text = state.sliceDoc(node.from, node.to);
  let source: string;
  let label: string;
  if (isImageEmbed(node.name, text)) {
    source = text;
    const wiki = parseWikiLink(text);
    label = text.includes('|') ? `${wiki.target}|${wiki.label}` : wiki.target;
  } else {
    const url = node.name === 'Image' && node.getChild('URL');
    if (!url) return null;
    source = state.sliceDoc(url.from, url.to);
    const [open, close] = node.getChildren('LinkMark');
    label = state.sliceDoc(open.to, close.from);
  }
  const size = /^(.*?)\\?\|\s*(\d+)(?:x(\d+))?\s*$/s.exec(label);
  const link = parseLink(source);
  return {
    source,
    url: link.style === 'web' ? link.url : (state.facet(linkHost)?.imageUrl(link) ?? null),
    alt: (size ? size[1] : label).trim(),
    width: size ? Number(size[2]) : null,
    height: size?.[3] ? Number(size[3]) : null,
  };
}

export function pictureElement(picture: Picture, resized: () => void): HTMLElement {
  const box = document.createElement('span');
  box.className = 'cm-image';
  box.dataset.link = picture.source;
  const fail = () => {
    const link = parseLink(picture.source);
    box.textContent = `Picture not found: ${link.style === 'web' ? link.url.slice(0, 200) : link.target}`;
    box.classList.add('cm-image-missing');
    resized();
  };
  if (!picture.url) {
    fail();
    return box;
  }
  const { url } = picture;
  const image = document.createElement('img');
  const known = sizes.get(url);
  if (picture.width) {
    image.width = picture.width;
    if (picture.height) image.style.height = `${picture.height}px`;
  } else if (known) {
    image.width = known.width;
    image.height = known.height;
  }
  image.alt = picture.alt;
  image.draggable = false;
  image.addEventListener('load', () => {
    // A drawing without a size of its own reports 0.
    if (image.naturalWidth) sizes.set(url, { width: image.naturalWidth, height: image.naturalHeight });
    resized();
  });
  image.addEventListener('error', fail);
  image.src = url;
  box.append(image);
  return box;
}

class PictureWidget extends WidgetType {
  constructor(readonly picture: Picture) {
    super();
  }
  eq(other: PictureWidget) {
    return JSON.stringify(other.picture) === JSON.stringify(this.picture);
  }
  toDOM(view: EditorView) {
    return pictureElement(this.picture, () => view.requestMeasure());
  }
  ignoreEvent() {
    return false;
  }
}

const drawImages: PreviewRule = {
  nodes: ['Image', 'WikiEmbed'],
  render(node, cx) {
    const picture = readPicture(node.node, cx.state);
    if (!picture) return;
    const widget = new PictureWidget(picture);
    // While the source shows, the picture stays below it.
    if (cx.active(node.from, node.to) || cx.state.sliceDoc(node.from, node.to).includes('\n')) {
      cx.add(Decoration.widget({ widget, side: 1 }).range(node.to));
    } else {
      cx.add(Decoration.replace({ widget }).range(node.from, node.to));
    }
  },
};

const picturesIn = (data: DataTransfer | null) => [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'));

async function insertPictures(view: EditorView, files: File[]): Promise<void> {
  const host = view.state.facet(linkHost);
  if (!host) return;
  try {
    for (const file of files) {
      const text = await host.saveImage(file);
      view.dispatch(view.state.replaceSelection(files.length > 1 ? `${text}\n` : text), { userEvent: 'input.paste', scrollIntoView: true });
    }
  } catch (error) {
    host.failed(error);
  }
}

const receive = EditorView.domEventHandlers({
  paste(event, view) {
    const files = picturesIn(event.clipboardData);
    // Word processors and spreadsheets add a picture of the copied text. The text is what is wanted.
    if (!files.length || event.clipboardData!.getData('text/plain').trim()) return false;
    event.preventDefault();
    void insertPictures(view, files);
    return true;
  },
  drop(event, view) {
    const files = picturesIn(event.dataTransfer);
    if (!files.length) return false;
    event.preventDefault();
    view.dispatch({ selection: { anchor: view.posAtCoords({ x: event.clientX, y: event.clientY }, false) } });
    view.focus();
    void insertPictures(view, files);
    return true;
  },
});

/** Shows pictures, and saves pasted or dropped ones into the notes folder. */
export const images: Extension = [inlineRule.of(drawImages), receive];
