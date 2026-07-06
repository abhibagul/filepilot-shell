import './mock-tauri';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

// Disable the browser's default context menu globally for a native desktop feel
if (import.meta.env.PROD || true) {
  document.addEventListener('contextmenu', (e) => e.preventDefault());
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
