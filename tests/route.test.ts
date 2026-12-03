import { describe, expect, it } from 'vitest';
import { SimClock } from '../src/clock';
import { seasonFor } from '../src/config';
import { CATALOG } from '../src/data/catalog';
import { COUNTRIES } from '../src/data/countries';
import { LOCAL, NATIONAL, TERRITORIES, WORLD_TOTAL } from '../src/data/population';
import { ROUTE_CONFIG } from '../src/data/route-config';
import { bearing, distanceKm } from '../src/route/geo';
import { withGoodbyeRun, GOODBYE, deliveryEndOf } from '../src/route/goodbye';
import { planRoute } from '../src/route/plan';
import { nearestCopy, santaStateAt } from '../src/route/position';
import { buildPracticeSchedule, PRACTICE, PRACTICE_ROUTES, practiceWindows } from '../src/route/practice';
import { buildSchedule, loadRoute, ROUTE_YEARS } from '../src/route/schedule';
import { localParts, zonedToUtc } from '../src/route/time';
import route2026 from '../src/data/routes/route-2026.json';
import type { RouteFile } from '../src/route/plan';

const file = route2026 as unknown as RouteFile;
const s = buildSchedule(file);
/** Every delivery stop: not the North Pole launch, not the flight home. */
const drops = s.stops.filter((x) => x.role !== 'origin' && x.role !== 'home');
const localMinutes = (utc: number, tz: string) => {
  const l = localParts(utc, tz);
  return { ...l, mins: l.hour * 60 + l.minute + l.second / 60 };
};

describe('route file', () => {
  it('is up to date: the planner reproduces the committed file exactly (deterministic)', () => {
    expect(JSON.parse(JSON.stringify(planRoute(2026)))).toEqual(file);
  });

  it('exists for every year the site may show, and validates cleanly', async () => {
    expect(ROUTE_YEARS).toEqual(expect.arrayContaining([2026, 2027, 2028]));
    for (const y of ROUTE_YEARS) {
      const sched = buildSchedule(await loadRoute(y));
      expect(sched.year).toBe(y);
      expect(sched.errors).toEqual([]);
    }
  });
});

describe('coverage', () => {
  it('uses the 195-country list (193 UN members + Palestine + Vatican), each with exactly one main stop', () => {
    expect(COUNTRIES).toHaveLength(195);
    expect(new Set(COUNTRIES).size).toBe(195);
    const mains = drops.filter((x) => x.role === 'main').map((x) => x.country);
    expect(mains.sort()).toEqual([...COUNTRIES].sort());
    expect(s.coveredCountries).toBe(195);
  });

  it('every regional stop belongs to a listed country; territories are counted separately', () => {
    for (const x of drops) {
      if (x.role === 'regional') expect(COUNTRIES).toContain(x.country);
      if (x.role === 'territory') {
        expect(TERRITORIES.has(x.country)).toBe(true);
        expect(COUNTRIES).not.toContain(x.country);
      }
    }
    expect(s.territories).toBe(TERRITORIES.size);
  });

  it('starts and finishes at the North Pole, first stop is Kiritimati (UTC+14)', () => {
    expect(s.stops[0]).toMatchObject({ role: 'origin', lat: 90 });
    expect(s.stops.at(-1)).toMatchObject({ role: 'home', lat: 90 });
    expect(s.stops[1]).toMatchObject({ id: 'kiritimati', timeZone: 'Pacific/Kiritimati', utcOffset: 840 });
  });

  it('only optional regional stops are ever dropped', () => {
    const ids = new Set(drops.map((x) => x.id));
    for (const c of CATALOG) if (c.role !== 'regional') expect(ids.has(c.id), c.id).toBe(true);
    for (const d of s.dropped) expect(CATALOG.find((c) => c.id === d.id)?.role).toBe('regional');
    expect(drops.length + s.dropped.length).toBe(CATALOG.length);
  });

  it('keeps moving: no parking between stops, so Santa never dashes then waits', () => {
    // Every flight (except the launch from the North Pole) starts as the previous delivery ends.
    for (let k = 2; k < s.stops.length; k++) expect(s.stops[k].takeoff).toBe(s.stops[k - 1].depart);
    const flights = drops.slice(1).map((x) => x.flightMs).sort((a, b) => a - b);
    expect(flights[Math.floor(flights.length / 2)]).toBeGreaterThanOrEqual(45_000); // median flight
  });

  it('visits everywhere: no stop is dropped and nothing misses its window', () => {
    expect(s.dropped).toEqual([]);
    expect(file.report.misses).toEqual([]);
    expect(drops.length).toBe(CATALOG.length);
    for (const id of ['palermo', 'cagliari', 'ajaccio', 'palma', 'heraklion', 'taipei', 'pristina', 'stanley']) {
      expect(drops.some((x) => x.id === id), id).toBe(true);
    }
  });
});

