import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { startPerfMonitor } from './lib/perfMonitor';
import './index.css';

/**
 * Picks up a newly deployed version without yanking the page out from under
 * the user. The service worker takes control on its own (skipWaiting +
 * clientsClaim); the reload that swaps in the new code waits until the app
 * is in the background, so nobody loses a half-typed entry to a refresh a
 * few seconds after opening the app.
 *
 * On a first-ever visit there is no previous worker, and the worker taking
 * control is not an update — nothing needs reloading then.
 */
function registerPwaUpdateReload() {
  if (!('serviceWorker' in navigator)) return;

  const hadController = !!navigator.serviceWorker.controller;
  let reloadPending = false;
  let refreshing = false;

  const reloadNow = () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    if (document.visibilityState === 'hidden') {
      reloadNow();
    } else {
      reloadPending = true;
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (reloadPending && document.visibilityState === 'hidden') reloadNow();
  });

  const checkForUpdate = () => {
    navigator.serviceWorker.ready
      .then((registration) => registration.update())
      .catch(() => {
        // Ignore update-check failures; normal navigation will retry later.
      });
  };

  window.addEventListener('focus', checkForUpdate);
  window.setInterval(checkForUpdate, 60 * 60 * 1000);
}

registerPwaUpdateReload();
startPerfMonitor();

// Offline OCR was removed; free the ~10MB model cache older installs downloaded.
if ('caches' in window) {
  caches.delete('ocr-pack-cache').catch(() => {});
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
