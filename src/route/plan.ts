import { CATALOG, type CatalogStop, type StopRole } from '../data/catalog';
import { COUNTRIES } from '../data/countries';
import { LOCAL, NATIONAL, POPULATION_REF_YEAR, TERRITORIES, WORLD_TOTAL } from '../data/population';
import { ROUTE_CONFIG, type RouteConfig } from '../data/route-config';
import { distanceKm, type LatLon } from './geo';
import { formatOffset, localParts, offsetMinutes, zonedToUtc } from './time';

/**
 * Route planner. Pure: same inputs, same route. Used by scripts/plan-route.ts to write
 * src/data/routes/route-<year>.json, and by the tests.
 *
 *  1. Every catalog stop gets its 23:10 local target and its 22:45–00:00 window as UTC
 *     instants, from its IANA zone's real December offset for that year.
 *  2. Stops are grouped by UTC offset and the groups flown earliest-first (UTC+14 first).
 *  3. Inside a group the order is nearest-neighbour from where Santa is, improved by 2-opt,
 *     so nearby stops are grouped and backtracking is reduced.
 *  4. Flights take great-circle distance / cruising speed. Deliveries take longer for
 *     bigger populations. Each group is first packed around 23:10 at full cruising speed.
 *  5. If a group cannot fit its window, optional regional stops are dropped (the one
 *     whose removal saves the most time first). Anything still outside is reported.
 *  6. Pacing (see pace()): arrivals are then spread through the windows so Santa flies
 *     continuously at a steady pace, never faster than cruising speed and never parked.
 */

export interface RouteEvent {
  index: number;
  id: string;
  city: string;
  /** Country, or the territory's name for role 'territory'. */
  country: string;
  role: StopRole | 'origin' | 'home';
  sovereign?: string;
  area?: string;
  lat: number;
  lon: number;
  timeZone: string;
  /** UTC offset at arrival, minutes. */
  utcOffset: number;
  /** ISO UTC timestamps. */
  takeoff: string;
  arrival: string;
  departure: string;
  /** Flight from the previous event. */
  flightKm: number;
  flightSeconds: number;
  deliverySeconds: number;
  /** Population Santa delivers to at this stop (share of the national figure). */
  served: number;
  /** National (or territory) figure, with its source; null for origin/home. */
  national: { population: number; year: number; source: string; url: string } | null;
  /** Sourced island/city population, or null when there is no sourced estimate. */
  local: { population: number; year: number; area: string; source: string; url: string } | null;
  /** Local arrival on Dec 24/25 as "HH:MM:SS", and minutes from the 23:10 target. */
  localArrival: string;
  minutesFromTarget: number;
  inWindow: boolean;
}

export interface RouteMiss {
  id: string;
  city: string;
  country: string;
  localArrival: string;
  reason: string;
}

export interface RouteFile {
  year: number;
  generatedBy: string;
  config: {
    cruiseKmh: number;
    target: string;
    window: string;
    delivery: RouteConfig['delivery'];
    populationSource: string;
    populationYear: number;
  };
  /** Origin first, then every stop in flight order, then the landing back home. */
  events: RouteEvent[];
  dropped: { id: string; city: string; country: string; reason: string }[];
  report: {
    stops: number;
    inWindow: number;
    withinNearTarget: number;
    nearTargetMinutes: number;
    misses: RouteMiss[];
    countriesCovered: number;
    territories: number;
    totalServed: number;
    worldTotal: number;
    totalFlightKm: number;
    firstArrival: string;
    lastDeparture: string;
  };
}

interface Working extends CatalogStop {
  offset: number;
  target: number;
  winStart: number;
  winEnd: number;
  served: number;
  deliveryMs: number;
}

const MIN = 60_000;

export function deliverySeconds(served: number, cfg: RouteConfig = ROUTE_CONFIG): number {
  const d = cfg.delivery;
  const s = d.baseSec + d.perSqrtMillion * Math.sqrt(Math.max(0, served) / 1e6);
  return Math.round(Math.min(d.maxSec, Math.max(d.minSec, s)));
}

export function flightMs(km: number, cfg: RouteConfig = ROUTE_CONFIG): number {
  return Math.round((km / cfg.cruiseKmh) * 3600) * 1000; // whole seconds
}

/**
 * Split each country's national figure over its stops: regional stops with a sourced local
 * figure serve that many people (capped by what is left); the rest of the country is shared
 * equally by the main stop and the other regional stops (largest-remainder rounding). The
 * main stop always takes part in that share, because it covers everywhere no regional stop
 * does. The served values of a country's stops therefore add up exactly to its national
 * figure. Territories work the same way with their own figure.
 */
