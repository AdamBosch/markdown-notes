import type { DockviewApi, IDockviewPanel } from 'dockview-react';
import type { EditorView } from '@codemirror/view';
import type { TreeNode } from '../shared/api';

export interface PaneParams {
  path: string;
}

export type Place = 'tab' | 'left' | 'right';

export const titleOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
export const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const joinPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
export const isWithin = (path: string, parent: string) => path === parent || path.startsWith(parent + '/');

/** The editor of each open note tab, by the tab's id. */
export const editors = new Map<string, EditorView>();
const waiting = new Map<string, (view: EditorView) => void>();

/** Runs `work` on a tab's editor, now or as soon as its note has loaded. */
export function withEditor(id: string, work: (view: EditorView) => void): void {
  const view = editors.get(id);
  if (view) work(view);
  else waiting.set(id, work);
}

/** Panes call this once their editor exists. */
export function editorReady(id: string, view: EditorView): void {
  editors.set(id, view);
  waiting.get(id)?.(view);
  waiting.delete(id);
}

const pathOf = (panel: IDockviewPanel) => (panel.params as PaneParams | undefined)?.path ?? '';

/** Opens, finds and closes tabs. The panes themselves belong to Dockview. */
export class Workspace {
  constructor(readonly dock: DockviewApi) {}

  /** The editor in the current tab, once its note has loaded. */
  get activeEditor(): EditorView | null {
    return editors.get(this.dock.activePanel?.id ?? '') ?? null;
  }

  get activePath(): string | null {
    const panel = this.dock.activePanel;
    return panel ? pathOf(panel) : null;
  }

  /**
   * `left` and `right` make a new pane beside the current one, even if the file is already open.
   * Returns the tab's id.
   */
  open(file: Pick<TreeNode, 'path' | 'kind'>, place: Place = 'tab'): string {
    const group = this.dock.activeGroup;
    if (place === 'tab') {
      const open = this.dock.panels.filter((panel) => pathOf(panel) === file.path);
      const existing = open.find((panel) => panel.group === group) ?? open[0];
      if (existing) {
        existing.api.setActive();
        return existing.id;
      }
    }
    return this.dock.addPanel<PaneParams>({
      id: crypto.randomUUID(),
      component: file.kind === 'image' ? 'image' : 'note',
      title: titleOf(file.path),
      params: { path: file.path },
      position: group && { referenceGroup: group, direction: place === 'tab' ? 'within' : place },
    }).id;
  }

  closeActive(): void {
    this.dock.activePanel?.api.close();
  }

  /** Follows a file or folder that was moved or renamed. */
  moved(from: string, to: string): void {
    for (const panel of this.dock.panels) {
      const path = pathOf(panel);
      if (!isWithin(path, from)) continue;
      const next = to + path.slice(from.length);
      panel.api.updateParameters({ path: next });
      panel.api.setTitle(titleOf(next));
    }
  }

  closeUnder(path: string): void {
    for (const panel of [...this.dock.panels]) if (isWithin(pathOf(panel), path)) panel.api.close();
  }
}
