import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPersisted, rememberRoute, routeToResume, writePersisted } from './persistedState';

const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('readPersisted', () => {
  it('restores a value saved recently and drops it once too old', () => {
    writePersisted('k', { date: '2026-12-20' }, 1_000);
    expect(readPersisted('k', HOUR, 1_000 + HOUR - 1)).toEqual({ date: '2026-12-20' });
    expect(readPersisted('k', HOUR, 1_000 + HOUR + 1)).toBeUndefined();
  });

  it('treats unreadable storage as nothing saved', () => {
    localStorage.setItem('k', 'not json');
    expect(readPersisted('k', HOUR)).toBeUndefined();
  });
});

describe('routeToResume', () => {
  it('reopens the installed app on the page left recently', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(10 * HOUR);
    rememberRoute('/milk-collections?date=2026-12-20');
    expect(routeToResume('/', true, 11 * HOUR)).toBe('/milk-collections?date=2026-12-20');
  });

  it('leaves the app alone in a browser tab, on a deep link, or after a long gap', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(10 * HOUR);
    rememberRoute('/milk-collections');
    expect(routeToResume('/', false, 10 * HOUR)).toBeNull();
    expect(routeToResume('/billing', true, 10 * HOUR)).toBeNull();
    expect(routeToResume('/', true, 14 * HOUR)).toBeNull();
  });

  it('never resumes to the dashboard, login, or another site', () => {
    rememberRoute('/login');
    expect(routeToResume('/', true)).toBeNull();
    rememberRoute('//evil.example/x');
    expect(routeToResume('/', true)).toBeNull();
  });
});
