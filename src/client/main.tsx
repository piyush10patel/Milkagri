import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { startPerfMonitor } from './lib/perfMonitor';
import './index.css';

function registerPwaUpdateReload() {
  if (!('serviceWorker' in navigator)) return;

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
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
