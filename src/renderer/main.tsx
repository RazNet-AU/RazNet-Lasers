import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App';
import { engine } from './lib/engine';
import { useApp } from './lib/store';
import { installHotkeys } from './lib/control';
import { logUi } from './lib/api';

window.addEventListener('error', (e) => logUi('error', `UI error: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => logUi('error', `UI promise rejection: ${String(e.reason?.message ?? e.reason)}`));

engine.init();
installHotkeys();
void useApp.getState().loadAll().catch((e) => { logUi('error', `Failed to load project: ${e.message}`); useApp.getState().toast(`Failed to load project: ${e.message}`, 'error'); });

createRoot(document.getElementById('root')!).render(<App />);
