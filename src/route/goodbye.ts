/**
 * After every present is delivered and Santa is home, he waits until 26 December,
 * then spends that whole day on one continuous lap around the world and returns home.
 * No country stops. No present drops — Christmas deliveries are already over.
 *
 * The lap is a real-looking flight, not a line along a parallel: it heads east over
 * famous cities on every continent (great-circle legs, corners rounded off), so it
 * swings north and south the way a real round-the-world flight would.
 */
import { ROUTE_CONFIG } from '../data/route-config';
import { distanceKm, slerp, unwrapNear, type LatLon } from './geo';
import type { Schedule, Stop } from './schedule';
import { formatUtc, offsetMinutes, zonedToUtc } from './time';

export const GOODBYE = {
  day: 26,
  /** Lift off at the start of Dec 26 (Paris). */
  hour: 0,
  minute: 0,
  /** Back at the North Pole at the end of Dec 26. */
  endHour: 23,
  endMinute: 59,
  timeZone: 'Europe/Paris',
  /** Pole → lap and lap → pole each take this long; the rest of the day is the lap. */
  poleLegMinutes: 40,
  /** Spacing of the points along the lap (great circles between landmarks, then smoothed). */
  sampleKm: 100,
  /**
   * Smoothing passes (each point moves toward the average of its neighbours). More passes
   * give wider, gentler turns: 60 rounds each corner over roughly 1,000 km, like a real
   * aircraft banking, while still passing close to every landmark.
   */
  smoothPasses: 60,
  /** A lap point is labelled "Over <city>" when it is this close to a landmark. */
  overKm: 900,
} as const;

/**
 * The flyover: eastward, starting and finishing over London (the last entry is the
 * first one again, 360° further east). Longitudes are unwrapped so they only grow.
 */
export const GOODBYE_LANDMARKS: readonly { city: string; country: string; lat: number; lon: number }[] = [
  { city: 'London', country: 'United Kingdom', lat: 51.51, lon: -0.13 },
  { city: 'Rome', country: 'Italy', lat: 41.9, lon: 12.5 },
  { city: 'Cairo', country: 'Egypt', lat: 30.04, lon: 31.24 },
  { city: 'Nairobi', country: 'Kenya', lat: -1.29, lon: 36.82 },
  { city: 'Dubai', country: 'United Arab Emirates', lat: 25.2, lon: 55.27 },
  { city: 'Delhi', country: 'India', lat: 28.61, lon: 77.21 },
  { city: 'Bangkok', country: 'Thailand', lat: 13.76, lon: 100.5 },
  { city: 'Beijing', country: 'China', lat: 39.9, lon: 116.41 },
  { city: 'Tokyo', country: 'Japan', lat: 35.68, lon: 139.69 },
  { city: 'Sydney', country: 'Australia', lat: -33.87, lon: 151.21 },
  { city: 'Auckland', country: 'New Zealand', lat: -36.85, lon: 174.76 },
  { city: 'Honolulu', country: 'United States', lat: 21.31, lon: 202.14 },
  { city: 'San Francisco', country: 'United States', lat: 37.77, lon: 237.58 },
  { city: 'Mexico City', country: 'Mexico', lat: 19.43, lon: 260.87 },
  { city: 'New York', country: 'United States', lat: 40.71, lon: 285.99 },
  { city: 'Rio de Janeiro', country: 'Brazil', lat: -22.91, lon: 316.83 },
  { city: 'London', country: 'United Kingdom', lat: 51.51, lon: 359.87 },
];

/**
 * The lap as a smooth eastward path (lat, unwrapped lon): great circles between the
 * landmarks, sampled every ~100 km, then smoothed so turns are wide curves (ends kept).
 */
