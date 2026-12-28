import { createRoot } from 'react-dom/client';
import 'dockview-react/dist/styles/dockview.css';
import 'katex/dist/katex.min.css';
import './styles.css';
import type { NotesApi } from '../shared/api';
import { App } from './App';

declare global {
  interface Window {
    notes: NotesApi;
  }
}

createRoot(document.getElementById('root')!).render(<App api={window.notes} />);