describe('timing', () => {
  it('every stop arrives 22:45 Dec 24 – 00:00 Dec 25 in its own time zone', () => {
    for (const x of drops) {
      const l = localMinutes(x.utc, x.timeZone);
      const ok = (l.month === 12 && l.day === 24 && l.mins >= 22 * 60 + 45) || (l.month === 12 && l.day === 25 && l.mins === 0);
      expect(ok, `${x.city} ${l.day} ${l.hour}:${l.minute}`).toBe(true);
    }
    expect(s.report.misses).toEqual([]);
    expect(s.report.inWindow).toBe(drops.length);
  });

  it('arrivals are spread through the window around 23:10 (paced, not bunched)', () => {
    const near = drops.filter((x) => Math.abs(x.minutesFromTarget) <= 10).length;
    expect(near).toBe(s.report.withinNearTarget);
    // Pacing trades exact 23:10 arrivals for continuous flight; most still land within 30 min.
    expect(drops.filter((x) => Math.abs(x.minutesFromTarget) <= 30).length / drops.length).toBeGreaterThan(0.75);
  });

  it('flights never beat cruising speed, in order, never overlapping', () => {
    for (let k = 1; k < s.stops.length; k++) {
      const a = s.stops[k - 1];
      const b = s.stops[k];
      const km = distanceKm(a, b);
      expect(b.flightMs).toBeGreaterThanOrEqual((km / s.cruiseKmh) * 3_600_000 - 1000);
      expect(b.takeoff).toBeGreaterThanOrEqual(a.depart);
      expect(b.utc - b.takeoff).toBe(b.flightMs);
      expect(b.depart - b.utc).toBe(b.deliveryMs);
    }
  });

  it('delivery takes longer for bigger populations', () => {
    const d = ROUTE_CONFIG.delivery;
    for (const x of drops) {
      const exp = Math.round(Math.min(d.maxSec, Math.max(d.minSec, d.baseSec + d.perSqrtMillion * Math.sqrt(x.served / 1e6))));
      expect(x.deliverySeconds).toBe(exp);
    }
    const china = drops.find((x) => x.country === 'China' && x.role === 'main')!;
    expect(china.deliverySeconds).toBeGreaterThan(s.stops[1].deliverySeconds);
  });

  it('uses real tz rules: half-hour and quarter-hour offsets', () => {
    const off = (country: string) => drops.find((x) => x.country === country && x.role === 'main')!.utcOffset;
    expect(off('India')).toBe(330);
    expect(off('Nepal')).toBe(345);
    expect(drops.find((x) => x.id === 'waitangi' || x.city.startsWith('Waitangi'))!.utcOffset).toBe(825); // Chatham +13:45
    expect(off('Iran')).toBe(210);
  });
});

