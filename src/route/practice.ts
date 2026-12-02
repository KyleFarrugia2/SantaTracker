/**
 * December practice runs: every other night Santa takes the sleigh out over the
 * high north for a six-hour test flight. Five named circuits rotate run-after-run.
 */
import { CATALOG, type CatalogStop } from '../data/catalog';
import { ROUTE_CONFIG } from '../data/route-config';
import { distanceKm, unwrapNear } from './geo';
import type { Schedule, Stop } from './schedule';
import { formatUtc, offsetMinutes, zonedToUtc } from './time';

/** Night practice: map unlocks 5h early, launch 22:00, home by 04:00 CET. Last night Dec 19. */
export const PRACTICE = {
  days: [1, 3, 5, 7, 9, 11, 13, 15, 17, 19] as const,
  startHour: 22,
  startMinute: 0,
  durationHours: 6,
  /** Visitors can open the map this many hours before take-off. */
  unlockHoursBefore: 5,
  cruiseKmh: 2_400,
  checkSeconds: 90,
  timeZone: 'Europe/Paris',
} as const;

export interface PracticeWindow {
  year: number;
  day: number;
  /** 0..4 which of the five circuits this night flies. */
  routeIndex: number;
  /** When the map unlocks for everyone (launch minus unlockHoursBefore). */
  unlockAt: number;
  /** Practice take-off (22:00 CET). */
  opensAt: number;
  closesAt: number;
}

export interface PracticeRouteDef {
  id: string;
  name: string;
  blurb: string;
  stopIds: readonly string[];
}

type Waypoint = {
  id: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  timeZone: string;
  role: Stop['role'];
};

const byId = new Map(CATALOG.map((s) => [s.id, s]));

/** Five northern circuits; practice nights cycle through these in order. */
export const PRACTICE_ROUTES: readonly PracticeRouteDef[] = [
  {
    id: 'pole-loop',
    name: 'North Pole loop',
    blurb: 'Tight hops around Svalbard and Lapland.',
    stopIds: ['longyearbyen', 'troms', 'murmansk', 'kiruna', 'rovaniemi'],
  },
  {
    id: 'atlantic-arc',
    name: 'Atlantic arc',
    blurb: 'Greenland and Iceland out to the Faroes.',
    stopIds: ['nuuk', 'iqaluit', 'reykjavik', 'torshavn', 'troms', 'oslo'],
  },
  {
    id: 'alaska-canada',
    name: 'Alaska–Canada run',
    blurb: 'Utqiaġvik down through the Yukon and Northwest Territories.',
    stopIds: ['utqiagvik', 'fairbanks', 'anchorage', 'whitehorse', 'yellowknife', 'iqaluit'],
  },
  {
    id: 'siberia-bering',
    name: 'Siberia–Bering test',
    blurb: 'Anadyr to Nome across the Bering Strait and back west.',
    stopIds: ['anadyr', 'nome', 'fairbanks', 'yakutsk', 'murmansk', 'helsinki'],
  },
  {
    id: 'wide-arctic',
    name: 'Wide Arctic circuit',
    blurb: 'Full high-north ring for a long stress test.',
    stopIds: ['utqiagvik', 'fairbanks', 'yellowknife', 'iqaluit', 'nuuk', 'reykjavik', 'troms', 'murmansk', 'yakutsk', 'anadyr', 'nome'],
  },
] as const;

function catalogStop(id: string): CatalogStop {
  const s = byId.get(id);
  if (!s) throw new Error(`Practice waypoint missing from catalog: ${id}`);
  return s;
}

function circuitStops(def: PracticeRouteDef): CatalogStop[] {
  return def.stopIds.map(catalogStop);
}

function flightMsBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }, cruiseKmh: number): number {
  return Math.round((distanceKm(a, b) / cruiseKmh) * 3600) * 1000;
}

export function practiceRouteIndexForDay(day: number): number {
  const i = PRACTICE.days.indexOf(day as (typeof PRACTICE.days)[number]);
  return i < 0 ? 0 : i % PRACTICE_ROUTES.length;
}

