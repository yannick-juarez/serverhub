import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom'; // ⬅️ Import du router
import './index.css';
import './boot';

import App from './App.tsx';
import { preloadOnIntent, preloadPath } from './apps/preload';

// Alongside the session and environment requests, rather than after them.
preloadPath(window.location.pathname);
preloadOnIntent();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter unstable_useTransitions={false}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