describe('population', () => {
  it('Kiribati: Kiritimati shows its island figure, the country its national figure', () => {
    const kir = drops.filter((x) => x.country === 'Kiribati');
    expect(kir.map((x) => x.id)).toEqual(expect.arrayContaining(['kiritimati', 'kanton']));
    const kiri = kir.find((x) => x.id === 'kiritimati')!;
    expect(kiri.local).toMatchObject({ population: LOCAL.get('kiritimati')!.population, year: 2020 });
    expect(kiri.served).toBe(kiri.local!.population);
    expect(kiri.national!.population).toBe(NATIONAL.get('Kiribati')!.population);
    expect(kiri.national!.source).toMatch(/World Bank/);
    expect(kir.reduce((a, x) => a + x.served, 0)).toBe(NATIONAL.get('Kiribati')!.population);
  });

  it('each country is counted once: its stops serve exactly its national figure', () => {
    const served = new Map<string, number>();
    for (const x of drops) served.set(x.country, (served.get(x.country) ?? 0) + x.served);
    for (const c of COUNTRIES) expect(served.get(c), c).toBe(NATIONAL.get(c)!.population);
    for (const [t, f] of TERRITORIES) expect(served.get(t), t).toBe(f.population);
    expect(s.totalPresents).toBe(WORLD_TOTAL);
  });

  it('every national figure has a dated source', () => {
    for (const f of [...NATIONAL.values(), ...TERRITORIES.values()]) {
      expect(f.population).toBeGreaterThan(0);
      expect(f.year).toBeGreaterThanOrEqual(2024);
      expect(f.source.length).toBeGreaterThan(10);
      expect(f.url).toMatch(/^https:\/\//);
    }
  });

  it('local figures are blank unless sourced', () => {
    for (const x of drops) {
      if (x.local) expect(LOCAL.get(x.id)).toBeDefined();
      else expect(LOCAL.has(x.id)).toBe(false);
    }
  });
});

describe('position over time', () => {
  it('holds at the North Pole before launch and after landing back home', () => {
    expect(santaStateAt(s, s.start - 1)).toMatchObject({ phase: 'prelaunch', lat: 90, presentsDelivered: 0 });
    expect(santaStateAt(s, s.end)).toMatchObject({ phase: 'complete', lat: 90, presentsDelivered: s.totalPresents });
  });

  it('is deterministic: a fresh build gives the same state for the same time', () => {
    const t = s.start + 7.3 * 3600_000;
    expect(santaStateAt(buildSchedule(file), t)).toEqual(santaStateAt(s, t));
  });

  it('jumping to each arrival puts Santa on that stop, delivering', () => {
    for (const x of drops) {
      const st = santaStateAt(s, x.utc);
      expect(st.phase).toBe('delivering');
      expect(st.lastIndex).toBe(x.index);
      expect(st.lat).toBeCloseTo(x.lat, 6);
      expect(st.ulon).toBeCloseTo(x.ulon, 6);
    }
  });

  it('runs the flight stages and delivery phases in order on every leg', () => {
    for (const x of drops) {
      // Rome -> Vatican City is 3.6 km: under half a second, so it rounds to a 0 s hop.
      if (x.flightMs > 0) {
        const mid = santaStateAt(s, x.takeoff + x.flightMs / 2);
        expect(mid.phase).toBe('flying');
        expect(mid.nextIndex).toBe(x.index);
      }
      if (x.flightMs > 10_000) {
        expect(santaStateAt(s, x.takeoff + 100).stage).toBe('departure');
        expect(santaStateAt(s, x.utc - 100).stage).toBe('arrival');
      }
      expect(santaStateAt(s, x.utc + x.deliveryMs / 2).deliveryProgress).toBeCloseTo(0.5, 2);
      const next = s.stops[x.index + 1];
      if (next.takeoff > x.depart) expect(santaStateAt(s, x.depart).phase).toBe('waiting');
    }
  });

  it('scrubbing the whole trip visits every stop in order, presents never go down', () => {
    let last = -1;
    let presents = 0;
    for (let t = s.start; t <= s.end + 5000; t += 5000) {
      const st = santaStateAt(s, t);
      expect(st.presentsDelivered).toBeGreaterThanOrEqual(presents);
      presents = st.presentsDelivered;
      if (st.lastIndex !== null) {
        expect(st.lastIndex).toBeGreaterThanOrEqual(last);
        last = st.lastIndex;
      }
    }
    expect(last).toBe(s.stops.length - 1);
    expect(presents).toBe(WORLD_TOTAL);
  });

  it('takes the short way across the date line, without jumps', () => {
    let prev = santaStateAt(s, s.start);
    for (let t = s.start; t <= s.end; t += 2000) {
      const st = santaStateAt(s, t);
      if (prev.lat < 89 && st.lat < 89) expect(Math.abs(st.ulon - prev.ulon)).toBeLessThan(10);
      prev = st;
    }
    for (let k = 1; k < s.stops.length; k++) expect(Math.abs(s.stops[k].ulon - s.stops[k - 1].ulon)).toBeLessThanOrEqual(180);
  });

  it('marker copy selection stays continuous when following across the date line', () => {
    let ref = s.stops[1].ulon;
    for (let t = s.start; t < s.end; t += 30_000) {
      const lon = nearestCopy(santaStateAt(s, t).ulon, ref);
      expect(Math.abs(lon - ref)).toBeLessThanOrEqual(180);
      ref = lon;
    }
  });
});

describe('clock: preview vs live', () => {
  it('Go Live restores the real-time position and keeps preview time separate', () => {
    let now = s.start + 5 * 3600_000;
    const clock = new SimClock(s.start, s.end, () => now);
    expect(clock.isWithinLiveWindow()).toBe(true);
    clock.seek(s.stops[150].utc);
    expect(clock.mode).toBe('preview');
    expect(santaStateAt(s, clock.time()).lastIndex).toBe(150);
    now += 90_000;
    clock.goLive();
    expect(clock.time()).toBe(now);
    expect(clock.previewTime).toBe(s.stops[150].utc);
  });

  it('plays the full route at 600x and stops at the end', () => {
    const clock = new SimClock(s.start, s.end, () => 0);
    clock.seek(s.start);
    clock.setSpeed(600);
    clock.setPlaying(true);
    let frame = 0;
    clock.tick(frame);
    while (clock.playing && frame < 1e7) clock.tick((frame += 16));
    expect(clock.previewTime).toBe(s.end);
    expect(frame / 1000).toBeGreaterThan(100);
    expect(frame / 1000).toBeLessThan(200);
  });
});

describe('yearly season', () => {
  it('practice nights until Dec 19, unlock timer from Dec 20, map opens Dec 23 23:59 CET', async () => {
    for (const year of [2026, 2027, 2028, 2030]) {
      const xmasOpen = Date.UTC(year, 11, 23, 22, 59); // 23:59 CET
      const xmasClose = Date.UTC(year, 11, 28, 11, 0);
      // Practice nights are timed for each circuit's own night (see practice.ts).
      const nights = practiceWindows(year);
      const firstLaunch = nights[0]!.opensAt;
      const firstUnlock = firstLaunch - 5 * 3600_000; // 5 hours before launch
      // After the Dec 19 night lands, only the unlock countdown remains.
      const afterPractice = Math.max(nights.at(-1)!.closesAt, Date.UTC(year, 11, 19, 23, 0));

      expect(seasonFor(Date.UTC(year, 0, 1))).toMatchObject({
        year,
        opensAt: firstUnlock,
        open: false,
        mode: 'practice',
        lockPhase: 'dual',
      });
      expect(seasonFor(firstUnlock - 1).open).toBe(false);
      expect(seasonFor(firstUnlock)).toMatchObject({ year, open: true, mode: 'practice' });
      expect(seasonFor(firstLaunch)).toMatchObject({ year, open: true, mode: 'practice' });
      expect(seasonFor(afterPractice)).toMatchObject({ open: false, lockPhase: 'unlock', opensAt: xmasOpen });
      expect(seasonFor(xmasOpen - 1).open).toBe(false);
      expect(seasonFor(xmasOpen)).toMatchObject({ year, open: true, mode: 'christmas' });
      expect(seasonFor(xmasClose - 1)).toMatchObject({ year, open: true, mode: 'christmas' });
      expect(seasonFor(xmasClose)).toMatchObject({ year: year + 1, open: false });

      if (ROUTE_YEARS.includes(year)) {
        const sched = withGoodbyeRun(buildSchedule(await loadRoute(year)));
        expect(sched.start).toBeGreaterThan(xmasOpen);
        expect(sched.end).toBeLessThan(xmasClose);
      }
    }
  });
});

describe('december practice runs', () => {
  it('has five routes that rotate run after run through Dec 19', () => {
    expect(PRACTICE_ROUTES).toHaveLength(5);
    const windows = practiceWindows(2026);
    expect(windows.map((w) => w.day)).toEqual([...PRACTICE.days]);
    expect(windows.map((w) => w.routeIndex)).toEqual(windows.map((_, i) => i % 5));
    for (const [i, w] of windows.entries()) {
      expect(w.unlockAt).toBe(w.opensAt - PRACTICE.unlockHoursBefore * 3_600_000);
      if (i > 0) expect(w.unlockAt).toBeGreaterThan(windows[i - 1]!.closesAt); // nights never overlap
      const sched = buildPracticeSchedule(w);
      expect(sched.practiceRouteIndex).toBe(w.routeIndex);
      expect(sched.practiceLabel).toBe(PRACTICE_ROUTES[w.routeIndex].name);
      expect(sched.start).toBe(w.opensAt);
      expect(santaStateAt(sched, w.unlockAt + 60_000).phase).toBe('prelaunch');
      const samples = [5, 60, 120].map((min) => santaStateAt(sched, w.opensAt + min * 60_000));
      expect(samples.some((s) => s.phase === 'flying')).toBe(true);
      for (const s of samples) expect(s.lat).toBeGreaterThan(50);
    }
  });

  it('flies at night: every town is reached between 22:00 and 05:00 local, mostly near midnight', () => {
    for (const w of practiceWindows(2026)) {
      const sched = buildPracticeSchedule(w);
      const towns = sched.stops.filter((s) => s.role !== 'origin' && s.role !== 'home');
      for (const s of towns) {
        const l = localParts(s.utc, s.timeZone);
        const mins = l.hour * 60 + l.minute;
        const night = mins >= 22 * 60 || mins < 5 * 60;
        expect(night, `${PRACTICE_ROUTES[w.routeIndex].name}: ${s.city} at ${s.localArrival} local`).toBe(true);
        expect(s.localArrival.slice(0, 5)).toBe(`${String(l.hour).padStart(2, '0')}:${String(l.minute).padStart(2, '0')}`);
      }
      const nearMidnight = towns.filter((s) => {
        const l = localParts(s.utc, s.timeZone);
        const m = l.hour * 60 + l.minute;
        return m >= 23 * 60 || m <= 2 * 60;
      });
      expect(nearMidnight.length / towns.length).toBeGreaterThanOrEqual(0.5);
    }
  });

  it('never parks: short sleigh checks, each flight starts as the check ends, never above cruise', () => {
    for (const w of practiceWindows(2026).slice(0, 5)) {
      const sched = buildPracticeSchedule(w);
      for (let k = 1; k < sched.stops.length; k++) {
        const a = sched.stops[k - 1]!;
        const b = sched.stops[k]!;
        expect(b.takeoff).toBe(a.depart);
        expect(b.deliveryMs).toBeLessThanOrEqual(30_000);
        expect(b.flightMs).toBeGreaterThanOrEqual((distanceKm(a, b) / PRACTICE.cruiseKmh) * 3_600_000 - 1000);
      }
      // The pole is a fixed place: launch and landing are both the North Pole at lat 90.
      expect(sched.stops[0]).toMatchObject({ role: 'origin', lat: 90 });
      expect(sched.stops.at(-1)).toMatchObject({ role: 'home', lat: 90 });
    }
  });

  it('returns home by window end on every circuit', () => {
    for (const w of practiceWindows(2026).slice(0, 5)) {
      const sched = buildPracticeSchedule(w);
      expect(sched.end).toBe(w.closesAt);
      const done = santaStateAt(sched, sched.end);
      expect(done.phase).toBe('complete');
      expect(done.lat).toBe(90);
    }
  });
});

describe('goodbye run', () => {
  it('waits at the North Pole, then laps the world once and returns home', () => {
    const base = buildSchedule(file);
    const sched = withGoodbyeRun(base);
    expect(sched.goodbyeFromIndex).toBeGreaterThan(0);
    // Christmas deliveries still finish on Dec 25 (before noon CET) — goodbye is a separate day.
    const noonCet = zonedToUtc(2026, 12, 25, 12, 0, 'Europe/Paris');
    expect(deliveryEndOf(sched)).toBe(base.end);
    expect(deliveryEndOf(sched)).toBeLessThanOrEqual(noonCet);
    expect(sched.end).toBeGreaterThan(noonCet);
    const rest = sched.stops[sched.goodbyeFromIndex! - 1];
    expect(rest.id).toBe('north-pole-rest');
    expect(rest.lat).toBe(90);
    expect(rest.ulon).toBeGreaterThan(-180);
    expect(rest.ulon).toBeLessThanOrEqual(180);
    // Goodbye lifts off at the start of Dec 26 (after deliveries / rest at the pole).
    const launch = zonedToUtc(2026, 12, GOODBYE.day, GOODBYE.hour, GOODBYE.minute, GOODBYE.timeZone);
    const dayEnd = zonedToUtc(2026, 12, GOODBYE.day, GOODBYE.endHour, GOODBYE.endMinute, GOODBYE.timeZone);
    expect(launch).toBeGreaterThan(rest.utc);
    const waiting = santaStateAt(sched, rest.utc + 60_000);
    expect(waiting.phase).toBe('waiting');
    expect(waiting.departsAt).toBe(launch);
    const leave = santaStateAt(sched, launch + 2_000);
    expect(leave.phase).toBe('flying');
    expect(leave.lastIndex).toBe(sched.goodbyeFromIndex! - 1);
    expect(sched.stops[leave.lastIndex!]!.lat).toBe(90);
    const goodbye = sched.stops.slice(sched.goodbyeFromIndex!);
    expect(goodbye.some((s) => s.area === 'Goodbye lap')).toBe(true);
    expect(goodbye.filter((s) => s.role !== 'home').every((s) => s.deliveryMs === 0)).toBe(true);
    expect(goodbye.filter((s) => s.role !== 'home').every((s) => !s.country)).toBe(true);
    // …one continuous eastbound lap lasting essentially all of Dec 26…
    const lap = goodbye.filter((s) => s.area === 'Goodbye lap');
    expect(lap.length).toBeGreaterThan(50);
    const lapStart = lap[0]!;
    const lapEnd = lap[lap.length - 1]!;
    expect(lapEnd.ulon - lapStart.ulon).toBeGreaterThan(355); // once fully round
    for (let i = 1; i < lap.length; i++) expect(lap[i]!.ulon).toBeGreaterThan(lap[i - 1]!.ulon - 1e-9); // always eastward overall
    expect(lapEnd.utc - lapStart.utc).toBeGreaterThan(20 * 3600_000);
    expect(sched.end).toBeGreaterThanOrEqual(dayEnd - 60_000);
    expect(sched.end - launch).toBeGreaterThan(23 * 3600_000);
    // …that looks like a real flight: not a line along one parallel, but swinging north and south
    // over landmarks on every continent…
    const lats = lap.map((s) => s.lat);
    expect(Math.max(...lats)).toBeGreaterThan(40);
    expect(Math.min(...lats)).toBeLessThan(-20);
    for (const city of ['Over Cairo', 'Over Tokyo', 'Over Sydney', 'Over New York', 'Over Rio de Janeiro']) {
      expect(lap.some((s) => s.city === city), city).toBe(true);
    }
    // …at a steady speed, turning gently (no sharp corners).
    const speeds = lap.slice(1).map((s) => s.flightKm / (s.flightMs / 3600_000));
    const meanSpeed = speeds.reduce((a, b) => a + b, 0) / speeds.length;
    for (const v of speeds) expect(Math.abs(v - meanSpeed) / meanSpeed).toBeLessThan(0.1);
    let maxTurn = 0;
    for (let i = 2; i < lap.length; i++) {
      const h1 = bearing(lap[i - 2]!, lap[i - 1]!);
      const h2 = bearing(lap[i - 1]!, lap[i]!);
      maxTurn = Math.max(maxTurn, Math.abs(((h2 - h1 + 540) % 360) - 180));
    }
    expect(maxTurn).toBeLessThan(45);
    const midState = santaStateAt(sched, lapStart.utc + (lapEnd.utc - lapStart.utc) / 2);
    expect(midState.phase).toBe('flying');
    expect(midState.presentsDelivered).toBe(sched.totalPresents);
    // No delivering phase anywhere on the goodbye segment.
    for (let t = launch; t < sched.end; t += 30 * 60_000) {
      const st = santaStateAt(sched, t);
      expect(st.phase).not.toBe('delivering');
    }
    // …and back to the North Pole.
    const home = sched.stops[sched.stops.length - 1]!;
    expect(home.role).toBe('home');
    expect(home.lat).toBe(90);
    expect(santaStateAt(sched, sched.end).phase).toBe('complete');
    expect(santaStateAt(sched, sched.end).lat).toBe(90);
  });
});
