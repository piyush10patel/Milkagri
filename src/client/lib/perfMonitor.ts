// Lightweight performance instrumentation: Core Web Vitals plus custom
// duration marks for the slip-ingestion feature's hot paths (OCR,
// IndexedDB reads). Logs to the console for local/on-device benchmarking —
// swap `report()` for a real beacon once you're past that.

// The attribution build (not the base 'web-vitals' package) is required for
// metric.attribution to be populated — e.g. which element triggered a slow
// INP interaction, which element caused LCP/CLS.
import { onLCP, onINP, onCLS, onTTFB } from 'web-vitals/attribution';

function report(name: string, value: number, extra?: Record<string, unknown>): void {
  // eslint-disable-next-line no-console
  console.log(`[perf] ${name}`, Math.round(value), extra ?? '');
}

export function startPerfMonitor(): void {
  onLCP((metric) => report('LCP', metric.value));
  onINP((metric) => report('INP', metric.value, { target: metric.attribution?.interactionTarget }));
  onCLS((metric) => report('CLS', metric.value * 1000)); // scaled to sit alongside the ms-based metrics
  onTTFB((metric) => report('TTFB', metric.value));
}

/** Wraps an async hot path and reports its duration as `${label}_ms`. */
export async function measureAsync<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await fn();
  } finally {
    report(`${label}_ms`, performance.now() - start);
  }
}