/** Human-readable destination for a practice night (lock screen / board). */
export function practiceDestination(routeIndex: number): { name: string; where: string } {
  const route = PRACTICE_ROUTES[((routeIndex % PRACTICE_ROUTES.length) + PRACTICE_ROUTES.length) % PRACTICE_ROUTES.length]!;
  const cities = route.stopIds.map((id) => byId.get(id)?.city ?? id);
  const where = cities.length <= 3 ? cities.join(', ') : `${cities.slice(0, 3).join(', ')}…`;
  return { name: route.name, where };
}

/** All practice nights for a Christmas year (Dec of that year). */
export function practiceWindows(year: number): PracticeWindow[] {
  return PRACTICE.days.map((day) => {
    const opensAt = zonedToUtc(year, 12, day, PRACTICE.startHour, PRACTICE.startMinute, PRACTICE.timeZone);
    return {
      year,
      day,
      routeIndex: practiceRouteIndexForDay(day),
      unlockAt: opensAt - PRACTICE.unlockHoursBefore * 3_600_000,
      opensAt,
      closesAt: opensAt + PRACTICE.durationHours * 3_600_000,
    };
  });
}

/** True from map unlock (5h before launch) through landing. */
export function practiceWindowAt(now: number, year: number): PracticeWindow | null {
  for (const w of practiceWindows(year)) {
    if (now >= w.unlockAt && now < w.closesAt) return w;
  }
  return null;
}

export function nextPracticeWindow(now: number, year: number): PracticeWindow | null {
  for (const w of practiceWindows(year)) {
    if (w.closesAt > now) return w;
  }
  return null;
}

/** One entry on the admin season timeline (practice nights → Christmas → goodbye). */
export interface SeasonRun {
  id: string;
  kind: 'practice' | 'christmas' | 'goodbye';
  label: string;
  detail: string;
  day?: number;
  routeIndex?: number;
  unlockAt: number;
  launchAt: number;
  endAt: number;
}

/** Every practice night for the year (Christmas / goodbye filled in by the caller). */
export function practiceSeasonRuns(year: number): SeasonRun[] {
  return practiceWindows(year).map((w) => {
    const route = PRACTICE_ROUTES[w.routeIndex]!;
    return {
      id: `practice-${w.day}`,
      kind: 'practice' as const,
      label: `Dec ${w.day} · ${route.name}`,
      detail: `Map ${formatUtc(w.unlockAt)} UTC · lift-off ${formatUtc(w.opensAt)} UTC · ${PRACTICE.durationHours}h`,
      day: w.day,
      routeIndex: w.routeIndex,
      unlockAt: w.unlockAt,
      launchAt: w.opensAt,
      endAt: w.closesAt,
    };
  });
}

/** Build a schedule for a practice night (or a forced route index for admin preview). */
export function buildPracticeSchedule(window: PracticeWindow, routeIndex = window.routeIndex): Schedule {
  const def = PRACTICE_ROUTES[((routeIndex % PRACTICE_ROUTES.length) + PRACTICE_ROUTES.length) % PRACTICE_ROUTES.length]!;
  const circuit = circuitStops(def);
  const origin = ROUTE_CONFIG.origin;
  const cruise = PRACTICE.cruiseKmh;
  const checkMs = PRACTICE.checkSeconds * 1000;

  const pole = (id: string, role: 'origin' | 'home'): Waypoint => ({
    id,
    city: origin.city,
    country: origin.country,
    lat: origin.lat,
    lon: origin.lon,
    timeZone: origin.timeZone,
    role,
  });

  const waypoints: Waypoint[] = [pole('north-pole', 'origin')];
  let cursor = window.opensAt;
  let prev: Waypoint = waypoints[0];
  for (let n = 0; n < circuit.length * 8; n++) {
    const stop = circuit[n % circuit.length];
    const hop = flightMsBetween(prev, stop, cruise);
    const arrive = cursor + hop;
    if (arrive + checkMs + flightMsBetween(stop, origin, cruise) > window.closesAt) break;
    const wp: Waypoint = {
      id: `${stop.id}-p${Math.floor(n / circuit.length)}`,
      city: stop.city,
      country: stop.country,
      lat: stop.lat,
      lon: stop.lon,
      timeZone: stop.timeZone,
      role: 'regional',
    };
    waypoints.push(wp);
    cursor = arrive + checkMs;
    prev = wp;
  }
  waypoints.push(pole('north-pole-home', 'home'));
  return toSchedule(window, waypoints, cruise, checkMs, def, routeIndex);
}

