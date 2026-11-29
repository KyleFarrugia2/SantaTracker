import { COUNTRIES } from '../data/countries';
import { COUNTRY_POPULATION, PRESENTS_TARGET, TERRITORY_POPULATION } from '../data/populations';
import { ROUTE, type RouteStopInput } from '../data/route';
import { localParts, offsetMinutes, zonedToUtc } from './time';

export interface Stop extends RouteStopInput {
  /** 0-based position in flight order. */
  index: number;
  /** UTC arrival timestamp (ms). */
  utc: number;
  /** UTC departure: arrival + delivery time (the origin departs at its listed time). */
  depart: number;
  /** Presents delivered at this stop (its share of the population). */
  presents: number;
  /** Presents delivered before this stop. */
  presentsBefore: number;
  /** UTC offset at arrival, minutes. */
  offset: number;
  /**
   * Longitude unwrapped so consecutive stops never differ by more than 180°.
   * This is what makes the route take the short way across the date line.
   */
  ulon: number;
  /** The flight back to the North Pole after the last delivery (always the final entry). */
  home?: boolean;
}

export interface Schedule {
  year: number;
  stops: Stop[];
  /** Launch = first entry (North Pole departure), finish = landing back home. Derived, never hard-coded. */
  start: number;
  end: number;
  countryStops: number;
  waypointStops: number;
  /** Countries in the coverage list that have a scheduled stop. */
  coveredCountries: number;
  totalCountries: number;
  /** Presents delivered over the whole trip (PRESENTS_TARGET). */
  totalPresents: number;
  errors: string[];
  /** Non-fatal notes, e.g. a stop whose UTC time sorts it away from its listed position. */
  warnings: string[];
}

/** How long Santa stays at every stop to deliver presents. */
export const DELIVERY_MS = 30_000;

/** Earliest allowed local arrival on Dec 24 (22:30); the window closes at midnight. */
export const WINDOW_START_MIN = 22 * 60 + 30;

/** Flight time from the last delivery back to the North Pole. */
export const RETURN_FLIGHT_MS = 60 * 60_000;

function parseHMS(s: string): [number, number, number] {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (!m) throw new Error(`Bad localArrival "${s}"`);
  return [+m[1], +m[2], +(m[3] ?? 0)];
}

export function unwrapLongitudes(lons: number[]): number[] {
  const out: number[] = [];
  for (const lon of lons) {
    if (!out.length) {
      out.push(lon);
      continue;
    }
    const prev = out[out.length - 1];
    let d = lon - prev;
    d = ((((d + 180) % 360) + 360) % 360) - 180; // shortest signed delta in [-180, 180)
    out.push(prev + d);
  }
  return out;
}

export function buildSchedule(year: number, input: RouteStopInput[] = ROUTE): Schedule {
  const errors: string[] = [];
  const warnings: string[] = [];
  const timed = input.map((s, i) => {
    const [h, m, sec] = parseHMS(s.localArrival);
    let utc = NaN;
    try {
      utc = zonedToUtc(year, 12, 24, h, m, s.timeZone) + sec * 1000;
    } catch {
      errors.push(`#${i + 1} ${s.city}: unknown time zone "${s.timeZone}"`);
    }
    return { s, i, utc };
  });

  // The file is authored in flight order, but the UTC timestamps are what
  // decide the order for the map, animation, slider and stop list. A mismatch
  // (e.g. after a country changes its time zone) is reported but not fatal.
  const sorted = [...timed].sort((a, b) => a.utc - b.utc || a.i - b.i);
  const moved = sorted.filter((t, k) => t.i !== k);
  if (moved.length) {
    // Report the stops that actually jumped, not every stop shifted by one.
    const shift = new Map(sorted.map((t, k) => [t.i, k - t.i]));
    for (const t of timed) {
      const d = shift.get(t.i)!;
      if (Math.abs(d) > 1) warnings.push(`${t.s.city} is listed at #${t.i + 1} but its UTC time puts it at #${t.i + d + 1} (check its time zone)`);
    }
  }

  const ulons = unwrapLongitudes(sorted.map((t) => t.s.lon));
  const stops: Stop[] = sorted.map((t, k) => ({
    ...t.s,
    index: k,
    utc: t.utc,
    depart: t.s.origin ? t.utc : t.utc + DELIVERY_MS,
    offset: Number.isNaN(t.utc) ? 0 : offsetMinutes(t.utc, t.s.timeZone),
    ulon: ulons[k],
    presents: 0,
    presentsBefore: 0,
  }));

  errors.push(...assignPresents(stops));

  errors.push(...validateStops(stops, year));

  // After the last delivery Santa flies home to where he launched from.
  const origin = stops.find((s) => s.origin);
  const lastDrop = stops[stops.length - 1];
  if (origin && lastDrop && !Number.isNaN(lastDrop.depart)) {
    const back = unwrapLongitudes([lastDrop.ulon, origin.lon])[1];
    const landed = lastDrop.depart + RETURN_FLIGHT_MS;
    stops.push({
      ...origin,
      origin: undefined,
      home: true,
      index: stops.length,
      utc: landed,
      depart: landed,
      offset: offsetMinutes(landed, origin.timeZone),
      ulon: back,
      presents: 0,
      presentsBefore: lastDrop.presentsBefore + lastDrop.presents,
    });
  }

  const countryStops = stops.filter((s) => !s.waypoint && !s.origin && !s.home);
  const listed = new Set(COUNTRIES);
  const covered = new Set(countryStops.map((s) => s.country).filter((c) => listed.has(c)));

  return {
    year,
    stops,
    start: stops[0]?.utc ?? 0,
    end: stops[stops.length - 1]?.depart ?? 0,
    countryStops: countryStops.length,
    waypointStops: stops.filter((s) => s.waypoint).length,
    coveredCountries: covered.size,
    totalCountries: COUNTRIES.length,
    totalPresents: stops.reduce((a, s) => a + s.presents, 0),
    errors,
    warnings,
  };
}

