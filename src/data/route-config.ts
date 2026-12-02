/**
 * Planner settings. Change these and run `npm run plan-route -- <year>` to regenerate
 * src/data/routes/route-<year>.json.
 */
export const ROUTE_CONFIG = {
  /** Sleigh cruising speed used for every flight (great-circle distance / speed). */
  cruiseKmh: 36_000,
  /** Every country's main stop aims for this local time on December 24. */
  targetLocal: { hour: 23, minute: 10 },
  /** Acceptable local arrival window: 22:45 on Dec 24 up to 00:00 at the start of Dec 25. */
  windowStart: { hour: 22, minute: 45 },
  /** "Close to target" threshold for reporting. */
  nearTargetMinutes: 10,
  /**
   * Delivery time at a stop grows with the population it serves:
   * seconds = clamp(baseSec + perSqrtMillion * sqrt(served / 1e6), minSec, maxSec).
   * 7k people ≈ 21 s, 1M ≈ 30 s, 25M ≈ 70 s, 100M+ ≈ 2.5 min (capped).
   */
  delivery: { baseSec: 20, perSqrtMillion: 10, minSec: 20, maxSec: 150 },
  /** Launch and landing point. True pole (the 2D map draws it at the top edge). */
  origin: { id: 'north-pole', city: 'North Pole', country: 'Arctic', lat: 90, lon: -157.4278, timeZone: 'UTC' },
  /** Santa leaves the North Pole this long before he must leave to reach the first stop. */
  preflightMinutes: 0,
} as const;

export type RouteConfig = typeof ROUTE_CONFIG;
