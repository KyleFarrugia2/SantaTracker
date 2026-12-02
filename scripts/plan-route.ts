/**
 * Generate the route file for one or more Christmas years:
 *   npm run plan-route -- 2026 2027
 * Writes src/data/routes/route-<year>.json (all event times in UTC) and prints the
 * coverage / window report. Pass --speed=<km/h> to try another cruising speed without
 * editing src/data/route-config.ts (the file is not written in that case).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { ROUTE_CONFIG } from '../src/data/route-config';
import { planRoute } from '../src/route/plan';
import { formatOffset } from '../src/route/time';

const args = process.argv.slice(2);
const speedArg = args.find((a) => a.startsWith('--speed='));
const years = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
if (!years.length) years.push(new Date().getUTCFullYear());
const cfg = speedArg ? { ...ROUTE_CONFIG, cruiseKmh: Number(speedArg.split('=')[1]) } : ROUTE_CONFIG;

for (const year of years) {
  const route = planRoute(year, cfg);
  const r = route.report;
  console.log(`\n=== ${year} · cruise ${cfg.cruiseKmh.toLocaleString('en-US')} km/h ===`);
  console.log(`stops ${r.stops} (countries ${r.countriesCovered}/195, territories ${r.territories}), dropped optional: ${route.dropped.length}`);
  console.log(`in window: ${r.inWindow}/${r.stops}; within ±${r.nearTargetMinutes} min of 23:10: ${r.withinNearTarget}/${r.stops}`);
  console.log(`flight ${r.totalFlightKm.toLocaleString('en-US')} km; served ${r.totalServed.toLocaleString('en-US')} of world total ${r.worldTotal.toLocaleString('en-US')}`);
  console.log(`first arrival ${r.firstArrival}, last departure ${r.lastDeparture}`);
  for (const d of route.dropped) console.log(`  dropped ${d.city} (${d.country}): ${d.reason}`);
  for (const m of r.misses) console.log(`  MISS ${m.city} (${m.country}) arrives ${m.localArrival} local: ${m.reason}`);
  if (!speedArg) {
    mkdirSync(new URL('../src/data/routes/', import.meta.url), { recursive: true });
    writeFileSync(new URL(`../src/data/routes/route-${year}.json`, import.meta.url), JSON.stringify(route, null, 1) + '\n');
    console.log(`wrote src/data/routes/route-${year}.json (${route.events.length} events)`);
  }
  if (args.includes('--groups')) {
    const groups = new Map<number, { n: number; first: string; last: string; spanMin: number }>();
    for (const e of route.events.slice(1, -1)) {
      const g = groups.get(e.utcOffset) ?? { n: 0, first: e.localArrival, last: e.localArrival, spanMin: 0 };
      g.n++;
      g.last = e.localArrival;
      groups.set(e.utcOffset, g);
    }
    for (const [off, g] of groups) console.log(`  ${formatOffset(off).padEnd(10)} ${String(g.n).padStart(3)} stops  ${g.first} → ${g.last}`);
  }
}