/** Deterministic value in [-1, 1) from a string (FNV-1a hash). */
function jitter(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0) / 0x100000000) * 2 - 1;
}

/**
 * Split each country's population across its stops, scale the whole trip to exactly
 * PRESENTS_TARGET, and round with the largest-remainder method so the integers add up.
 */
function assignPresents(stops: Stop[]): string[] {
  const errors: string[] = [];
  const shareCount = new Map<string, number>();
  for (const s of stops) {
    if (s.origin || s.city in TERRITORY_POPULATION) continue;
    shareCount.set(s.country, (shareCount.get(s.country) ?? 0) + 1);
  }
  const raw = stops.map((s) => {
    if (s.origin) return 0;
    if (s.city in TERRITORY_POPULATION) return TERRITORY_POPULATION[s.city];
    const pop = COUNTRY_POPULATION[s.country];
    if (pop === undefined) {
      errors.push(`${s.city}, ${s.country}: no population figure`);
      return 0;
    }
    return pop / shareCount.get(s.country)!;
  });
  // Real households never come in round numbers: nudge each stop's share by a fixed
  // ±3% derived from its name, so counts look organic but stay the same on every load.
  stops.forEach((s, i) => (raw[i] *= 1 + jitter(s.city + '|' + s.country) * 0.03));
  const sum = raw.reduce((a, b) => a + b, 0);
  if (!sum) return errors;
  const exact = raw.map((r) => (r * PRESENTS_TARGET) / sum);
  const floors = exact.map(Math.floor);
  let left = PRESENTS_TARGET - floors.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - floors[i], i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    floors[i]++;
    left--;
  }
  let running = 0;
  stops.forEach((s, i) => {
    s.presents = floors[i];
    s.presentsBefore = running;
    running += floors[i];
  });
  return errors;
}

/** Coverage, local-window and ordering checks. Returns human-readable errors. */
export function validateStops(stops: Stop[], year: number): string[] {
  const errors: string[] = [];
  const counts = new Map<string, number>();
  const listed = new Set(COUNTRIES);

  if (COUNTRIES.length !== 195) errors.push(`Coverage list has ${COUNTRIES.length} countries, expected 195`);
  if (listed.size !== COUNTRIES.length) errors.push('Coverage list contains duplicates');

  stops.forEach((s, k) => {
    const label = `#${k + 1} ${s.city}, ${s.country}`;
    if (Number.isNaN(s.utc)) return;
    if (k > 0 && !(s.utc > stops[k - 1].depart)) errors.push(`${label}: arrives before Santa has finished delivering at the previous stop`);
    if (k > 0 && Math.abs(s.ulon - stops[k - 1].ulon) > 180) errors.push(`${label}: leg longer than 180° of longitude`);
    if (Math.abs(s.lat) > 90 || Math.abs(s.lon) > 180) errors.push(`${label}: coordinates out of range`);

    if (s.origin) {
      if (k !== 0) errors.push(`${label}: the origin must be the first entry`);
      return;
    }

    // Round-trip the UTC instant back to local time to check the window.
    const l = localParts(s.utc, s.timeZone);
    const mins = l.hour * 60 + l.minute;
    const onEve = l.year === year && l.month === 12 && l.day === 24 && mins >= WINDOW_START_MIN;
    const atMidnight = l.year === year && l.month === 12 && l.day === 25 && l.hour === 0 && l.minute === 0 && l.second === 0;
    if (!onEve && !atMidnight) errors.push(`${label}: local arrival ${l.month}/${l.day} ${l.hour}:${l.minute} is outside 22:30–00:00`);

    if (s.waypoint) return;
    if (!listed.has(s.country)) errors.push(`${label}: country not in the 195-country list`);
    counts.set(s.country, (counts.get(s.country) ?? 0) + 1);
  });

  for (const [c, n] of counts) if (n > 1) errors.push(`${c} is scheduled ${n} times`);
  for (const c of COUNTRIES) if (!counts.has(c)) errors.push(`${c} has no scheduled stop`);
  return errors;
}
