import { zonedToUtc } from './route/time';

/**
 * Admin login (bottom-right button). Visitors never see the developer timeline;
 * an admin who signs in gets it. The panel code lives in src/dev/ and is only
 * fetched after login. Set to false to remove the Admin button entirely.
 */
export const ADMIN_LOGIN = true;

/**
 * The tracker is open every year from Dec 20 12:00 to Dec 28 12:00 CET (Europe/Paris
 * is on CET, UTC+1, in December). Outside that window visitors see the lock screen
 * counting down to the next opening. Admins can still log in to preview.
 */
export const SEASON = {
  opens: { month: 12, day: 20, hour: 12, minute: 0 },
  closes: { month: 12, day: 28, hour: 12, minute: 0 },
  timeZone: 'Europe/Paris',
} as const;

/**
 * Which Christmas Eve to schedule. 'auto' follows the season: this year's trip until
 * the site closes on Dec 28, then next year's (shown behind the lock until it opens).
 */
export const TRIP_YEAR: number | 'auto' = 'auto';

/** Keyless dark basemap (Esri Canvas) plus a separate labels layer drawn above the route. */
export const TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
export const LABELS_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';
export const TILE_ATTRIBUTION = 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors';

export interface Season {
  /** Christmas Eve this season belongs to. */
  year: number;
  opensAt: number;
  closesAt: number;
  /** True between opening and closing. */
  open: boolean;
}

/** The current or next tracker season for a moment in time. Repeats every year. */
export function seasonFor(now: number = Date.now()): Season {
  const at = (year: number, p: { month: number; day: number; hour: number; minute: number }) => zonedToUtc(year, p.month, p.day, p.hour, p.minute, SEASON.timeZone);
  let year = new Date(now).getUTCFullYear();
  if (now >= at(year, SEASON.closes)) year += 1; // after Dec 28: count down to next year
  const opensAt = at(year, SEASON.opens);
  const closesAt = at(year, SEASON.closes);
  return { year, opensAt, closesAt, open: now >= opensAt && now < closesAt };
}

export function resolveTripYear(now: number = Date.now()): number {
  return TRIP_YEAR === 'auto' ? seasonFor(now).year : TRIP_YEAR;
}
