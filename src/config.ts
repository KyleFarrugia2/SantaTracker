import { nextPracticeWindow, practiceDestination, practiceWindowAt } from './route/practice';
import { zonedToUtc } from './route/time';

/**
 * Admin login (bottom-right button). Visitors never see the developer timeline;
 * an admin who signs in gets it. The panel code lives in src/dev/ and is only
 * fetched after login. Set to false to remove the Admin button entirely.
 */
export const ADMIN_LOGIN = true;

/**
 * Christmas map unlocks Dec 23 23:59 CET and stays open through Dec 28 noon.
 * Practice nights run every other evening until Dec 19; the map unlocks for
 * everyone 5 hours before each practice take-off. From Dec 20 the lock screen
 * switches to a single countdown to Christmas map unlock.
 */
export const SEASON = {
  /** After this instant the lock shows only "Map unlocks in". */
  practiceEnds: { month: 12, day: 20, hour: 0, minute: 0 },
  opens: { month: 12, day: 23, hour: 23, minute: 59 },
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

export type AccessMode = 'practice' | 'christmas';

/** What the lock screen should emphasise. */
export type LockPhase = 'dual' | 'unlock';

export interface Season {
  /** Christmas Eve this season belongs to. */
  year: number;
  /** Next time the map unlocks (countdown / auto-start target when locked). */
  opensAt: number;
  /** When the current or next open window ends. */
  closesAt: number;
  /** True while visitors may see the map. */
  open: boolean;
  /** What is live right now, or what the next unlock will show. */
  mode: AccessMode;
  /** Lock UI: dual takeoff+practice timers, or single map-unlock timer. */
  lockPhase: LockPhase;
  /** Next practice take-off (dual phase only). */
  nextPracticeAt: number | null;
  /** Practice circuit name for the lock screen. */
  practiceName: string | null;
  /** Short list of where the next practice is headed. */
  practiceWhere: string | null;
  /** Christmas Eve launch from the route (always set for the trip year). */
  takeoffAt: number | null;
}

function practiceCopy(routeIndex: number | null): { practiceName: string | null; practiceWhere: string | null } {
  if (routeIndex == null) return { practiceName: null, practiceWhere: null };
  const d = practiceDestination(routeIndex);
  return { practiceName: d.name, practiceWhere: d.where };
}

function at(year: number, p: { month: number; day: number; hour: number; minute: number }): number {
  return zonedToUtc(year, p.month, p.day, p.hour, p.minute, SEASON.timeZone);
}

function christmasBounds(year: number): { opensAt: number; closesAt: number; practiceEndsAt: number } {
  return {
    opensAt: at(year, SEASON.opens),
    closesAt: at(year, SEASON.closes),
    practiceEndsAt: at(year, SEASON.practiceEnds),
  };
}

/** Christmas year for a moment: after Dec 28 close, roll to next year. */
export function tripYearAt(now: number = Date.now()): number {
  let year = new Date(now).getUTCFullYear();
  if (now >= christmasBounds(year).closesAt) year += 1;
  return year;
}

/**
 * Map access for a moment in time: practice nights every 2 days through Dec 19
 * (map unlocks 5 hours before each launch), then locked until Dec 23 23:59 CET,
 * then open through Dec 28 noon.
 */
export function seasonFor(now: number = Date.now(), takeoffAt: number | null = null): Season {
  const year = tripYearAt(now);
  const xmas = christmasBounds(year);
  const practice = practiceWindowAt(now, year);
  const nextPractice = nextPracticeWindow(now, year);
  const lockPhase: LockPhase = now >= xmas.practiceEndsAt ? 'unlock' : 'dual';

  if (practice) {
    return {
      year,
      opensAt: practice.unlockAt,
      closesAt: practice.closesAt,
      open: true,
      mode: 'practice',
      lockPhase,
      nextPracticeAt: practice.opensAt,
      ...practiceCopy(practice.routeIndex),
      takeoffAt,
    };
  }
  if (now >= xmas.opensAt && now < xmas.closesAt) {
    return {
      year,
      opensAt: xmas.opensAt,
      closesAt: xmas.closesAt,
      open: true,
      mode: 'christmas',
      lockPhase: 'unlock',
      nextPracticeAt: null,
      practiceName: null,
      practiceWhere: null,
      takeoffAt,
    };
  }

  if (lockPhase === 'dual' && nextPractice && nextPractice.unlockAt < xmas.opensAt) {
    return {
      year,
      opensAt: nextPractice.unlockAt,
      closesAt: nextPractice.closesAt,
      open: false,
      mode: 'practice',
      lockPhase: 'dual',
      nextPracticeAt: nextPractice.opensAt,
      ...practiceCopy(nextPractice.routeIndex),
      takeoffAt,
    };
  }

  return {
    year,
    opensAt: xmas.opensAt,
    closesAt: xmas.closesAt,
    open: false,
    mode: 'christmas',
    lockPhase: 'unlock',
    nextPracticeAt: null,
    practiceName: null,
    practiceWhere: null,
    takeoffAt,
  };
}

export function resolveTripYear(now: number = Date.now()): number {
  return TRIP_YEAR === 'auto' ? tripYearAt(now) : TRIP_YEAR;
}
