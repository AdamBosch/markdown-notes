import type { DockviewApi, IDockviewPanel, IDockviewReactProps, SerializedDockview } from 'dockview-react';
import type { EditorView } from '@codemirror/view';
import type { TreeNode } from '../shared/api';

export interface PaneParams {
  path: string;
}

type TabMenuItem = ReturnType<NonNullable<IDockviewReactProps['getTabContextMenuItems']>>[number];

const LAYOUT_SAVE_DELAY = 300;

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

let focusRequest = 0;

/**
 * Moves the cursor into an editor. Dockview shows a tab one frame after it becomes current, and
 * a hidden editor cannot take focus, so this tries again until it can or something else has focus.
 */
export function focusEditor(view: EditorView, tries = 10): void {
  const request = ++focusRequest;
  const before = document.activeElement;
  const attempt = (left: number) => {
    view.focus();
    if (view.hasFocus || !left) return;
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (request === focusRequest && (now === before || now === document.body)) attempt(left - 1);
    });
  };
  attempt(tries);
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

  /** Shows the calendar. It has no file, so its path is empty. */
  openCalendar(place: Place = 'tab'): void {
    const open = this.dock.panels.find((panel) => panel.view.contentComponent === 'calendar');
    if (open && place === 'tab') return open.api.setActive();
    const group = this.dock.activeGroup;
    this.dock.addPanel<PaneParams>({
      id: crypto.randomUUID(),
      component: 'calendar',
      title: 'Calendar',
      params: { path: '' },
      position: group && { referenceGroup: group, direction: place === 'tab' ? 'within' : place },
    });
  }

  /** Shows what is in the current tab a second time, in a new pane beside this one. */
  openBeside(place: 'left' | 'right'): void {
    const panel = this.dock.activePanel;
    if (!panel) return;
    if (panel.view.contentComponent === 'calendar') return this.openCalendar(place);
    this.open({ path: pathOf(panel), kind: panel.view.contentComponent === 'image' ? 'image' : 'note' }, place);
  }

  /** The nearest pane directly to the left or right of `group`. */
  private groupBeside(group: IDockviewPanel['group'], side: 'left' | 'right'): IDockviewPanel['group'] | undefined {
    const from = group.element.getBoundingClientRect();
    return this.dock.groups
      .map((other) => {
        const box = other.element.getBoundingClientRect();
        return {
          other,
          distance: side === 'right' ? box.left - from.right : from.left - box.right,
          overlap: Math.min(box.bottom, from.bottom) - Math.max(box.top, from.top),
        };
      })
      // Panes may share a border, so allow for a small overlap sideways.
      .filter(({ other, distance, overlap }) => other !== group && distance > -5 && overlap > 5)
      .sort((a, b) => a.distance - b.distance || b.overlap - a.overlap)[0]?.other;
  }

  /**
   * Moves a tab to the pane on that side, or to a new one if there is none. The only tab of the
   * outermost pane cannot go further, so it is shown a second time instead.
   */
  showOn(panel: IDockviewPanel, side: 'left' | 'right'): void {
    const beside = this.groupBeside(panel.group, side);
    if (beside) {
      const same = beside.panels.find((other) => pathOf(other) === pathOf(panel));
      if (!same) return panel.api.moveTo({ group: beside });
      // It is already there. One pane does not need the same note twice.
      panel.api.close();
      same.api.setActive();
    } else if (panel.group.panels.length > 1) {
      panel.api.moveTo({ group: panel.group, position: side });
    } else {
      panel.api.setActive();
      this.openBeside(side);
    }
  }

  /** What a right-click on a tab offers. */
  tabMenu(panel: IDockviewPanel): TabMenuItem[] {
    const others = panel.group.panels.filter((other) => other !== panel);
    return [
      { label: 'Show on the right', action: () => this.showOn(panel, 'right') },
      { label: 'Show on the left', action: () => this.showOn(panel, 'left') },
      'separator',
      { label: 'Close', action: () => panel.api.close() },
      { label: 'Close other tabs', disabled: !others.length, action: () => others.forEach((other) => other.api.close()) },
    ];
  }

  /** Puts back the panes from last time. A layout that cannot be read is ignored. */
  restore(layout: unknown): void {
    if (!layout) return;
    try {
      this.dock.fromJSON(layout as SerializedDockview);
    } catch (error) {
      console.error('The saved panes could not be restored:', error);
      this.dock.clear();
    }
  }

  /** Calls `save` shortly after the panes change. The returned function stops, saving first if needed. */
  onLayoutChange(save: (layout: unknown) => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const saveNow = () => {
      timer = undefined;
      save(this.dock.toJSON());
    };
    const listener = this.dock.onDidLayoutChange(() => {
      clearTimeout(timer);
      timer = setTimeout(saveNow, LAYOUT_SAVE_DELAY);
    });
    return () => {
      listener.dispose();
      if (timer === undefined) return;
      clearTimeout(timer);
      saveNow();
    };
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

  /** Closes those of `panels` whose file is not in `tree`. */
  closeMissing(panels: IDockviewPanel[], tree: TreeNode[]): void {
    const paths = new Set<string>();
    const add = (nodes: TreeNode[]) => {
      for (const node of nodes) {
        paths.add(node.path);
        add(node.children ?? []);
      }
    };
    add(tree);
    for (const panel of panels) if (pathOf(panel) && !paths.has(pathOf(panel))) panel.api.close();
  }
}
