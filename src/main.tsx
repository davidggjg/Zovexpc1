import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/tokens.css';
import './styles/base.css';

const container = document.getElementById('root');
if (!container) throw new Error('#root missing');

// Anything thrown before React takes over would otherwise leave an empty
// window; the main process logs it and shows the recovery screen.
window.addEventListener('error', (e) => {
  void window.zovex?.app?.reportError?.(`${e.message} @ ${e.filename}:${e.lineno}`);
});
window.addEventListener('unhandledrejection', (e) => {
  void window.zovex?.app?.reportError?.(`unhandled rejection: ${String(e.reason).slice(0, 300)}`);
});

createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
