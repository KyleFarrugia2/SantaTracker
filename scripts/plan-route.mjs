// Route planner: turns scripts/route-stops.txt (unordered list of stops) into the
// ordered data file src/data/route.ts that the app reads.
//
//   node scripts/plan-route.mjs [year]
//
// Input lines: City|Country|lat|lon|IANA zone[|W = waypoint, O = origin]
//
// How it orders and times the stops:
//  1. Group stops by their UTC offset on Christmas Eve; groups fly in offset order
//     (UTC+14 first), so Santa follows local Christmas Eve around the world.
//  2. Inside a group, sweep east -> west in 15-degree longitude strips, choosing each
//     strip's north/south direction to start near where Santa currently is.
//  3. Spread the group's arrivals across 22:35-23:55 local, then push later where
//     needed so every arrival is at least one minute after the previous one
//     (30 s delivery + 30 s minimum flight). Fails if a stop leaves 22:30-00:00.
//
// src/data/route.ts stays the source of truth: you can hand-edit it afterwards, and
// the app re-validates it on every load.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const YEAR = Number(process.argv[2] || new Date().getUTCFullYear());
const WINDOW_START = 22 * 60 + 30;
const SPREAD_START = 22 * 60 + 35;
const SPREAD_LEN = 80;
const STRIP_DEG = 15;
// Zones whose rules changed after the tz database bundled with some Node versions
// (shared with the app). Applied for Christmas Eve if the change is already in force.
const tzFix = JSON.parse(fs.readFileSync(path.join(here, '..', 'src', 'data', 'tz-corrections.json'), 'utf8')).zones;
const FORCED_OFFSETS = Object.fromEntries(
  Object.entries(tzFix).filter(([, c]) => Date.parse(c.since) <= Date.UTC(YEAR, 11, 24)).map(([z, c]) => [z, c.offsetMinutes]),
);

const lines = fs.readFileSync(path.join(here, 'route-stops.txt'), 'utf8').split(/\r?\n/).filter((l) => l.trim());
const stops = lines.map((l) => {
  const [city, country, lat, lon, tz, flag] = l.split('|');
  return { city, country, lat: +lat, lon: +lon, tz, waypoint: flag === 'W', origin: flag === 'O' };
});

const fmts = {};
function offsetAt(ts, tz) {
  if (tz in FORCED_OFFSETS) return FORCED_OFFSETS[tz];
  const f = (fmts[tz] ??= new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
  const p = Object.fromEntries(f.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - Math.floor(ts / 60000) * 60000) / 60000);
}
const base = Date.UTC(YEAR, 11, 24);
for (const s of stops) {
  const guess = offsetAt(base + 23.25 * 3600000 - 12 * 3600000, s.tz);
  s.off = offsetAt(base + 23.25 * 3600000 - guess * 60000, s.tz);
}

const origin = stops.find((s) => s.origin);
const rest = stops.filter((s) => !s.origin);
const groups = new Map();
for (const s of rest) (groups.get(s.off) ?? groups.set(s.off, []).get(s.off)).push(s);
const offsets = [...groups.keys()].sort((a, b) => b - a);

const dist = (a, b) => Math.hypot(a.lat - b.lat, (((a.lon - b.lon + 540) % 360) - 180) * Math.cos(((a.lat + b.lat) / 360) * Math.PI));
let cur = origin ?? rest[0];
const ordered = [];
for (const off of offsets) {
  const g = groups.get(off);
  const ref = cur.lon;
  const strips = new Map();
  for (const s of g) {
    const u = ref + ((((s.lon - ref + 180) % 360) + 360) % 360) - 180; // unwrap near Santa
    const k = Math.floor(u / STRIP_DEG);
    (strips.get(k) ?? strips.set(k, []).get(k)).push(s);
  }
  const sorted = [];
  for (const k of [...strips.keys()].sort((a, b) => b - a)) {
    const strip = strips.get(k).sort((a, b) => b.lat - a.lat); // north -> south
    if (dist(cur, strip[strip.length - 1]) < dist(cur, strip[0])) strip.reverse();
    sorted.push(...strip);
    cur = strip[strip.length - 1];
  }
  sorted.forEach((s, j) => (s.ideal = Math.round(SPREAD_START + ((j + 0.5) * SPREAD_LEN) / sorted.length) - off));
  ordered.push(...sorted);
}

const errors = [];
let prev = -Infinity;
for (const s of ordered) {
  s.utcMin = Math.max(s.ideal, prev + 1);
  s.localMin = s.utcMin + s.off;
  if (s.localMin < WINDOW_START || s.localMin >= 24 * 60) errors.push(`${s.city}: local ${s.localMin} min is outside 22:30-00:00`);
  prev = s.utcMin;
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const rows = [];
if (origin) {
  const firstUtc = ordered[0].utcMin;
  rows.push({ ...origin, local: hm(firstUtc - 75 + origin.off) }); // depart 75 min before the first arrival
}
for (const s of ordered) rows.push({ ...s, local: hm(s.localMin) });

const q = (v) => JSON.stringify(v);
const body = rows
  .map((s) => {
    const line = `  { city: ${q(s.city)}, country: ${q(s.country)}, lat: ${s.lat}, lon: ${s.lon}, timeZone: ${q(s.tz)}, localArrival: ${q(s.local)}${s.waypoint ? ', waypoint: true' : ''}${s.origin ? ', origin: true' : ''} },`;
    return line;
  })
  .join('\n');

const routeFile = path.join(here, '..', 'src', 'data', 'route.ts');
const src = fs.readFileSync(routeFile, 'utf8');
const head = src.slice(0, src.indexOf('export const ROUTE'));
fs.writeFileSync(routeFile, `${head}export const ROUTE: RouteStopInput[] = [\n${body}\n];\n`);
const countries = rows.filter((r) => !r.waypoint && !r.origin).length;
console.log(`Wrote ${rows.length} entries (${countries} country stops, ${rows.length - countries - (origin ? 1 : 0)} waypoints) for ${YEAR} in ${offsets.length} time-zone groups.`);
