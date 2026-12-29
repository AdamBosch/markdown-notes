import { contextBridge, ipcRenderer } from 'electron';
import type { AppEvent, NotesApi } from '../shared/api';

const call = (name: string) => (...args: unknown[]) => ipcRenderer.invoke(name, ...args);
const methods = [
  'getState', 'chooseFolder', 'saveLayout', 'tree', 'read', 'write', 'createNote', 'createFolder', 'move',
  'linkingNotes', 'calendarNotes', 'tags', 'trash', 'search', 'words', 'saveImage', 'openPdf', 'openExternal', 'menu',
  'runMenuItem', 'readyToClose',
] as const satisfies readonly Exclude<keyof NotesApi, 'onEvent'>[];

contextBridge.exposeInMainWorld('notes', {
  ...Object.fromEntries(methods.map((name) => [name, call(name)])),
  onEvent(listener: (event: AppEvent) => void) {
    const handler = (_: unknown, event: AppEvent) => listener(event);
    ipcRenderer.on('event', handler);
    return () => void ipcRenderer.off('event', handler);
  },
});