export function goodbyeLapPath(): LatLon[] {
  let pts: LatLon[] = [{ lat: GOODBYE_LANDMARKS[0]!.lat, lon: GOODBYE_LANDMARKS[0]!.lon }];
  for (let i = 1; i < GOODBYE_LANDMARKS.length; i++) {
    const a = GOODBYE_LANDMARKS[i - 1]!;
    const b = GOODBYE_LANDMARKS[i]!;
    const n = Math.max(2, Math.ceil(distanceKm(a, b) / GOODBYE.sampleKm));
    for (let j = 1; j <= n; j++) {
      const p = slerp(a, b, j / n);
      pts.push({ lat: p.lat, lon: unwrapNear(p.lon, pts[pts.length - 1]!.lon) });
    }
  }
  for (let pass = 0; pass < GOODBYE.smoothPasses; pass++) {
    pts = pts.map((p, i) => {
      if (i === 0 || i === pts.length - 1) return p;
      const a = pts[i - 1]!;
      const b = pts[i + 1]!;
      return { lat: 0.25 * a.lat + 0.5 * p.lat + 0.25 * b.lat, lon: 0.25 * a.lon + 0.5 * p.lon + 0.25 * b.lon };
    });
  }
  return pts;
}

/** "Over Tokyo" near a landmark, otherwise a general label. */
function lapLabel(p: LatLon): { city: string; country: string } {
  let best: (typeof GOODBYE_LANDMARKS)[number] | null = null;
  let bestKm: number = GOODBYE.overKm;
  for (const l of GOODBYE_LANDMARKS) {
    const km = distanceKm(p, l);
    if (km < bestKm) {
      bestKm = km;
      best = l;
    }
  }
  // No country: the board must not show a country summary during the goodbye lap.
  return { city: best ? `Over ${best.city}` : 'Around the world', country: '' };
}

export function isGoodbyeWaypoint(s: { id?: string; area?: string; role?: string }): boolean {
  if (s.role === 'home' || s.id === 'north-pole-rest') return false;
  return !!s.id?.startsWith('goodbye-') || s.area === 'Goodbye lap';
}

/** Legs onto/off the ring — flown, but never drawn as trail ink. */
export function isGoodbyeNoInkLeg(a: Stop, b: Stop): boolean {
  if (a.id === 'north-pole-rest') return true;
  if (b.role === 'home' && a.area === 'Goodbye lap') return true;
  return false;
}

function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

type Wp = {
  id: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  timeZone: string;
  role: Stop['role'];
  area?: string;
};

/**
 * Extend a Christmas delivery schedule with a Dec 26 world goodbye run.
 * Rest at the pole → one continuous eastward ring lasting the whole day → home.
 */
