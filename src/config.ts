/**
 * Admin login (bottom-right button). Visitors never see the developer timeline;
 * an admin who signs in gets it. The panel code lives in src/dev/ and is only
 * fetched after login. Set to false to remove the Admin button entirely.
 */
export const ADMIN_LOGIN = true;

/**
 * Before this moment visitors only see the lock screen ("Take-off Map will unlock in").
 * Dec 20, 12:00 CET (Europe/Paris is on CET, UTC+1, in December) of the trip year.
 * Admins can still log in from the lock screen to preview the tracker.
 */
export const UNLOCK = { month: 12, day: 20, hour: 12, minute: 0, timeZone: 'Europe/Paris', label: '12:00 CET' } as const;

/**
 * Which Christmas Eve to schedule. 'auto' uses the current UTC calendar year,
 * so after Dec 25 the trip stays complete until the new year rolls over.
 */
export const TRIP_YEAR: number | 'auto' = 'auto';

/** Keyless dark basemap (Esri Canvas) plus a separate labels layer drawn above the route. */
export const TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
export const LABELS_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';
export const TILE_ATTRIBUTION = 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors';

export function resolveTripYear(now: number = Date.now()): number {
  return TRIP_YEAR === 'auto' ? new Date(now).getUTCFullYear() : TRIP_YEAR;
}
