/**
 * December practice runs: every other night Santa takes the sleigh out for a test flight
 * over the high north. Five named circuits rotate run after run.
 *
 * Like Christmas Eve, he flies at night while everyone is asleep (no unwanted attention):
 * each circuit runs east to west with the night, and he reaches every town close to local
 * midnight (always between 22:00 and 05:00 local). So each circuit has its own lift-off time,
 * worked out from its towns' time zones. He never parks: after a short sleigh check he flies
 * straight on, slower where there's time to spare.
 */
import { CATALOG, type CatalogStop } from '../data/catalog';
import { ROUTE_CONFIG } from '../data/route-config';
import { distanceKm, unwrapNear } from './geo';
import type { Schedule, Stop } from './schedule';
import { formatUtc, localParts, offsetMinutes, zonedToUtc } from './time';

export const PRACTICE = {
  /** Practice nights (the night starting on each of these December days). */
  days: [1, 3, 5, 7, 9, 11, 13, 15, 17, 19] as const,
  /** Santa aims to reach every town at this local time… */
  targetLocal: { hour: 0, minute: 0 },
  /** …and always between these local times (night, everyone asleep). */
  nightStart: { hour: 22, minute: 0 },
  nightEnd: { hour: 5, minute: 0 },
  /** Visitors can open the map this many hours before lift-off. */
  unlockHoursBefore: 5,
  /** Top speed; flights are slower where the night leaves time to spare. */
  cruiseKmh: 2_400,
  /** Quick sleigh check at each town (seconds). */
  checkSeconds: 20,
  /** Time zone used to name the practice day on the lock screen / timeline. */
  timeZone: 'Europe/Paris',
} as const;

export interface PracticeWindow {
  year: number;
  day: number;
  /** 0..4 which of the five circuits this night flies. */
  routeIndex: number;
  /** When the map unlocks for everyone (lift-off minus unlockHoursBefore). */
  unlockAt: number;
  /** Practice lift-off from the North Pole. */
  opensAt: number;
  /** Back home at the North Pole. */
  closesAt: number;
}

export interface PracticeRouteDef {
  id: string;
  name: string;
  blurb: string;
  /** Flown in this order: east to west, following the night. */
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
    name: 'Lapland loop',
    blurb: 'Murmansk across Lapland to Svalbard, around midnight in each town.',
    stopIds: ['murmansk', 'rovaniemi', 'kiruna', 'troms', 'longyearbyen'],
  },
  {
    id: 'atlantic-arc',
    name: 'Atlantic arc',
    blurb: 'Norway, the Faroes and Iceland, then over to Greenland and Baffin Island.',
    stopIds: ['oslo', 'bergen', 'torshavn', 'reykjavik', 'nuuk', 'iqaluit'],
  },
  {
    id: 'alaska-canada',
    name: 'Canada–Alaska run',
    blurb: 'Iqaluit west through the Northwest Territories and the Yukon to Alaska.',
    stopIds: ['iqaluit', 'yellowknife', 'whitehorse', 'juneau', 'anchorage', 'fairbanks', 'utqiagvik', 'nome'],
  },
  {
    id: 'siberia-bering',
    name: 'Siberia night run',
    blurb: 'From the Bering Sea at Anadyr west across Siberia to Murmansk.',
    stopIds: ['anadyr', 'magadan', 'yakutsk', 'krasnoyarsk', 'novosibirsk', 'yekaterinburg', 'murmansk'],
  },
  {
    id: 'wide-arctic',
    name: 'Wide Arctic circuit',
    blurb: 'A long stress test chasing midnight right round the Arctic, Siberia to Alaska.',
    stopIds: ['yakutsk', 'krasnoyarsk', 'murmansk', 'troms', 'reykjavik', 'nuuk', 'iqaluit', 'yellowknife', 'fairbanks', 'nome'],
  },
] as const;

