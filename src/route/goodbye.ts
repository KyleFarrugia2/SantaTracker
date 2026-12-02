/**
 * After every present is delivered and Santa is home, he waits until 26 December,
 * flies once around the world (no country stops), then skywrites “Merry Christmas”
 * with his trail before landing for the year.
 */
import { ROUTE_CONFIG } from '../data/route-config';
import { distanceKm, unwrapNear } from './geo';
import type { Schedule, Stop } from './schedule';
import { merryChristmasTrail, worldLapTrail } from './skywrite';
import { formatUtc, offsetMinutes, zonedToUtc } from './time';

export const GOODBYE = {
  /** Launch of the farewell lap (CET). */
  day: 26,
  hour: 12,
  minute: 0,
  timeZone: 'Europe/Paris',
  /** Fast circumnavigation. */
  lapCruiseKmh: 32_000,
  /** Slower so the skywrite can be followed. */
  writeCruiseKmh: 12_000,
  /** Latitude of the world lap (open ocean band — not a city tour). */
  lapLat: 12,
} as const;

export type GoodbyeArea = 'Goodbye lap' | 'Merry Christmas' | 'Goodbye run';

export function isGoodbyeWaypoint(s: { id?: string; area?: string; role?: string }): boolean {
  if (s.role === 'home' || s.id === 'north-pole-rest') return false;
  return (
    !!s.id?.startsWith('goodbye-') ||
    s.area === 'Goodbye lap' ||
    s.area === 'Merry Christmas' ||
    s.area === 'Goodbye run'
  );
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
  cruiseKmh: number;
};

function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/**
 * Extend a Christmas delivery schedule with a Dec 26 world goodbye run.
 * The existing North Pole landing becomes a rest stop; the true final home
 * comes after the farewell lap and skywrite.
 */
export function withGoodbyeRun(schedule: Schedule): Schedule {
  if (schedule.mode !== 'christmas' || schedule.goodbyeFromIndex != null) return schedule;

  const origin = ROUTE_CONFIG.origin;
  const stops = schedule.stops.map((s) => ({ ...s }));
  const rest = stops[stops.length - 1];
  if (rest.role !== 'home') return schedule;

  const goodbyeStart = zonedToUtc(schedule.year, 12, GOODBYE.day, GOODBYE.hour, GOODBYE.minute, GOODBYE.timeZone);

  // Reset pole longitude for the farewell — Christmas unwrap can sit many worlds west
  // (−500°+), which made the goodbye trail draw off-map / look broken.
  const poleLon = wrapLon(origin.lon);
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
  // Drop onto the lap latitude on the pole meridian, then one clear eastward ring.
  const lapStartLon = poleLon;
  const lap = worldLapTrail(lapStartLon, GOODBYE.lapLat, 36);
  const message = merryChristmasTrail();

  const extra: Wp[] = [];
  for (let i = 0; i < lap.length; i++) {
    const p = lap[i]!;
    extra.push({
      id: `goodbye-lap-${i}`,
      city: 'Around the world',
      country: '',
      lat: p.lat,
      lon: p.lon,
      timeZone: origin.timeZone,
      role: 'regional',
      area: 'Goodbye lap',
      cruiseKmh: GOODBYE.lapCruiseKmh,
    });
  }
  for (let i = 0; i < message.length; i++) {
    const p = message[i]!;
    extra.push({
      id: `goodbye-write-${i}`,
      city: 'Merry Christmas',
      country: '',
      lat: p.lat,
      lon: p.lon,
      timeZone: origin.timeZone,
      role: 'regional',
      area: 'Merry Christmas',
      cruiseKmh: GOODBYE.writeCruiseKmh,
    });
  }
  extra.push({
    id: 'north-pole-home',
    city: origin.city,
    country: origin.country,
    lat: origin.lat,
    lon: poleLon,
    timeZone: origin.timeZone,
    role: 'home',
    cruiseKmh: GOODBYE.lapCruiseKmh,
  });

  let ready = Math.max(rest.depart, goodbyeStart);
  let prevUlon = poleLon;

  for (const w of extra) {
    // Keep lon continuous (may exceed ±180) so great-circle slerp flies the eastward
    // lap instead of snapping the short way across the date line.
    const ulon = unwrapNear(w.lon, prevUlon);
    const flightKm = distanceKm({ lat: stops[stops.length - 1]!.lat, lon: prevUlon }, { lat: w.lat, lon: ulon });
    const cruise = w.cruiseKmh;
    const flightMs = Math.max(2_000, Math.round((flightKm / cruise) * 3600) * 1000);
    const takeoff = ready;
    const utc = takeoff + flightMs;
    prevUlon = ulon;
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
    goodbyeFromIndex,
    report: {
      ...schedule.report,
      totalFlightKm: stops.reduce((n, s) => n + s.flightKm, 0),
      lastDeparture: new Date(stops[stops.length - 1]!.utc).toISOString(),
    },
  };
}

/** True while Santa is resting for, or flying, the Dec 26 farewell lap. */
export function isGoodbyePhase(schedule: Schedule, stateLastIndex: number | null): boolean {
  return schedule.goodbyeFromIndex != null && stateLastIndex != null && stateLastIndex >= schedule.goodbyeFromIndex - 1;
}
