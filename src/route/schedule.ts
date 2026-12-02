import { COUNTRIES } from '../data/countries';
import { distanceKm, unwrapNear } from './geo';
import type { RouteEvent, RouteFile } from './plan';
import { localParts } from './time';

/**
 * Runtime schedule, built from a generated route file (src/data/routes/route-<year>.json).
 * Every timestamp is a UTC instant (ms). Index 0 is the North Pole launch, the last entry
 * is the landing back home; everything between is a delivery stop. The 2D map, the 3D
 * globe, the flight board and the dev slider all read this one object.
 */
export interface Stop extends Omit<RouteEvent, 'takeoff' | 'arrival' | 'departure'> {
  /** Leaves the previous stop for this one. */
  takeoff: number;
  /** Arrives here. */
  utc: number;
  /** Delivery finished; Santa may wait here until the next takeoff. */
  depart: number;
  flightMs: number;
  deliveryMs: number;
  /** Presents delivered before this stop. */
  presentsBefore: number;
  /** Longitude unwrapped along the route (continuous across the date line). */
  ulon: number;
}

export type ScheduleMode = 'christmas' | 'practice';

export interface Schedule {
  year: number;
  /** Christmas Eve delivery, or a December night practice run. */
  mode: ScheduleMode;
  /** Short label for practice nights (shown on the flight board). */
  practiceLabel?: string;
  /** Which of the five practice circuits (0..4). */
  practiceRouteIndex?: number;
  /** Index of the first Dec 26 goodbye waypoint (Christmas schedules only). */
  goodbyeFromIndex?: number;
  /**
   * When Christmas deliveries are done and Santa is home (before any Dec 26 goodbye).
   * Same as `end` when there is no goodbye segment.
   */
  deliveryEnd?: number;
  stops: Stop[];
  /** North Pole takeoff and landing back home. */
  start: number;
  end: number;
  cruiseKmh: number;
  /** Delivery stops only (not origin / home). */
  deliveryStops: number;
  coveredCountries: number;
  totalCountries: number;
  territories: number;
  totalPresents: number;
  report: RouteFile['report'];
  dropped: RouteFile['dropped'];
  errors: string[];
}

const routeLoaders = import.meta.glob<RouteFile>('../data/routes/route-*.json', { import: 'default' });

/** Years that have a generated route file. */
export const ROUTE_YEARS: number[] = Object.keys(routeLoaders)
  .map((p) => Number(/route-(\d{4})\.json$/.exec(p)![1]))
  .sort((a, b) => a - b);

/** Fetch a year's route (each year is its own chunk). Falls back to the nearest generated year. */
export async function loadRoute(year: number): Promise<RouteFile> {
  const pick = ROUTE_YEARS.includes(year)
    ? year
    : ROUTE_YEARS.reduce((a, b) => (Math.abs(b - year) < Math.abs(a - year) ? b : a));
  return routeLoaders[`../data/routes/route-${pick}.json`]();
}

export function buildSchedule(route: RouteFile): Schedule {
  const stops: Stop[] = [];
  let presents = 0;
  let prevUlon = route.events[0].lon;
  for (const e of route.events) {
    const { takeoff, arrival, departure, ...rest } = e;
    const ulon = stops.length ? unwrapNear(e.lon, prevUlon) : e.lon;
    prevUlon = ulon;
    stops.push({
      ...rest,
      takeoff: Date.parse(takeoff),
      utc: Date.parse(arrival),
      depart: Date.parse(departure),
      flightMs: Math.round(e.flightSeconds * 1000),
      deliveryMs: Math.round(e.deliverySeconds * 1000),
      presentsBefore: presents,
      ulon,
    });
    presents += e.served;
  }
  const drops = stops.filter((s) => s.role !== 'origin' && s.role !== 'home');
  const covered = new Set(drops.filter((s) => s.role !== 'territory').map((s) => s.country));
  return {
    year: route.year,
    mode: 'christmas',
    stops,
    start: stops[0].takeoff,
    end: stops[stops.length - 1].utc,
    cruiseKmh: route.config.cruiseKmh,
    deliveryStops: drops.length,
    coveredCountries: COUNTRIES.filter((c) => covered.has(c)).length,
    totalCountries: COUNTRIES.length,
    territories: new Set(drops.filter((s) => s.role === 'territory').map((s) => s.country)).size,
    totalPresents: presents,
    report: route.report,
    dropped: route.dropped,
    errors: validateSchedule(stops, route),
  };
}

/** Coverage, timeline order, flight durations and delivery windows. Returns readable errors. */
export function validateSchedule(stops: Stop[], route: RouteFile): string[] {
  const errors: string[] = [];
  const year = route.year;
  const label = (s: Stop) => `#${s.index} ${s.city}, ${s.country}`;
  if (stops[0]?.role !== 'origin') errors.push('Route must start at the North Pole');
  if (stops[stops.length - 1]?.role !== 'home') errors.push('Route must end back at the North Pole');

  const mains = new Map<string, number>();
  stops.forEach((s, k) => {
    if (k > 0) {
      const p = stops[k - 1];
      if (s.takeoff < p.depart) errors.push(`${label(s)}: takes off before the delivery at ${p.city} is finished`);
      if (s.utc - s.takeoff !== s.flightMs) errors.push(`${label(s)}: arrival does not match takeoff + flight time`);
      const km = distanceKm(p, s);
      const expected = Math.round((km / route.config.cruiseKmh) * 3600) * 1000;
      // Cruising speed is the top speed: flights may be slower (paced), never faster.
      if (s.flightMs < expected - 1000)
        errors.push(`${label(s)}: flight ${s.flightMs / 1000}s is faster than ${km.toFixed(0)} km at ${route.config.cruiseKmh} km/h`);
      if (Math.abs(s.ulon - p.ulon) > 180) errors.push(`${label(s)}: leg goes the long way round`);
    }
    if (s.depart - s.utc !== s.deliveryMs) errors.push(`${label(s)}: delivery time mismatch`);
    if (s.role === 'origin' || s.role === 'home') return;
    const l = localParts(s.utc, s.timeZone);
    const mins = l.hour * 60 + l.minute + l.second / 60;
    const onEve = l.year === year && l.month === 12 && l.day === 24 && mins >= 22 * 60 + 45;
    const atMidnight = l.year === year && l.month === 12 && l.day === 25 && mins === 0;
    if (!onEve && !atMidnight)
      errors.push(`${label(s)}: arrives ${l.month}/${l.day} ${l.hour}:${String(l.minute).padStart(2, '0')} local, outside 22:45–00:00`);
    if (s.role === 'main') mains.set(s.country, (mains.get(s.country) ?? 0) + 1);
  });
  for (const [c, n] of mains) if (n > 1) errors.push(`${c} has ${n} main stops`);
  for (const c of COUNTRIES) if (!mains.has(c)) errors.push(`${c} has no main stop`);
  return errors;
}