function catalogStop(id: string): CatalogStop {
  const s = byId.get(id);
  if (!s) throw new Error(`Practice waypoint missing from catalog: ${id}`);
  return s;
}

function flightMsAtCruise(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return Math.round((distanceKm(a, b) / PRACTICE.cruiseKmh) * 3600) * 1000;
}

function routeAt(routeIndex: number): PracticeRouteDef {
  const n = PRACTICE_ROUTES.length;
  return PRACTICE_ROUTES[((routeIndex % n) + n) % n]!;
}

export function practiceRouteIndexForDay(day: number): number {
  const i = PRACTICE.days.indexOf(day as (typeof PRACTICE.days)[number]);
  return i < 0 ? 0 : i % PRACTICE_ROUTES.length;
}

/** Human-readable destination for a practice night (lock screen / board). */
export function practiceDestination(routeIndex: number): { name: string; where: string } {
  const route = routeAt(routeIndex);
  const cities = route.stopIds.map((id) => byId.get(id)?.city ?? id);
  const where = cities.length <= 3 ? cities.join(', ') : `${cities.slice(0, 3).join(', ')}…`;
  return { name: route.name, where };
}

interface NightPlan {
  stops: CatalogStop[];
  /** UTC arrival at each town. */
  arrivals: number[];
  liftOff: number;
  home: number;
}

const planCache = new Map<string, NightPlan>();

/**
 * Time one practice night: aim for local midnight at every town (the night of `day` → `day+1`),
 * never faster than cruising speed, a short check at each town, and never outside 22:00–05:00
 * local. Lift-off is timed so he reaches the first town on schedule.
 */
function planNight(year: number, day: number, routeIndex: number): NightPlan {
  const key = `${year}-${day}-${routeIndex}`;
  const hit = planCache.get(key);
  if (hit) return hit;
  const stops = routeAt(routeIndex).stopIds.map(catalogStop);
  const origin = ROUTE_CONFIG.origin;
  const checkMs = PRACTICE.checkSeconds * 1000;
  const t = PRACTICE.targetLocal;
  const target = (s: CatalogStop) => zonedToUtc(year, 12, day + 1, t.hour, t.minute, s.timeZone);
  const nightEnd = (s: CatalogStop) =>
    zonedToUtc(year, 12, day + 1, PRACTICE.nightEnd.hour, PRACTICE.nightEnd.minute, s.timeZone);
  const nightStart = (s: CatalogStop) =>
    zonedToUtc(year, 12, day, PRACTICE.nightStart.hour, PRACTICE.nightStart.minute, s.timeZone);

  const arrivals: number[] = [];
  stops.forEach((s, i) => {
    const earliest = i === 0 ? -Infinity : arrivals[i - 1]! + checkMs + flightMsAtCruise(stops[i - 1]!, s);
    arrivals.push(Math.max(target(s), earliest));
  });
  // If back-to-back towns in one time zone push a late one past 05:00, start everything earlier
  // (as far as 22:00 allows for the first towns).
  const over = Math.max(0, ...stops.map((s, i) => arrivals[i]! - (nightEnd(s) - 15 * 60_000)));
  const room = Math.min(...stops.map((s, i) => arrivals[i]! - nightStart(s)));
  const shift = Math.min(over, Math.max(0, room));
  for (let i = 0; i < arrivals.length; i++) arrivals[i] = arrivals[i]! - shift;

  const plan: NightPlan = {
    stops,
    arrivals,
    liftOff: arrivals[0]! - flightMsAtCruise(origin, stops[0]!),
    home: arrivals[arrivals.length - 1]! + checkMs + flightMsAtCruise(stops[stops.length - 1]!, origin),
  };
  planCache.set(key, plan);
  return plan;
}

/** All practice nights for a Christmas year (Dec of that year). */
export function practiceWindows(year: number): PracticeWindow[] {
  return PRACTICE.days.map((day) => {
    const routeIndex = practiceRouteIndexForDay(day);
    const plan = planNight(year, day, routeIndex);
    return {
      year,
      day,
      routeIndex,
      unlockAt: plan.liftOff - PRACTICE.unlockHoursBefore * 3_600_000,
      opensAt: plan.liftOff,
      closesAt: plan.home,
    };
  });
}

