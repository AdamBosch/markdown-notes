import type { EditorView } from '@codemirror/view';
import type { IDockviewPanelProps } from 'dockview-react';
import { createContext, useContext, useEffect, useReducer, useRef, useState } from 'react';
import { type LinkHost, linkHost } from '../editor/links';
import { setVimKeys, vimHost, vimKeys } from '../editor/vim';
import { type Documents, errorMessage, type NoteDocument } from './documents';
import { imageUrl } from './links';
import { editorReady, editors, focusEditor, type PaneParams, titleOf } from './workspace';

export const DocumentsContext = createContext<Documents | null>(null);

/** Gives a note's editor access to the files its links lead to. */
export const LinksContext = createContext<((doc: NoteDocument) => LinkHost) | null>(null);

export const VimKeysContext = createContext(false);

export function NotePane({ params, api }: IDockviewPanelProps<PaneParams>) {
  const documents = useContext(DocumentsContext)!;
  const linksOf = useContext(LinksContext)!;
  const vimOn = useContext(VimKeysContext);
  const latestVimOn = useRef(vimOn);
  latestVimOn.current = vimOn;
  const editor = useRef<EditorView | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<NoteDocument | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // Opens once. A rename changes the path, but the document follows it by itself.
  useEffect(() => {
    let closed = false;
    let cleanup = () => {};
    documents.open(params.path).then(
      (opened) => {
        if (closed) return void documents.release(opened);
        const view = opened.createView(host.current!, [
          linkHost.of(linksOf(opened)),
          vimHost.of({ save: () => void opened.save(), close: () => api.close() }),
          vimKeys(latestVimOn.current),
        ]);
        editor.current = view;
        const focus = api.onDidActiveChange(({ isActive }) => isActive && focusEditor(view));
        if (api.isActive && !document.activeElement?.matches('input')) focusEditor(view);
        editorReady(api.id, view);
        setDoc(opened);
        cleanup = () => {
          focus.dispose();
          editor.current = null;
          editors.delete(api.id);
          opened.closeView(view);
          void documents.release(opened);
        };
      },
      (error) => !closed && setFailure(errorMessage(error)),
    );
    return () => {
      closed = true;
      cleanup();
    };
  }, []);
  useEffect(() => {
    if (editor.current) setVimKeys(editor.current, vimOn);
  }, [vimOn]);

  return (
    <div className="pane">
      {failure && <p className="pane-message">This note could not be opened. {failure}</p>}
      {doc && <Banner doc={doc} />}
      <div className="editor" ref={host} />
    </div>
  );
}

function Banner({ doc }: { doc: NoteDocument }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => doc.subscribe(redraw), [doc]);

  if (doc.problem === 'changed') {
    return (
      <div className="banner" role="alert">
        <span>Another program changed this note while you were editing it.</span>
        <button onClick={() => void doc.save(true)}>Keep my version</button>
        <button onClick={() => void doc.useDiskVersion()}>Use the other version</button>
      </div>
    );
  }
  if (doc.problem === 'deleted') {
    return (
      <div className="banner" role="alert">
        <span>This note was deleted or moved by another program.</span>
        <button onClick={() => void doc.save(true)}>Save it again</button>
      </div>
    );
  }
  if (doc.error) {
    return (
      <div className="banner" role="alert">
        <span>Your latest changes are not saved. {doc.error}</span>
        <button onClick={() => void doc.save()}>Try again</button>
      </div>
    );
  }
  return null;
}

export function ImagePane({ params }: IDockviewPanelProps<PaneParams>) {
  return (
    <div className="pane image-pane">
      <img src={imageUrl(params.path)} alt={titleOf(params.path)} />
    </div>
  );
}
