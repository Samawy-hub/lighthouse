import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/figtree/400.css';
import '@fontsource/figtree/500.css';
import '@fontsource/figtree/600.css';
import '@fontsource/figtree/700.css';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import './styles/app.css';
import { startClean } from './data/signedOut.js';
import ErrorBoundary from './ui/ErrorBoundary.jsx';

// Set theme before the first paint (CSP forbids inline scripts). App.jsx, which owns it, comes later.
function setEarlyMode() {
  let saved = null;
  try {
    saved = window.localStorage.getItem('lh-mode');
  } catch {
    // Dark, as in App.jsx.
  }
  document.documentElement.dataset.mode = saved === 'light' ? 'light' : 'dark';
}

async function start() {
  setEarlyMode();
  await startClean();
  // Not a static import: the outbox reads the storage, and may send, as soon as it is imported.
  const { default: App, readMode } = await import('./ui/App.jsx');
  document.documentElement.dataset.mode = readMode(); // cleaning can have changed it
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );
}

start();