/** True from map unlock (5h before lift-off) through landing. */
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
    const hours = (w.closesAt - w.opensAt) / 3_600_000;
    return {
      id: `practice-${w.day}`,
      kind: 'practice' as const,
      label: `Dec ${w.day} · ${route.name}`,
      detail: `Map ${formatUtc(w.unlockAt)} UTC · lift-off ${formatUtc(w.opensAt)} UTC · ${hours.toFixed(1)}h · each town ~midnight local`,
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
  const def = routeAt(routeIndex);
  // The timing always comes from the circuit's real night, so local times are night-time.
  const plan = planNight(window.year, window.day, routeIndex);
  const origin = ROUTE_CONFIG.origin;
  const pole = (id: string, role: 'origin' | 'home'): Waypoint => ({
    id,
    city: origin.city,
    country: origin.country,
    lat: origin.lat,
    lon: origin.lon,
    timeZone: origin.timeZone,
    role,
  });
  const waypoints: Waypoint[] = [
    pole('north-pole', 'origin'),
    ...plan.stops.map((s) => ({ id: s.id, city: s.city, country: s.country, lat: s.lat, lon: s.lon, timeZone: s.timeZone, role: 'regional' as const })),
    pole('north-pole-home', 'home'),
  ];
  const arrivals = [plan.liftOff, ...plan.arrivals, plan.home];
  return toSchedule(window.year, waypoints, arrivals, def, routeIndex);
}

/** Admin preview of a circuit: the next real practice night that flies it (or its first one). */
export function previewPracticeWindow(year: number, routeIndex: number, now = Date.now()): PracticeWindow {
  const nights = practiceWindows(year).filter((w) => w.routeIndex === routeIndex);
  return nights.find((w) => w.closesAt > now) ?? nights[0] ?? practiceWindows(year)[0]!;
}

function toSchedule(year: number, waypoints: Waypoint[], arrivals: number[], def: PracticeRouteDef, routeIndex: number): Schedule {
  const checkMs = PRACTICE.checkSeconds * 1000;
  const stops: Stop[] = [];
  let prevUlon = waypoints[0]!.lon;
  let prevDepart = arrivals[0]!;
  const p2 = (n: number) => String(n).padStart(2, '0');

  for (let i = 0; i < waypoints.length; i++) {
    const w = waypoints[i]!;
    const utc = arrivals[i]!;
    const isTown = w.role !== 'origin' && w.role !== 'home';
    const deliveryMs = isTown ? checkMs : 0;
    // No parking: each flight starts the moment the previous check is done.
    const takeoff = i === 0 ? utc : prevDepart;
    const flightMs = i === 0 ? 0 : utc - takeoff;
    const flightKm = i === 0 ? 0 : distanceKm(waypoints[i - 1]!, w);
    const ulon = i === 0 ? w.lon : unwrapNear(w.lon, prevUlon);
    prevUlon = ulon;
    const depart = utc + deliveryMs;
    prevDepart = depart;
    const local = localParts(utc, w.timeZone);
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
      localArrival: isTown ? `${p2(local.hour)}:${p2(local.minute)}:${p2(local.second)}` : formatUtc(utc).slice(-8),
      minutesFromTarget: 0,
      inWindow: true,
    });
  }

  const start = stops[0]!.utc;
  const end = stops[stops.length - 1]!.utc;
  return {
    year,
    mode: 'practice',
    practiceLabel: def.name,
    practiceRouteIndex: routeIndex,
    stops,
    start,
    end,
    cruiseKmh: PRACTICE.cruiseKmh,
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
      firstArrival: new Date(start).toISOString(),
      lastDeparture: new Date(end).toISOString(),
    },
    dropped: [],
    errors: [],
  };
}
