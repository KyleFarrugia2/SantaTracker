/** Time-zone helpers built on Intl, so they use the runtime's real tz database. */
import corrections from '../data/tz-corrections.json';

/**
 * Rule changes newer than the tz database some browsers/Node versions ship with
 * (see src/data/tz-corrections.json). From `since` onwards the zone uses a fixed
 * offset, so every runtime agrees on the same schedule.
 */
const TZ_CORRECTIONS: Record<string, { since: number; offset: number }> = Object.fromEntries(
  Object.entries(corrections.zones as Record<string, { since: string; offsetMinutes: number }>).map(([zone, c]) => [
    zone,
    { since: Date.parse(c.since), offset: c.offsetMinutes },
  ]),
);

function correction(utcMs: number, timeZone: string): number | null {
  const c = TZ_CORRECTIONS[timeZone];
  return c && utcMs >= c.since ? c.offset : null;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Wall-clock parts of a UTC instant in the given zone. */
export function localParts(utcMs: number, timeZone: string): LocalParts {
  const fixed = correction(utcMs, timeZone);
  if (fixed !== null) {
    const d = new Date(utcMs + fixed * 60000);
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds() };
  }
  const p: Record<string, string> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(utcMs))) p[part.type] = part.value;
  return {
    year: +p.year,
    month: +p.month,
    day: +p.day,
    hour: +p.hour % 24,
    minute: +p.minute,
    second: +p.second,
  };
}

/** UTC offset of a zone at an instant, in minutes (e.g. +345 for Nepal). */
export function offsetMinutes(utcMs: number, timeZone: string): number {
  const l = localParts(utcMs, timeZone);
  const asUtc = Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute, l.second);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

/** Convert a wall-clock time in a zone to a UTC timestamp (handles DST). */
export function zonedToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  let utc = naive - offsetMinutes(naive, timeZone) * 60000;
  // Second pass corrects for an offset change between the naive guess and the result.
  const off2 = offsetMinutes(utc, timeZone);
  utc = naive - off2 * 60000;
  return utc;
}

export function formatOffset(mins: number): string {
  const sign = mins >= 0 ? '+' : '−';
  const a = Math.abs(mins);
  const h = Math.floor(a / 60);
  const m = a % 60;
  return `UTC${sign}${h}${m ? ':' + String(m).padStart(2, '0') : ''}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** "Dec 24 09:30" in UTC. */
export function formatUtc(ms: number, withSeconds = false): string {
  const d = new Date(ms);
  const s = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return withSeconds ? `${s}:${pad(d.getUTCSeconds())}` : s;
}

/** "Dec 24 23:30" in the given zone. */
export function formatLocal(ms: number, timeZone: string): string {
  const l = localParts(ms, timeZone);
  return `${MONTHS[l.month - 1]} ${l.day} ${pad(l.hour)}:${pad(l.minute)}`;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}h ${pad(m)}m` : m ? `${m}m ${pad(s)}s` : `${s}s`;
}