/** Synthetic window used by the admin practice preview buttons. */
export function previewPracticeWindow(year: number, routeIndex: number, now = Date.now()): PracticeWindow {
  const opensAt = now;
  return {
    year,
    day: PRACTICE.days[routeIndex % PRACTICE.days.length]!,
    routeIndex,
    unlockAt: opensAt,
    opensAt,
    closesAt: opensAt + PRACTICE.durationHours * 3_600_000,
  };
}

function toSchedule(
  window: PracticeWindow,
  waypoints: Waypoint[],
  cruise: number,
  checkMs: number,
  def: PracticeRouteDef,
  routeIndex: number,
): Schedule {
  const stops: Stop[] = [];
  let ready = window.opensAt;
  let prevUlon = waypoints[0].lon;

  // Pace the night: spread any spare time over every flight (slower cruising) instead of
  // parking at the last stop, so Santa is always on the move and lands exactly at the end.
  const kms = waypoints.map((w, i) => (i === 0 ? 0 : distanceKm(waypoints[i - 1]!, w)));
  const checks = waypoints.filter((w) => w.role !== 'origin' && w.role !== 'home').length * checkMs;
  const flyMs = kms.reduce((sum, km) => sum + (km / cruise) * 3_600_000, 0);
  const stretch = flyMs > 0 ? Math.max(1, (window.closesAt - window.opensAt - checks) / flyMs) : 1;

  for (let i = 0; i < waypoints.length; i++) {
    const w = waypoints[i];
    const flightKm = kms[i]!;
    const flightMs = i === 0 ? 0 : Math.round(((flightKm / cruise) * 3600 * stretch)) * 1000;
    const takeoff = i === 0 ? window.opensAt : ready;
    const utc = i === 0 ? window.opensAt : takeoff + flightMs;
    const deliveryMs = w.role === 'origin' || w.role === 'home' ? 0 : checkMs;
    const depart = utc + deliveryMs;
    const ulon = i === 0 ? w.lon : unwrapNear(w.lon, prevUlon);
    prevUlon = ulon;
    stops.push({
      index: i,
      id: w.id,
      city: w.city,
      country: w.country,
      role: w.role,
      lat: w.lat,
      lon: w.lon,
      timeZone: w.timeZone,
      utcOffset: offsetMinutes(utc, w.timeZone),
      takeoff,
      utc,
      depart,
      flightMs,
      deliveryMs,
      flightKm,
      flightSeconds: Math.round(flightMs / 1000),
      deliverySeconds: Math.round(deliveryMs / 1000),
      served: 0,
      presentsBefore: 0,
      ulon,
      national: null,
      local: null,
      localArrival: formatUtc(utc).slice(-8),
      minutesFromTarget: 0,
      inWindow: true,
    });
    ready = depart;
  }

  // Whole-second rounding can leave a few seconds: absorb them in the flight home.
  const home = stops[stops.length - 1];
  if (stops.length >= 2 && home.utc !== window.closesAt && home.flightMs + (window.closesAt - home.utc) > 0) {
    home.flightMs += window.closesAt - home.utc;
    home.flightSeconds = Math.round(home.flightMs / 1000);
    home.utc = window.closesAt;
    home.depart = window.closesAt;
  }

  return {
    year: window.year,
    mode: 'practice',
    practiceLabel: def.name,
    practiceRouteIndex: routeIndex,
    stops,
    start: window.opensAt,
    end: stops[stops.length - 1].utc,
    cruiseKmh: cruise,
    deliveryStops: stops.filter((s) => s.role !== 'origin' && s.role !== 'home').length,
    coveredCountries: 0,
    totalCountries: 0,
    territories: 0,
    totalPresents: 0,
    report: {
      stops: stops.length,
      inWindow: stops.length,
      withinNearTarget: 0,
      nearTargetMinutes: 0,
      misses: [],
      countriesCovered: 0,
      territories: 0,
      totalServed: 0,
      worldTotal: 0,
      totalFlightKm: stops.reduce((n, s) => n + s.flightKm, 0),
      firstArrival: new Date(window.opensAt).toISOString(),
      lastDeparture: new Date(stops[stops.length - 1].utc).toISOString(),
    },
    dropped: [],
    errors: [],
  };
}
