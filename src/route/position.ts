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
    const st = stageMs(b.flightMs);
    const stage: FlightStage = elapsed < st ? 'departure' : b.utc - t < st ? 'arrival' : 'cruise';
    const altitude = stage === 'departure' ? smooth(elapsed / st) : stage === 'arrival' ? smooth((b.utc - t) / st) : 1;
    const p = slerp(a, b, f);
    const ahead = slerp(a, b, Math.min(1, f + 0.01));
    const heading = f < 0.99 ? bearing(p, ahead) : bearing(slerp(a, b, 0.98), b);
    return {
      ...base,
      phase: 'flying',
      stage,
      lat: p.lat,
      ulon: unwrapNear(p.lon, a.ulon + (b.ulon - a.ulon) * f),
      heading,
      altitude,
      lastIndex: k - 1,
      nextIndex: k,
      legProgress: f,
      nextArrival: b.utc,
      presentsDelivered: a.presentsBefore + a.served,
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
  const delivering = t < b.depart;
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
    presentsDelivered: b.presentsBefore + Math.floor(b.served * dp),
  };
}

/** Shift an unwrapped longitude by whole worlds so it sits nearest `refLon`. */
export function nearestCopy(ulon: number, refLon: number): number {
  return ulon + Math.round((refLon - ulon) / 360) * 360;
}
