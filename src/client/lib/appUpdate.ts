import { lazy, type ComponentType } from 'react';

/**
 * New versions are picked up without ever reloading the app behind the
 * user's back. The old code used to reload the moment the app went to the
 * background after a deploy, so minimising it lost whatever was on screen.
 *
 * Now: the service worker installs the new version quietly, a small
 * "update ready" prompt lets the user reload when it suits them, and the
 * next cold start runs the new code anyway. The only automatic reload is
 * when a page's code can no longer be fetched because the deploy removed
 * the old files; the user is changing pages at that moment, so nothing
 * typed is lost.
 */

type Listener = () => void;

let updateReady = false;
const listeners = new Set<Listener>();

export function isUpdateReady(): boolean {
  return updateReady;
}

export function onUpdateReady(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function markUpdateReady() {
  if (updateReady) return;
  updateReady = true;
  for (const listener of listeners) listener();
}

const RELOAD_GUARD_KEY = 'app-chunk-reload-at';

/**
 * Reloads once to pick up the new build. Guarded so a page that is truly
 * broken (not just outdated) can't put the app into a reload loop.
 */
export function reloadForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // Without storage we can't guard against loops; reload anyway, once per page load.
  }
  window.location.reload();
  return true;
}

/** React.lazy that recovers from a chunk deleted by a newer deploy. */
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() =>
    load().catch((err) => {
      if (reloadForNewVersion()) return new Promise<{ default: T }>(() => {});
      throw err;
    }),
  );
}

const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

export function registerAppUpdates(): void {
  // Vite reports failed preloads of a lazy page's code the same way.
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadForNewVersion()) event.preventDefault();
  });

  if (!('serviceWorker' in navigator)) return;

  // On a first-ever visit the worker taking control isn't an update.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) markUpdateReady();
  });

  let lastCheck = Date.now();
  const checkForUpdate = () => {
    if (Date.now() - lastCheck < UPDATE_CHECK_INTERVAL_MS) return;
    lastCheck = Date.now();
    navigator.serviceWorker.ready
      .then((registration) => registration.update())
      .catch(() => {
        // Offline or the server is unreachable; try again later.
      });
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForUpdate();
  });
  window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);
}
