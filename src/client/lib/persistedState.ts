import { useEffect, useRef, useState } from 'react';

/**
 * Small pieces of screen state that should survive the phone closing the
 * app in the background (Android does this to free memory, often while the
 * camera is open). Saved to localStorage with a "last seen" time and only
 * restored while it's recent, so an old choice never sticks around for days.
 */

interface Stored<T> {
  v: T;
  at: number;
}

export function readPersisted<T>(key: string, maxAgeMs: number, now: number = Date.now()): T | undefined {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return undefined;
    const stored = JSON.parse(raw) as Stored<T>;
    if (typeof stored?.at !== 'number' || now - stored.at > maxAgeMs) return undefined;
    return stored.v;
  } catch {
    return undefined;
  }
}

export function writePersisted<T>(key: string, value: T, now: number = Date.now()): void {
  try {
    localStorage.setItem(key, JSON.stringify({ v: value, at: now } satisfies Stored<T>));
  } catch {
    // Storage full or blocked: the state still works for this visit.
  }
}

/**
 * useState that is restored after the app is closed and reopened within
 * `maxAgeMs`. `isValid` rejects a restored value that no longer makes sense.
 */
export function usePersistedState<T>(
  key: string,
  initial: T | (() => T),
  maxAgeMs: number,
  isValid: (value: unknown) => boolean = () => true,
) {
  const [value, setValue] = useState<T>(() => {
    const restored = readPersisted<T>(key, maxAgeMs);
    if (restored !== undefined && isValid(restored)) return restored;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });

  const latest = useRef(value);
  latest.current = value;

  useEffect(() => {
    writePersisted(key, value);
  }, [key, value]);

  // Refresh the time when the app goes to the background, so a value chosen
  // hours ago but still on screen counts from the moment the app was left.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') writePersisted(key, latest.current);
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [key]);

  return [value, setValue] as const;
}

const LAST_ROUTE_KEY = 'app-last-route';
const LAST_ROUTE_MAX_AGE_MS = 3 * 60 * 60 * 1000;
const NOT_RESUMABLE = new Set(['/', '/login', '/register']);

export function rememberRoute(path: string): void {
  writePersisted(LAST_ROUTE_KEY, path);
}

/**
 * The installed app always opens at "/", so when the phone has closed it in
 * the background, reopening lands on the dashboard instead of where the user
 * was. Put them back on the page they left, if they left it recently.
 * Returns the path to open instead of the current one, or null.
 */
export function routeToResume(currentPath: string, isInstalledApp: boolean, now: number = Date.now()): string | null {
  if (!isInstalledApp || currentPath !== '/') return null;
  const saved = readPersisted<string>(LAST_ROUTE_KEY, LAST_ROUTE_MAX_AGE_MS, now);
  if (typeof saved !== 'string' || !saved.startsWith('/') || saved.startsWith('//')) return null;
  const savedPath = saved.split(/[?#]/)[0];
  if (NOT_RESUMABLE.has(savedPath)) return null;
  return saved;
}

export function resumeLastRoute(): void {
  const installed =
    window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  const target = routeToResume(window.location.pathname, installed);
  if (target) window.history.replaceState(null, '', target);
}
