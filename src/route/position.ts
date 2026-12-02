import { bearing, slerp, unwrapNear } from './geo';
import type { Schedule } from './schedule';

/**
 * prelaunch  – before the North Pole takeoff.
 * flying     – on a leg between two stops (stage: departure climb, cruise, arrival descent).
 * delivering – at a stop, dropping presents (arrival .. departure).
 * waiting    – delivery done, parked until the next takeoff (Santa waits for midnight to
 *              move west into the next time zone).
 * complete   – landed back at the North Pole.
 */
export type Phase = 'prelaunch' | 'flying' | 'delivering' | 'waiting' | 'complete';
export type FlightStage = 'departure' | 'cruise' | 'arrival';

export interface SantaState {
  phase: Phase;
  stage: FlightStage | null;
  time: number;
  lat: number;
  /** Unwrapped longitude (continuous along the route, may exceed ±180). */
  ulon: number;
  /** Heading in degrees clockwise from north. */
  heading: number;
  /** 0 on the ground, 1 at cruising height. */
  altitude: number;
  /** Stop Santa is at, or most recently left. Null before launch. */
  lastIndex: number | null;
  /** Stop Santa is flying to or will fly to next; null once home. */
  nextIndex: number | null;
  /** 0..1 along the current leg. */
  legProgress: number;
  /** 0..1 through the current delivery (1 while waiting). */
  deliveryProgress: number;
  /** Next takeoff time (delivering / waiting / prelaunch). */
  departsAt: number | null;
  /** Arrival time at `nextIndex`. */
  nextArrival: number | null;
  /** Running total of presents delivered; climbs during each delivery. */
  presentsDelivered: number;
}

/** Climb / descent length: 20% of the leg, at most a minute. */
export function stageMs(flightMs: number): number {
  return Math.min(60_000, flightMs * 0.2);
}

/** Index k of the last stop whose takeoff is <= t (binary search), or 0. */
export function legIndex(schedule: Schedule, t: number): number {
  const s = schedule.stops;
  let lo = 1;
  let hi = s.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid].takeoff <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

const smooth = (x: number) => x * x * (3 - 2 * x);

