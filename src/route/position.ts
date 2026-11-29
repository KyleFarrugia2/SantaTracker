import { DELIVERY_MS, type Schedule } from './schedule';

/**
 * prelaunch  – before the North Pole departure; held at the first entry.
 * delivering – parked at a stop for its delivery time (arrival .. departure).
 * flying     – between one stop's departure and the next stop's arrival.
 * complete   – Santa has landed back at the North Pole (the final `home` entry).
 */
export type Phase = 'prelaunch' | 'delivering' | 'flying' | 'complete';

export interface SantaState {
  phase: Phase;
  time: number;
  lat: number;
  /** Unwrapped longitude (continuous along the route, may exceed ±180). */
  ulon: number;
  /** Stop Santa is at (delivering) or most recently left (flying); null before launch. */
  lastIndex: number | null;
  /** Stop Santa is heading to next, or null after the final arrival. */
  nextIndex: number | null;
  /** 0..1 progress along the current flight leg (0 while delivering). */
  legProgress: number;
  /** When the current delivery ends (delivering only). */
  departsAt: number | null;
  /** When Santa reaches `nextIndex` (null once there is no next stop). */
  nextArrival: number | null;
  /** Running total of presents delivered; climbs during each 30 s delivery. */
  presentsDelivered: number;
}

const D2R = Math.PI / 180;
const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * D2R) / 2));
const invMercY = (y: number) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / D2R;

/** Point a fraction `f` along the straight (Web Mercator) line between two stops. */
export function lerpMercator(lat1: number, lon1: number, lat2: number, lon2: number, f: number) {
  return { lat: invMercY(mercY(lat1) + (mercY(lat2) - mercY(lat1)) * f), lon: lon1 + (lon2 - lon1) * f };
}

/** Index of the last stop with arrival <= t (binary search), or -1. */
export function lastStopIndex(schedule: Schedule, t: number): number {
  const s = schedule.stops;
  let lo = 0;
  let hi = s.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid].utc <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** Santa's position is a pure function of time: same time in, same position out. */
export function santaStateAt(schedule: Schedule, t: number): SantaState {
  const s = schedule.stops;
  const first = s[0];
  const last = s[s.length - 1];
  if (t < schedule.start) {
    return { phase: 'prelaunch', time: t, lat: first.lat, ulon: first.ulon, lastIndex: null, nextIndex: 0, legProgress: 0, departsAt: null, nextArrival: first.utc, presentsDelivered: 0 };
  }
  if (t >= schedule.end) {
    return { phase: 'complete', time: t, lat: last.lat, ulon: last.ulon, lastIndex: s.length - 1, nextIndex: null, legProgress: 1, departsAt: null, nextArrival: null, presentsDelivered: schedule.totalPresents };
  }
  const i = lastStopIndex(schedule, t);
  const a = s[i];
  const b = s[i + 1] as (typeof s)[number] | undefined;
  if (t < a.depart || !b) {
    const done = Math.min(1, (t - a.utc) / DELIVERY_MS);
    const presentsDelivered = a.presentsBefore + Math.floor(a.presents * done);
    return { phase: 'delivering', time: t, lat: a.lat, ulon: a.ulon, lastIndex: i, nextIndex: b ? i + 1 : null, legProgress: 0, departsAt: a.depart, nextArrival: b?.utc ?? null, presentsDelivered };
  }
  const f = (t - a.depart) / (b.utc - a.depart);
  const p = lerpMercator(a.lat, a.ulon, b.lat, b.ulon, f);
  return { phase: 'flying', time: t, lat: p.lat, ulon: p.lon, lastIndex: i, nextIndex: i + 1, legProgress: f, departsAt: null, nextArrival: b.utc, presentsDelivered: a.presentsBefore + a.presents };
}

/** Shift an unwrapped longitude by whole worlds so it sits nearest `refLon`. */
export function nearestCopy(ulon: number, refLon: number): number {
  return ulon + Math.round((refLon - ulon) / 360) * 360;
}