export function withGoodbyeRun(schedule: Schedule): Schedule {
  if (schedule.mode !== 'christmas' || schedule.goodbyeFromIndex != null) return schedule;

  const origin = ROUTE_CONFIG.origin;
  const stops = schedule.stops.map((s) => ({ ...s }));
  const rest = stops[stops.length - 1];
  if (rest.role !== 'home') return schedule;

  const goodbyeStart = zonedToUtc(schedule.year, 12, GOODBYE.day, GOODBYE.hour, GOODBYE.minute, GOODBYE.timeZone);
  const goodbyeEnd = zonedToUtc(schedule.year, 12, GOODBYE.day, GOODBYE.endHour, GOODBYE.endMinute, GOODBYE.timeZone);
  const poleLon = wrapLon(origin.lon);
  const poleLegMs = GOODBYE.poleLegMinutes * 60_000;
  const dayMs = Math.max(poleLegMs * 3, goodbyeEnd - goodbyeStart);
  const lapMs = Math.max(60_000, dayMs - poleLegMs * 2);

  // Freeze the Christmas delivery finish time before we append the Dec 26 lap.
  const deliveryEnd = rest.utc;

  rest.role = 'regional';
  rest.id = 'north-pole-rest';
  rest.city = origin.city;
  rest.country = origin.country;
  rest.lat = origin.lat;
  rest.lon = poleLon;
  rest.ulon = poleLon;
  rest.deliveryMs = 0;
  rest.deliverySeconds = 0;
  rest.depart = rest.utc;
  rest.served = 0;

  const goodbyeFromIndex = stops.length;
  const path = goodbyeLapPath();
  const legKm = path.map((p, i) => (i === 0 ? 0 : distanceKm(path[i - 1]!, p)));
  const lapKm = legKm.reduce((sum, k) => sum + k, 0);
  // Continue the unwrapped longitude from the pole stop (whole turns only).
  const shift = unwrapNear(path[0]!.lon, poleLon) - path[0]!.lon;

  // Pole → first lap point (40 min, not inked), the lap at a steady speed, then home.
  const extra: (Wp & { flightMs: number; flightKm: number })[] = [];
  let lapCum = 0;
  let lapPrevMs = 0;
  path.forEach((p, i) => {
    lapCum += legKm[i]!;
    const atMs = Math.round((lapMs * lapCum) / lapKm);
    const label = lapLabel(p);
    extra.push({
      id: i === 0 ? 'goodbye-lap-start' : i === path.length - 1 ? 'goodbye-lap-end' : `goodbye-lap-${i}`,
      city: label.city,
      country: label.country,
      lat: p.lat,
      lon: p.lon + shift,
      timeZone: origin.timeZone,
      role: 'regional',
      area: 'Goodbye lap',
      flightMs: i === 0 ? poleLegMs : atMs - lapPrevMs,
      flightKm: Math.round((i === 0 ? (90 - p.lat) * (Math.PI / 180) * 6371 : legKm[i]!) * 10) / 10,
    });
    lapPrevMs = atMs;
  });
  const last = extra[extra.length - 1]!;
  extra.push({
    id: 'north-pole-home',
    city: origin.city,
    country: origin.country,
    lat: origin.lat,
    lon: unwrapNear(poleLon, last.lon),
    timeZone: origin.timeZone,
    role: 'home',
    flightMs: poleLegMs,
    flightKm: Math.round((90 - last.lat) * (Math.PI / 180) * 6371),
  });

  let ready = Math.max(rest.depart, goodbyeStart);
  for (const w of extra) {
    const ulon = w.lon;
    const { flightMs, flightKm } = w;
    const takeoff = ready;
    const utc = takeoff + flightMs;
    stops.push({
      index: stops.length,
      id: w.id,
      city: w.city,
      country: w.country,
      role: w.role,
      area: w.area,
      lat: w.lat,
      lon: ulon,
      timeZone: w.timeZone,
      utcOffset: offsetMinutes(utc, w.timeZone),
      takeoff,
      utc,
      depart: utc,
      flightMs,
      deliveryMs: 0,
      flightKm,
      flightSeconds: Math.round(flightMs / 1000),
      deliverySeconds: 0,
      served: 0,
      presentsBefore: schedule.totalPresents,
      ulon,
      national: null,
      local: null,
      localArrival: formatUtc(utc).slice(-8),
      minutesFromTarget: 0,
      inWindow: true,
    });
    ready = utc;
  }

  return {
    ...schedule,
    stops,
    end: stops[stops.length - 1]!.utc,
    deliveryEnd,
    goodbyeFromIndex,
    report: {
      ...schedule.report,
      totalFlightKm: stops.reduce((n, s) => n + s.flightKm, 0),
      lastDeparture: new Date(stops[stops.length - 1]!.utc).toISOString(),
    },
  };
}

/** End of the Christmas Eve delivery run (home at the pole), ignoring any Dec 26 goodbye. */
export function deliveryEndOf(schedule: Schedule): number {
  return schedule.deliveryEnd ?? (schedule.goodbyeFromIndex != null ? schedule.stops[schedule.goodbyeFromIndex - 1]!.utc : schedule.end);
}

export function isGoodbyePhase(schedule: Schedule, stateLastIndex: number | null): boolean {
  return schedule.goodbyeFromIndex != null && stateLastIndex != null && stateLastIndex >= schedule.goodbyeFromIndex - 1;
}
