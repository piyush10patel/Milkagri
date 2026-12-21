import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { startPerfMonitor } from './lib/perfMonitor';
import { registerAppUpdates } from './lib/appUpdate';
import { resumeLastRoute } from './lib/persistedState';
import './index.css';

registerAppUpdates();
resumeLastRoute();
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
