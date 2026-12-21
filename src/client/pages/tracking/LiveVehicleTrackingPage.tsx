import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { api } from '@/lib/api';
import { liveStateFor, type LiveState } from '@/lib/tracking/trackingCore';

interface LiveVehicle {
  user: { id: string; name: string; role: string; agentRoles?: string[] };
  latestPingAt: string;
  latest: {
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    speedKmph: number | null;
    headingDegrees: number | null;
    routeId: string | null;
    routeName: string | null;
    deliverySession: 'morning' | 'evening' | null;
  };
  /** Newest first. */
  trail: Array<{
    latitude: number;
    longitude: number;
    pingAt: string;
  }>;
}

interface LiveLocationsPayload {
  generatedAt: string;
  minutesWindow: number;
  activeVehicles: number;
  vehicles: LiveVehicle[];
  trackingReady?: boolean;
}

type JobFilter = 'all' | 'delivery' | 'collection';

declare global {
  interface Window {
    L?: any;
  }
}

/** How often the map asks for fresh positions; markers glide between them. */
const REFRESH_MS = 5_000;
const GLIDE_MS = 4_500;

/** Escapes a value for safe interpolation into an innerHTML template (map popups). */
function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!
  ));
}

async function loadLeaflet() {
  if (window.L) return window.L;

  if (!document.getElementById('leaflet-css')) {
    const link = document.createElement('link');
    link.id = 'leaflet-css';
    link.rel = 'stylesheet';
    link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    link.integrity = 'sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H';
    link.crossOrigin = 'anonymous';
    document.head.appendChild(link);
  }

  await new Promise<void>((resolve, reject) => {
    const existing = document.getElementById('leaflet-js') as HTMLScriptElement | null;
    if (existing) {
      if (window.L) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Leaflet script')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = 'leaflet-js';
    script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    script.integrity = 'sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH';
    script.crossOrigin = 'anonymous';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Leaflet script'));
    document.body.appendChild(script);
  });

  if (!window.L) throw new Error('Leaflet not available');
  return window.L;
}

function formatAgo(isoDate: string, now: number) {
  const diffSec = Math.max(0, Math.floor((now - new Date(isoDate).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  return `${Math.floor(diffSec / 3600)}h ago`;
}

function jobsOf(vehicle: LiveVehicle): string[] {
  return (vehicle.user.agentRoles ?? []).filter((role) => role === 'delivery' || role === 'collection');
}

function jobLabel(vehicle: LiveVehicle) {
  const jobs = jobsOf(vehicle);
  if (jobs.length === 2) return 'Delivery + Collection';
  if (jobs[0] === 'delivery') return 'Delivery';
  if (jobs[0] === 'collection') return 'Collection';
  return vehicle.user.role.replace(/_/g, ' ');
}

function jobColor(vehicle: LiveVehicle) {
  const jobs = jobsOf(vehicle);
  if (jobs.length === 2) return '#7c3aed';
  if (jobs[0] === 'collection') return '#16a34a';
  return '#2563eb';
}

const STATE_STYLE: Record<LiveState, { label: string; dot: string; text: string }> = {
  moving: { label: 'Moving', dot: 'bg-emerald-500', text: 'text-emerald-700' },
  stopped: { label: 'Stopped', dot: 'bg-amber-500', text: 'text-amber-700' },
  idle: { label: 'No update', dot: 'bg-orange-400', text: 'text-orange-700' },
  offline: { label: 'Offline', dot: 'bg-gray-400', text: 'text-gray-500' },
};

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');
}

/** Round badge with the agent's initials, coloured by job, with a direction arrow while moving. */
function markerHtml(vehicle: LiveVehicle, state: LiveState, selected: boolean) {
  const color = state === 'offline' || state === 'idle' ? '#9ca3af' : jobColor(vehicle);
  const heading = vehicle.latest.headingDegrees;
  const arrow =
    state === 'moving' && heading !== null
      ? `<div style="position:absolute;inset:-9px;transform:rotate(${heading}deg);pointer-events:none">
           <div style="position:absolute;left:50%;top:0;transform:translateX(-50%);width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-bottom:9px solid ${color}"></div>
         </div>`
      : '';
  const pulse =
    state === 'moving'
      ? `<div style="position:absolute;inset:-6px;border-radius:9999px;background:${color};opacity:.25;animation:agent-pulse 1.6s ease-out infinite"></div>`
      : '';
  return `
    <div style="position:relative;width:34px;height:34px">
      ${pulse}
      ${arrow}
      <div style="position:relative;width:34px;height:34px;border-radius:9999px;background:${color};color:#fff;
        display:flex;align-items:center;justify-content:center;font:600 12px/1 system-ui,sans-serif;
        border:${selected ? '3px solid #111827' : '2px solid #fff'};box-shadow:0 2px 6px rgba(0,0,0,.35)">
        ${escapeHtml(initials(vehicle.user.name))}
      </div>
    </div>`;
}

function popupHtml(vehicle: LiveVehicle, state: LiveState, now: number) {
  return `
    <div style="font-size:12px;line-height:1.45;min-width:160px">
      <strong>${escapeHtml(vehicle.user.name)}</strong><br/>
      ${escapeHtml(jobLabel(vehicle))} · ${escapeHtml(STATE_STYLE[state].label)}<br/>
      Last update: ${escapeHtml(formatAgo(vehicle.latestPingAt, now))}<br/>
      Speed: ${Math.round(vehicle.latest.speedKmph ?? 0)} km/h<br/>
      ${vehicle.latest.routeName ? `Route: ${escapeHtml(vehicle.latest.routeName)}<br/>` : ''}
      ${vehicle.latest.deliverySession ? `Shift: ${escapeHtml(vehicle.latest.deliverySession)}<br/>` : ''}
      ${vehicle.latest.accuracyMeters !== null ? `GPS accuracy: ±${Math.round(vehicle.latest.accuracyMeters)} m` : ''}
    </div>`;
}

interface MarkerEntry {
  marker: any;
  trail: any;
  /** Where the marker is drawn right now (mid-glide or settled). */
  shown: [number, number];
  iconKey: string;
}

export default function LiveVehicleTrackingPage() {
  const location = useLocation();
  const [minutes, setMinutes] = useState(120);
  const [jobFilter, setJobFilter] = useState<JobFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [follow, setFollow] = useState(false);
  const [mapError, setMapError] = useState('');
  const [mapReady, setMapReady] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const mapRef = useRef<any>(null);
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const markersRef = useRef(new Map<string, MarkerEntry>());
  const animationRef = useRef<number | null>(null);
  const fittedRef = useRef(false);

  const { data, isLoading, error } = useQuery({
    queryKey: ['vehicle-live-locations', minutes],
    queryFn: () => api.get<{ data: LiveLocationsPayload }>(`/api/v1/delivery/location/live?minutes=${minutes}`),
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
  });

  // Keeps "12s ago" labels and moving/offline states current between refreshes.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const stateTick = Math.floor(now / 15_000);
  const payload = data?.data;
  const allVehicles = payload?.vehicles ?? [];

  const counts = useMemo(() => {
    const result = { all: allVehicles.length, delivery: 0, collection: 0, moving: 0 };
    for (const vehicle of allVehicles) {
      const jobs = jobsOf(vehicle);
      if (jobs.includes('delivery')) result.delivery += 1;
      if (jobs.includes('collection')) result.collection += 1;
      if (liveStateFor(vehicle.latestPingAt, vehicle.latest.speedKmph, now) === 'moving') result.moving += 1;
    }
    return result;
  }, [allVehicles, now]);

  const vehicles = useMemo(
    () => (jobFilter === 'all' ? allVehicles : allVehicles.filter((vehicle) => jobsOf(vehicle).includes(jobFilter))),
    [allVehicles, jobFilter],
  );

  // Most recently active first, so the people working right now are on top.
  const listed = useMemo(
    () => [...vehicles].sort((a, b) => new Date(b.latestPingAt).getTime() - new Date(a.latestPingAt).getTime()),
    [vehicles],
  );

  useEffect(() => {
    let cancelled = false;
    async function initMap() {
      try {
        const L = await loadLeaflet();
        if (cancelled || !mapElRef.current || mapRef.current) return;
        mapRef.current = L.map(mapElRef.current).setView([20.5937, 78.9629], 5);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap contributors',
        }).addTo(mapRef.current);
        // Dragging the map yourself stops following an agent.
        mapRef.current.on('dragstart', () => setFollow(false));
        setMapReady(true);
      } catch (err: any) {
        setMapError(err.message || 'Failed to load map');
      }
    }
    initMap();
    return () => {
      cancelled = true;
    };
  }, []);

  // Sync markers with the latest positions, gliding each one from where it is
  // drawn now to its new spot instead of jumping.
  useEffect(() => {
    const map = mapRef.current;
    const L = window.L;
    if (!mapReady || !map || !L) return;
    const markers = markersRef.current;
    const wanted = new Set(vehicles.map((vehicle) => vehicle.user.id));

    for (const [id, entry] of markers) {
      if (!wanted.has(id)) {
        entry.marker.remove();
        entry.trail.remove();
        markers.delete(id);
      }
    }

    const glides: Array<{ entry: MarkerEntry; from: [number, number]; to: [number, number] }> = [];
    for (const vehicle of vehicles) {
      const id = vehicle.user.id;
      const state = liveStateFor(vehicle.latestPingAt, vehicle.latest.speedKmph, Date.now());
      const target: [number, number] = [vehicle.latest.latitude, vehicle.latest.longitude];
      const selected = id === selectedId;
      const iconKey = `${state}|${Math.round(vehicle.latest.headingDegrees ?? -1)}|${selected}|${jobColor(vehicle)}`;
      const trailPoints = vehicle.trail
        .slice()
        .reverse()
        .map((point) => [point.latitude, point.longitude] as [number, number]);

      let entry = markers.get(id);
      if (!entry) {
        const marker = L.marker(target, {
          icon: L.divIcon({ html: markerHtml(vehicle, state, selected), className: '', iconSize: [34, 34], iconAnchor: [17, 17] }),
          zIndexOffset: selected ? 1000 : 0,
        });
        marker.on('click', () => {
          setSelectedId(id);
          setFollow(true);
        });
        marker.addTo(map);
        const trail = L.polyline(trailPoints, { color: jobColor(vehicle), weight: 4, opacity: 0.55 }).addTo(map);
        entry = { marker, trail, shown: target, iconKey };
        markers.set(id, entry);
      } else {
        if (entry.iconKey !== iconKey) {
          entry.marker.setIcon(
            L.divIcon({ html: markerHtml(vehicle, state, selected), className: '', iconSize: [34, 34], iconAnchor: [17, 17] }),
          );
          entry.marker.setZIndexOffset(selected ? 1000 : 0);
          entry.iconKey = iconKey;
        }
        entry.trail.setLatLngs(trailPoints);
        entry.trail.setStyle({ color: jobColor(vehicle) });
        if (entry.shown[0] !== target[0] || entry.shown[1] !== target[1]) {
          glides.push({ entry, from: entry.shown, to: target });
        }
      }
      const popup = popupHtml(vehicle, state, Date.now());
      // Update an open popup in place rather than closing it on every refresh.
      if (entry.marker.getPopup()) entry.marker.setPopupContent(popup);
      else entry.marker.bindPopup(popup);
    }

    if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
    if (glides.length > 0) {
      const startedAt = performance.now();
      const step = (time: number) => {
        const t = Math.min(1, (time - startedAt) / GLIDE_MS);
        for (const glide of glides) {
          const position: [number, number] = [
            glide.from[0] + (glide.to[0] - glide.from[0]) * t,
            glide.from[1] + (glide.to[1] - glide.from[1]) * t,
          ];
          glide.entry.marker.setLatLng(position);
          glide.entry.shown = position;
        }
        animationRef.current = t < 1 ? requestAnimationFrame(step) : null;
      };
      animationRef.current = requestAnimationFrame(step);
    }

    if (!fittedRef.current && vehicles.length > 0) {
      fittedRef.current = true;
      map.fitBounds(vehicles.map((vehicle) => [vehicle.latest.latitude, vehicle.latest.longitude]), {
        padding: [40, 40],
        maxZoom: 15,
      });
    }
    // stateTick re-colours markers that go quiet even when no new data arrives.
  }, [vehicles, selectedId, mapReady, stateTick]);

  // Follow the selected agent like a rider app does.
  useEffect(() => {
    if (!follow || !selectedId || !mapRef.current) return;
    const vehicle = vehicles.find((item) => item.user.id === selectedId);
    if (!vehicle) return;
    mapRef.current.panTo([vehicle.latest.latitude, vehicle.latest.longitude], { animate: true, duration: 1.5 });
  }, [follow, selectedId, vehicles]);

  useEffect(() => {
    const markers = markersRef.current;
    return () => {
      if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
      markers.clear();
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      if (mapElRef.current) {
        mapElRef.current.innerHTML = '';
      }
    };
  }, []);

  useEffect(() => {
    if (location.pathname === '/tracking/live-gps') return;

    if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
    markersRef.current.clear();
    fittedRef.current = false;
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }
    setMapReady(false);
    if (mapElRef.current) {
      mapElRef.current.innerHTML = '';
    }
  }, [location.pathname]);

  function focusAgent(vehicle: LiveVehicle) {
    setSelectedId(vehicle.user.id);
    setFollow(true);
    const map = mapRef.current;
    if (!map) return;
    map.setView([vehicle.latest.latitude, vehicle.latest.longitude], Math.max(map.getZoom(), 16), { animate: true });
    markersRef.current.get(vehicle.user.id)?.marker.openPopup();
  }

  function fitAll() {
    setFollow(false);
    setSelectedId(null);
    if (!mapRef.current || vehicles.length === 0) return;
    mapRef.current.fitBounds(vehicles.map((vehicle) => [vehicle.latest.latitude, vehicle.latest.longitude]), {
      padding: [40, 40],
      maxZoom: 15,
    });
  }

  const filterButtons: Array<{ key: JobFilter; label: string; count: number }> = [
    { key: 'all', label: 'All', count: counts.all },
    { key: 'delivery', label: 'Delivery', count: counts.delivery },
    { key: 'collection', label: 'Collection', count: counts.collection },
  ];

  return (
    <div className="space-y-4">
      <style>{'@keyframes agent-pulse{0%{transform:scale(.8);opacity:.45}100%{transform:scale(1.9);opacity:0}}'}</style>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Live GPS Tracking</h1>
          <p className="text-sm text-gray-500">
            Delivery and collection agents who are on duty, updated every few seconds.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-gray-300 bg-white p-0.5">
            {filterButtons.map((button) => (
              <button
                key={button.key}
                type="button"
                onClick={() => setJobFilter(button.key)}
                className={`rounded px-3 py-1.5 text-sm ${
                  jobFilter === button.key ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-gray-100'
                }`}
              >
                {button.label} <span className="opacity-70">{button.count}</span>
              </button>
            ))}
          </div>
          <label className="sr-only" htmlFor="gps-window">Show agents seen in the last</label>
          <select
            id="gps-window"
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm"
          >
            <option value={30}>Seen in last 30 min</option>
            <option value={60}>Seen in last 1 hour</option>
            <option value={120}>Seen in last 2 hours</option>
            <option value={240}>Seen in last 4 hours</option>
            <option value={720}>Seen in last 12 hours</option>
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Agents on map" value={counts.all} />
        <StatCard label="Moving now" value={counts.moving} />
        <StatCard label="Last refresh" value={payload ? new Date(payload.generatedAt).toLocaleTimeString() : '--'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="relative rounded-lg border border-gray-200 bg-white p-2">
          <div ref={mapElRef} className="h-[60vh] min-h-[380px] w-full rounded-md" />
          <div className="absolute right-4 top-4 z-[500] flex gap-2">
            {follow && selectedId && (
              <span className="rounded-md bg-gray-900/85 px-2.5 py-1.5 text-xs font-medium text-white shadow">
                Following
              </span>
            )}
            <button
              type="button"
              onClick={fitAll}
              className="rounded-md bg-white px-2.5 py-1.5 text-xs font-medium text-gray-800 shadow hover:bg-gray-50"
            >
              Show everyone
            </button>
          </div>
        </div>

        <section className="rounded-lg border border-gray-200 bg-white lg:max-h-[calc(60vh+16px)] lg:overflow-y-auto">
          <div className="sticky top-0 border-b border-gray-200 bg-white px-4 py-3">
            <h2 className="text-sm font-semibold text-gray-900">Agents</h2>
            <p className="text-xs text-gray-500">Tap an agent to follow them on the map.</p>
          </div>
          <ul className="divide-y divide-gray-100">
            {listed.map((vehicle) => {
              const state = liveStateFor(vehicle.latestPingAt, vehicle.latest.speedKmph, now);
              const style = STATE_STYLE[state];
              const selected = vehicle.user.id === selectedId;
              return (
                <li key={vehicle.user.id}>
                  <button
                    type="button"
                    onClick={() => focusAgent(vehicle)}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 ${selected ? 'bg-gray-100' : ''}`}
                  >
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                      style={{ background: state === 'offline' || state === 'idle' ? '#9ca3af' : jobColor(vehicle) }}
                    >
                      {initials(vehicle.user.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-gray-900">{vehicle.user.name}</span>
                      <span className="block truncate text-xs text-gray-500">
                        {jobLabel(vehicle)}
                        {vehicle.latest.routeName ? ` · ${vehicle.latest.routeName}` : ''}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className={`flex items-center justify-end gap-1.5 text-xs font-medium ${style.text}`}>
                        <span className={`h-2 w-2 rounded-full ${style.dot}`} />
                        {style.label}
                      </span>
                      <span className="block text-xs text-gray-500">
                        {state === 'moving' ? `${Math.round(vehicle.latest.speedKmph ?? 0)} km/h · ` : ''}
                        {formatAgo(vehicle.latestPingAt, now)}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
            {listed.length === 0 && !isLoading && (
              <li className="px-4 py-8 text-center text-sm text-gray-500">
                No agent has shared their location in this time. Agents appear here once they open the app
                and are <strong>On duty</strong>.
              </li>
            )}
          </ul>
        </section>
      </div>

      {mapError && <p className="text-sm text-red-600">{mapError}</p>}
      {error && <p className="text-sm text-red-600">Failed to load live GPS data.</p>}
      {payload?.trackingReady === false && (
        <p className="text-sm text-amber-700">GPS tracking isn't set up in the database yet.</p>
      )}
      {isLoading && <p className="text-sm text-gray-500">Loading live GPS data...</p>}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-gray-900">{value}</p>
    </div>
  );
}