function allocateServed(stops: Working[]): void {
  const byCountry = new Map<string, Working[]>();
  for (const s of stops) {
    if (!byCountry.has(s.country)) byCountry.set(s.country, []);
    byCountry.get(s.country)!.push(s);
  }
  // Territories with several stops (Taiwan, Channel Islands) share their figure the same way.
  for (const [country, list] of byCountry) {
    let left = (NATIONAL.get(country) ?? TERRITORIES.get(country)!).population;
    const open: Working[] = [];
    for (const s of list) {
      const loc = LOCAL.get(s.id);
      if (loc && s.role !== 'main') {
        s.served = Math.min(loc.population, left);
        left -= s.served;
      } else open.push(s);
    }
    if (!open.length) continue;
    open.sort((a, b) => (a.role === 'main' ? -1 : 0) - (b.role === 'main' ? -1 : 0));
    const share = Math.floor(left / open.length);
    let extra = left - share * open.length;
    for (const s of open) {
      s.served = share + (extra > 0 ? 1 : 0);
      extra--;
    }
  }
}

/** Nearest-neighbour path from `start`, then 2-opt (open path, fixed start). */
function orderGroup(start: LatLon, group: Working[]): Working[] {
  const n = group.length;
  if (n <= 1) return [...group];
  const left = new Set(group);
  const path: Working[] = [];
  let cur: LatLon = start;
  while (left.size) {
    let best: Working | null = null;
    let bd = Infinity;
    for (const s of left) {
      const d = distanceKm(cur, s);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    path.push(best!);
    left.delete(best!);
    cur = best!;
  }
  const pts: LatLon[] = [start, ...path];
  const d = (i: number, j: number) => distanceKm(pts[i], pts[j]);
  let improved = true;
  for (let pass = 0; improved && pass < 50; pass++) {
    improved = false;
    for (let i = 1; i < pts.length - 1; i++) {
      for (let k = i + 1; k < pts.length; k++) {
        const before = d(i - 1, i) + (k + 1 < pts.length ? d(k, k + 1) : 0);
        const after = d(i - 1, k) + (k + 1 < pts.length ? d(i, k + 1) : 0);
        if (after + 1e-6 < before) {
          const seg = pts.slice(i, k + 1).reverse();
          pts.splice(i, seg.length, ...seg);
          improved = true;
        }
      }
    }
  }
  return pts.slice(1) as Working[];
}

interface GroupTiming {
  arrivals: number[];
  flights: number[];
  kms: number[];
  fits: boolean;
  /** Earliest first arrival allowed by the previous group / the window. */
  earliest: number;
  /** Time the group needs from first arrival to last arrival. */
  span: number;
}

function timeGroup(seq: Working[], from: LatLon, ready: number, cfg: RouteConfig): GroupTiming {
  const kms: number[] = [];
  const flights: number[] = [];
  const cum: number[] = [];
  let prev = from;
  seq.forEach((s, i) => {
    const km = distanceKm(prev, s);
    kms.push(km);
    flights.push(flightMs(km, cfg));
    cum.push(i === 0 ? 0 : cum[i - 1] + seq[i - 1].deliveryMs + flights[i]);
    prev = s;
  });
  const { target, winStart, winEnd } = seq[0];
  const earliest = Math.max(winStart, ready + flights[0]);
  const latest = winEnd - cum[cum.length - 1];
  const near = cfg.nearTargetMinutes * MIN;
  const clamp = (a1: number) => Math.min(Math.max(a1, earliest), Math.max(earliest, latest));
  // Candidate first arrivals: slide a ±10 min band over the stops, plus the median.
  const sorted = [...cum].sort((a, b) => a - b);
  const candidates = [target - sorted[Math.floor(sorted.length / 2)]];
  for (const c of cum) candidates.push(target - near - c, target + near - c);
  let best = clamp(candidates[0]);
  let bestScore = [-1, Infinity];
  for (const raw of candidates) {
    const a1 = Math.ceil(clamp(raw) / 1000) * 1000;
    let count = 0;
    let dev = 0;
    for (const c of cum) {
      const off = Math.abs(a1 + c - target);
      if (off <= near) count++;
      dev += off;
    }
    if (count > bestScore[0] || (count === bestScore[0] && dev < bestScore[1])) {
      bestScore = [count, dev];
      best = a1;
    }
  }
  const arrivals = cum.map((c) => best + c);
  return { arrivals, flights, kms, fits: earliest <= latest, earliest, span: cum[cum.length - 1] };
}

export function planRoute(year: number, cfg: RouteConfig = ROUTE_CONFIG, catalog: readonly CatalogStop[] = CATALOG): RouteFile {
  const t = cfg.targetLocal;
  const w = cfg.windowStart;
  const all: Working[] = catalog.map((s) => {
    const target = zonedToUtc(year, 12, 24, t.hour, t.minute, s.timeZone);
    return {
      ...s,
      offset: offsetMinutes(target, s.timeZone),
      target,
      winStart: zonedToUtc(year, 12, 24, w.hour, w.minute, s.timeZone),
      winEnd: zonedToUtc(year, 12, 25, 0, 0, s.timeZone),
      served: 0,
      deliveryMs: 0,
    };
  });

  const evaluate = (skip: ReadonlyMap<string, string>) => {
    const active = all.filter((s) => !skip.has(s.id));
    allocateServed(active);
    for (const s of active) s.deliveryMs = deliverySeconds(s.served, cfg) * 1000;
    return runOnce(active, cfg);
  };
  const missesOf = (r: ReturnType<typeof runOnce>) =>
    r.seq.filter((s, i) => r.times[i].arrival < s.winStart || r.times[i].arrival > s.winEnd).length;

  // Drop optional stops until every time zone fits (or nothing optional is left)...
  const dropped = new Map<string, string>();
  let result = evaluate(dropped);
  for (let iter = 0; iter < 60 && result.newDrops.size; iter++) {
    for (const [id, why] of result.newDrops) dropped.set(id, why);
    result = evaluate(dropped);
  }
  // ...then try to put each dropped stop back: early drops can become unnecessary once
  // later ones free enough time. Keep a stop if the route still fits as well as before.
  const misses = missesOf(result);
  for (const id of [...dropped.keys()]) {
    const trial = new Map(dropped);
    trial.delete(id);
    const r = evaluate(trial);
    if (!r.newDrops.size && missesOf(r) <= misses) dropped.delete(id);
  }
  result = evaluate(dropped); // recompute served / delivery times for the final set
  pace(result);
  return buildFile(year, cfg, result, all, dropped);
}

/**
 * Smooth the timing so Santa is always on the move instead of dashing through a time
 * zone at full speed and then parking until the next one opens.
 *
 * Arrival times are re-chosen inside each stop's window so that time advances in
 * proportion to the work done (distance flown plus delivering): a "taut string"
 * through the windows, found by repeated constrained averaging. Each flight then
 * starts the moment the previous delivery ends. The cruising speed becomes the top
 * speed: no flight is ever faster, and none waits. The first arrival (Kiritimati at
 * 23:10) and the last are kept, so the night starts and ends as planned.
 */
function pace(r: ReturnType<typeof runOnce>): void {
  const n = r.seq.length;
  if (n < 3) return;
  const minFly = r.times.map((x) => x.flight);
  const del = r.seq.map((s) => s.deliveryMs);
  // Work done up to each arrival, as a position along the night (ms at cruise speed, +1 s per leg
  // so that zero-length hops still take a moment).
  const x: number[] = [0];
  for (let i = 1; i < n; i++) x.push(x[i - 1] + del[i - 1] + minFly[i] + 1000);
  const t = r.times.map((v) => v.arrival);
  const lo = (i: number) => Math.max(r.seq[i].winStart, t[i - 1] + del[i - 1] + minFly[i]);
  const hi = (i: number) => Math.min(r.seq[i].winEnd, t[i + 1] - del[i] - minFly[i + 1]);
  for (let sweep = 0; sweep < 20000; sweep++) {
    let moved = 0;
    for (let i = 1; i < n - 1; i++) {
      const want = t[i - 1] + ((t[i + 1] - t[i - 1]) * (x[i] - x[i - 1])) / (x[i + 1] - x[i - 1]);
      const a = lo(i);
      const b = hi(i);
      const v = a > b ? t[i] : Math.min(b, Math.max(a, want));
      moved = Math.max(moved, Math.abs(v - t[i]));
      t[i] = v;
    }
    if (moved < 1) break;
  }
  // Whole seconds, never faster than cruising speed, and inside the window where possible.
  for (let i = 1; i < n; i++) {
    const earliest = t[i - 1] + del[i - 1] + minFly[i];
    t[i] = Math.max(Math.round(t[i] / 1000) * 1000, earliest);
  }
  for (let i = 0; i < n; i++) {
    r.times[i].arrival = t[i];
    if (i > 0) r.times[i].flight = t[i] - (t[i - 1] + del[i - 1]);
  }
}

function runOnce(stops: Working[], cfg: RouteConfig) {
  const groups = new Map<number, Working[]>();
  for (const s of stops) {
    if (!groups.has(s.offset)) groups.set(s.offset, []);
    groups.get(s.offset)!.push(s);
  }
  const ordered = [...groups.entries()].sort((a, b) => a[1][0].target - b[1][0].target);
  const origin = cfg.origin;
  let pos: LatLon = origin;
  let ready = -Infinity; // Santa may leave the North Pole whenever he needs to
  const seq: Working[] = [];
  const times: { arrival: number; flight: number; km: number }[] = [];
  const newDrops = new Map<string, string>();
  const lateBecausePrev = new Set<string>();
  let prevGroup: { order: Working[]; from: LatLon; offset: number } | null = null;

  /** Index of the optional stop in `order` whose removal saves the most time. */
  const bestDrop = (order: Working[], from: LatLon): { i: number; saved: number } => {
    let i = -1;
    let saved = -Infinity;
    if (order.length < 2) return { i, saved }; // never empty a time zone
    order.forEach((s, k) => {
      if (s.role !== 'regional') return;
      const prev = k === 0 ? from : order[k - 1];
      const next = order[k + 1];
      const detour = next ? distanceKm(prev, s) + distanceKm(s, next) - distanceKm(prev, next) : distanceKm(prev, s);
      const v = flightMs(detour, cfg) + s.deliveryMs;
      if (v > saved) {
        saved = v;
        i = k;
      }
    });
    return { i, saved };
  };

  for (const [offset, group] of ordered) {
    let order = orderGroup(pos, group);
    let timing = timeGroup(order, pos, ready, cfg);
    while (!timing.fits) {
      // Drop the optional regional stop whose removal saves the most time.
      const { i: best, saved } = bestDrop(order, pos);
      if (best < 0) break;
      const s = order[best];
      newDrops.set(s.id, `the ${formatOffset(offset)} stops needed ${Math.round(timing.span / MIN)} min of flying and delivering, more than the window allows; dropping it saves ${Math.round(saved / 1000)} s`);
      order = order.filter((_, i) => i !== best);
      timing = timeGroup(order, pos, ready, cfg);
    }
    if (!timing.fits && prevGroup) {
      // Still late because the previous time zone ran long: free time there instead
      // (takes effect on the next planning pass).
      const { i, saved } = bestDrop(prevGroup.order, prevGroup.from);
      if (i >= 0) {
        const s = prevGroup.order[i];
        newDrops.set(s.id, `the ${formatOffset(prevGroup.offset)} stops ran into the ${formatOffset(offset)} window; dropping it saves ${Math.round(saved / 1000)} s`);
      }
    }
    prevGroup = { order, from: pos, offset };
    if (timing.earliest > order[0].winStart) for (const s of order) lateBecausePrev.add(s.id);
    order.forEach((s, i) => {
      seq.push(s);
      times.push({ arrival: timing.arrivals[i], flight: timing.flights[i], km: timing.kms[i] });
    });
    const last = order[order.length - 1];
    ready = timing.arrivals[timing.arrivals.length - 1] + last.deliveryMs;
    pos = last;
  }
  return { seq, times, newDrops, lateBecausePrev };
}

function hms(ms: number, tz: string): { text: string; day: number; mins: number } {
  const l = localParts(ms, tz);
  const p = (n: number) => String(n).padStart(2, '0');
  return { text: `${p(l.hour)}:${p(l.minute)}:${p(l.second)}`, day: l.day, mins: l.hour * 60 + l.minute + l.second / 60 };
}

function buildFile(year: number, cfg: RouteConfig, r: ReturnType<typeof runOnce>, all: Working[], dropped: Map<string, string>): RouteFile {
  const iso = (ms: number) => new Date(ms).toISOString();
  const origin = cfg.origin;
  const events: RouteEvent[] = [];
  const first = r.times[0];
  const launch = first.arrival - first.flight;
  events.push({
    index: 0, id: origin.id, city: origin.city, country: origin.country, role: 'origin', lat: origin.lat, lon: origin.lon,
    timeZone: origin.timeZone, utcOffset: 0, takeoff: iso(launch), arrival: iso(launch), departure: iso(launch),
    flightKm: 0, flightSeconds: 0, deliverySeconds: 0, served: 0, national: null, local: null,
    localArrival: '', minutesFromTarget: 0, inWindow: true,
  });
  const misses: RouteMiss[] = [];
  let inWindow = 0;
  let near = 0;
  let totalKm = 0;
  r.seq.forEach((s, i) => {
    const { arrival, flight, km } = r.times[i];
    totalKm += km;
    const loc = hms(arrival, s.timeZone);
    const ok = arrival >= s.winStart && arrival <= s.winEnd;
    const fromTarget = (arrival - s.target) / MIN;
    if (ok) inWindow++;
    if (Math.abs(fromTarget) <= cfg.nearTargetMinutes) near++;
    if (!ok) {
      misses.push({
        id: s.id, city: s.city, country: s.country, localArrival: `Dec ${loc.day} ${loc.text}`,
        reason: r.lateBecausePrev.has(s.id)
          ? 'Santa was still delivering in the previous time zone, so this group started late'
          : `the ${formatOffset(s.offset)} group needs more time than its 75-minute window, even after dropping optional stops`,
      });
    }
    const nat = s.role === 'territory' ? TERRITORIES.get(s.country)! : NATIONAL.get(s.country)!;
    const local = LOCAL.get(s.id) ?? null;
    events.push({
      index: i + 1, id: s.id, city: s.city, country: s.country, role: s.role,
      ...(s.sovereign ? { sovereign: s.sovereign } : {}), ...(s.area ? { area: s.area } : {}),
      lat: s.lat, lon: s.lon, timeZone: s.timeZone, utcOffset: s.offset,
      takeoff: iso(arrival - flight), arrival: iso(arrival), departure: iso(arrival + s.deliveryMs),
      flightKm: Math.round(km * 10) / 10, flightSeconds: Math.round(flight / 100) / 10, deliverySeconds: s.deliveryMs / 1000,
      served: s.served,
      national: { population: nat.population, year: nat.year, source: nat.source, url: nat.url },
      local: local ? { population: local.population, year: local.year, area: local.area, source: local.source, url: local.url } : null,
      localArrival: loc.text, minutesFromTarget: Math.round(fromTarget * 10) / 10, inWindow: ok,
    });
  });
  const last = r.seq[r.seq.length - 1];
  const lastDep = r.times[r.times.length - 1].arrival + last.deliveryMs;
  const homeKm = distanceKm(last, origin);
  const homeMs = flightMs(homeKm, cfg);
  totalKm += homeKm;
  events.push({
    index: events.length, id: 'north-pole-home', city: origin.city, country: origin.country, role: 'home',
    lat: origin.lat, lon: origin.lon, timeZone: origin.timeZone, utcOffset: 0,
    takeoff: iso(lastDep), arrival: iso(lastDep + homeMs), departure: iso(lastDep + homeMs),
    flightKm: Math.round(homeKm * 10) / 10, flightSeconds: Math.round(homeMs / 100) / 10, deliverySeconds: 0, served: 0,
    national: null, local: null, localArrival: '', minutesFromTarget: 0, inWindow: true,
  });

  const covered = new Set(r.seq.filter((s) => s.role !== 'territory').map((s) => s.country));
  const byId = new Map(all.map((s) => [s.id, s]));
  return {
    year,
    generatedBy: 'scripts/plan-route.ts',
    config: {
      cruiseKmh: cfg.cruiseKmh,
      target: `${String(cfg.targetLocal.hour).padStart(2, '0')}:${String(cfg.targetLocal.minute).padStart(2, '0')} local, Dec 24`,
      window: `${String(cfg.windowStart.hour).padStart(2, '0')}:${String(cfg.windowStart.minute).padStart(2, '0')} Dec 24 – 00:00 Dec 25, local`,
      delivery: cfg.delivery,
      populationSource: 'World Bank WDI SP.POP.TOTL (Vatican: UN WPP 2024); local figures per stop',
      populationYear: POPULATION_REF_YEAR,
    },
    events,
    dropped: [...dropped].map(([id, reason]) => ({ id, city: byId.get(id)!.city, country: byId.get(id)!.country, reason })),
    report: {
      stops: r.seq.length,
      inWindow,
      withinNearTarget: near,
      nearTargetMinutes: cfg.nearTargetMinutes,
      misses,
      countriesCovered: COUNTRIES.filter((c) => covered.has(c)).length,
      territories: new Set(r.seq.filter((s) => s.role === 'territory').map((s) => s.country)).size,
      totalServed: r.seq.reduce((a, s) => a + s.served, 0),
      worldTotal: WORLD_TOTAL,
      totalFlightKm: Math.round(totalKm),
      firstArrival: iso(r.times[0].arrival),
      lastDeparture: iso(lastDep),
    },
  };
}