/** Santa's state is a pure function of time: same time in, same state out. */
export function santaStateAt(schedule: Schedule, t: number): SantaState {
  const s = schedule.stops;
  const base = {
    time: t,
    stage: null,
    altitude: 0,
    legProgress: 0,
    deliveryProgress: 0,
    nextArrival: null,
    departsAt: null,
  } as const;

  if (t < schedule.start) {
    const first = s[0];
    return {
      ...base,
      phase: 'prelaunch',
      lat: first.lat,
      ulon: first.ulon,
      heading: bearing(first, s[1]),
      lastIndex: null,
      nextIndex: 1,
      departsAt: s[1].takeoff,
      nextArrival: s[1].utc,
      presentsDelivered: 0,
    };
  }

  const k = legIndex(schedule, t);
  const b = s[k];
  if (k > 0 && t < b.utc) {
    const a = s[k - 1];
    const elapsed = t - b.takeoff;
    const f = b.flightMs ? elapsed / b.flightMs : 1;
    // Goodbye ring is one continuous cruise — no landing dips that look like deliveries.
    const goodbyeLap =
      (a.area === 'Goodbye lap' && b.area === 'Goodbye lap') ||
      a.id === 'north-pole-rest' ||
      (a.area === 'Goodbye lap' && b.role === 'home');
    const st = stageMs(b.flightMs);
    const stage: FlightStage = goodbyeLap
      ? 'cruise'
      : elapsed < st
        ? 'departure'
        : b.utc - t < st
          ? 'arrival'
          : 'cruise';
    const altitude = stage === 'departure' ? smooth(elapsed / st) : stage === 'arrival' ? smooth((b.utc - t) / st) : 1;
    // World-lap arcs stay on the parallel so “around the world” is one clean ring.
    const parallel = Math.abs(a.lat - b.lat) < 0.05 && Math.abs(a.lat) < 80 && Math.abs(b.ulon - a.ulon) > 20;
    const ulon = a.ulon + (b.ulon - a.ulon) * f;
    const lat = parallel ? a.lat : slerp(a, b, f).lat;
    const aheadUlon = a.ulon + (b.ulon - a.ulon) * Math.min(1, f + 0.01);
    const aheadLat = parallel ? a.lat : slerp(a, b, Math.min(1, f + 0.01)).lat;
    const heading = f < 0.99
      ? bearing({ lat, lon: ulon }, { lat: aheadLat, lon: aheadUlon })
      : bearing({ lat, lon: ulon }, b);
    return {
      ...base,
      phase: 'flying',
      stage,
      lat,
      ulon: parallel ? ulon : unwrapNear(slerp(a, b, f).lon, ulon),
      heading,
      altitude,
      lastIndex: k - 1,
      nextIndex: k,
      legProgress: f,
      nextArrival: b.utc,
      // Christmas presents are done before the goodbye run — never count lap waypoints as drops.
      presentsDelivered: schedule.goodbyeFromIndex != null && k >= schedule.goodbyeFromIndex
        ? schedule.totalPresents
        : a.presentsBefore + a.served,
    };
  }

  // At stop k: delivering, waiting, or home.
  const next = s[k + 1] as (typeof s)[number] | undefined;
  const inbound = k > 0 ? bearing(slerp(s[k - 1], b, 0.98), b) : 0;
  if (!next) {
    return {
      ...base,
      phase: 'complete',
      lat: b.lat,
      ulon: b.ulon,
      heading: inbound,
      lastIndex: k,
      nextIndex: null,
      legProgress: 1,
      deliveryProgress: 1,
      presentsDelivered: schedule.totalPresents,
    };
  }
  // Zero-delivery hop (goodbye ring): never enter a delivering phase — fly on immediately.
  const instantHop = b.deliveryMs === 0 && next.takeoff <= Math.max(b.depart, b.utc);
  if (instantHop && t >= b.utc && t >= next.takeoff && t < next.utc) {
    const elapsed = t - next.takeoff;
    const f = next.flightMs ? elapsed / next.flightMs : 1;
    const parallel = Math.abs(b.lat - next.lat) < 0.05 && Math.abs(b.lat) < 80 && Math.abs(next.ulon - b.ulon) > 20;
    const ulon = b.ulon + (next.ulon - b.ulon) * f;
    const lat = parallel ? b.lat : slerp(b, next, f).lat;
    const aheadUlon = b.ulon + (next.ulon - b.ulon) * Math.min(1, f + 0.01);
    const aheadLat = parallel ? b.lat : slerp(b, next, Math.min(1, f + 0.01)).lat;
    return {
      ...base,
      phase: 'flying',
      stage: 'cruise',
      lat,
      ulon: parallel ? ulon : unwrapNear(slerp(b, next, f).lon, ulon),
      heading: bearing({ lat, lon: ulon }, { lat: aheadLat, lon: aheadUlon }),
      altitude: 1,
      lastIndex: k,
      nextIndex: k + 1,
      legProgress: f,
      nextArrival: next.utc,
      presentsDelivered: schedule.totalPresents,
    };
  }
  const delivering = b.deliveryMs > 0 && t < b.depart;
  const dp = delivering ? (t - b.utc) / Math.max(1, b.deliveryMs) : 1;
  return {
    ...base,
    phase: delivering ? 'delivering' : 'waiting',
    lat: b.lat,
    ulon: b.ulon,
    heading: inbound,
    lastIndex: k,
    nextIndex: k + 1,
    legProgress: 1,
    deliveryProgress: dp,
    departsAt: next.takeoff,
    nextArrival: next.utc,
    presentsDelivered:
      schedule.goodbyeFromIndex != null && k >= schedule.goodbyeFromIndex - 1
        ? schedule.totalPresents
        : b.presentsBefore + Math.floor(b.served * dp),
  };
}

/** Shift an unwrapped longitude by whole worlds so it sits nearest `refLon`. */
export function nearestCopy(ulon: number, refLon: number): number {
  return ulon + Math.round((refLon - ulon) / 360) * 360;
}
