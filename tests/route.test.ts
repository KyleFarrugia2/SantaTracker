import { describe, expect, it } from 'vitest';
import { SimClock } from '../src/clock';
import { resolveTripYear } from '../src/config';
import { COUNTRIES } from '../src/data/countries';
import { ROUTE } from '../src/data/route';
import { nearestCopy, santaStateAt } from '../src/route/position';
import { buildSchedule, DELIVERY_MS, RETURN_FLIGHT_MS } from '../src/route/schedule';
import { localParts, offsetMinutes } from '../src/route/time';

const YEARS = [2026, 2027, 2028, resolveTripYear()];
const MIN = 60_000;
const s = buildSchedule(2026);
/** Every real stop: not the North Pole launch, not the flight home. */
const drops = s.stops.filter((x) => !x.origin && !x.home);

describe('schedule rules', () => {
  it.each(YEARS)('validates cleanly for %i', (year) => {
    const sched = buildSchedule(year);
    expect(sched.errors).toEqual([]);
    expect(sched.coveredCountries).toBe(195);
    expect(sched.countryStops).toBe(195);
  });

  it('uses the fixed 195-country list, each exactly once', () => {
    expect(COUNTRIES.length).toBe(195);
    expect(new Set(COUNTRIES).size).toBe(195);
    const visited = drops.filter((x) => !x.waypoint).map((x) => x.country).sort();
    expect(visited).toEqual([...COUNTRIES].sort());
  });

  it('launches from the North Pole, then Kiritimati, Chatham waypoint, UTC+13; includes Valletta; ends in the Pacific', () => {
    expect(s.stops[0]).toMatchObject({ city: 'North Pole', origin: true });
    expect(s.stops[0].lat).toBeGreaterThan(80);
    expect(s.stops[1]).toMatchObject({ city: 'Kiritimati', country: 'Kiribati', offset: 14 * 60 });
    expect(s.stops[2]).toMatchObject({ waypoint: true, timeZone: 'Pacific/Chatham', offset: 13 * 60 + 45 });
    expect(s.stops[3].offset).toBe(13 * 60);
    const valletta = s.stops.find((x) => x.city === 'Valletta')!;
    expect(valletta).toMatchObject({ country: 'Malta', timeZone: 'Europe/Malta', offset: 60 });
    const last = s.stops[s.stops.length - 2];
    expect(last.offset).toBe(-11 * 60); // Niue / Pago Pago, just east of the date line
    expect(Math.abs(last.lon)).toBeGreaterThan(165);
  });

  it('every arrival is 22:30-00:00 local on Dec 24 and strictly after the previous one', () => {
    const arrivals = drops;
    const localMins = arrivals.map((x) => {
      const l = localParts(x.utc, x.timeZone);
      expect([l.month, l.day], x.city).toEqual([12, 24]);
      const m = l.hour * 60 + l.minute;
      expect(m, x.city).toBeGreaterThanOrEqual(22 * 60 + 30);
      return m;
    });
    s.stops.forEach((x, i) => i && expect(x.utc, x.city).toBeGreaterThan(s.stops[i - 1].depart));
    const mean = localMins.reduce((a, b) => a + b, 0) / localMins.length;
    expect(Math.abs(mean - (23 * 60 + 15))).toBeLessThan(10); // centred in the window
  });

  it('adds extra stops across big countries and territories', () => {
    const count = (c: string) => s.stops.filter((x) => x.country === c).length;
    expect(count('United States')).toBeGreaterThanOrEqual(40);
    expect(count('Canada')).toBeGreaterThanOrEqual(10);
    expect(count('Brazil')).toBeGreaterThanOrEqual(8);
    expect(count('Australia')).toBeGreaterThanOrEqual(8);
    for (const place of ['Laayoune, Western Sahara', 'Hargeisa, Somaliland', 'Saint-Denis, Réunion', 'Mamoudzou, Mayotte', 'Nuuk, Greenland']) {
      expect(s.stops.some((x) => x.city === place), place).toBe(true);
    }
  });

  it('covers Russia and China with extra waypoints across their time zones', () => {
    const ru = s.stops.filter((x) => x.country === 'Russia');
    const cn = s.stops.filter((x) => x.country === 'China');
    expect(ru.filter((x) => !x.waypoint)).toHaveLength(1);
    expect(cn.filter((x) => !x.waypoint)).toHaveLength(1);
    expect(new Set(ru.map((x) => x.offset)).size).toBe(11); // all 11 Russian time zones
    expect(cn.length).toBeGreaterThanOrEqual(8);
    expect(Math.min(...cn.map((x) => x.lon))).toBeLessThan(90); // reaches western China
  });

  it('uses real tz rules (DST, :30 and :45 offsets)', () => {
    const at = (city: string) => s.stops.find((x) => x.city === city)!;
    expect(at('Wellington').offset).toBe(13 * 60); // NZDT
    expect(at('Canberra').offset).toBe(11 * 60); // AEDT
    expect(at('Santiago').offset).toBe(-3 * 60); // CLST
    expect(at('Kathmandu').offset).toBe(5 * 60 + 45);
    expect(at('New Delhi').offset).toBe(5 * 60 + 30);
    expect(at('Tehran').offset).toBe(3 * 60 + 30);
    expect(at('Kabul').offset).toBe(4 * 60 + 30);
    expect(offsetMinutes(Date.UTC(2026, 6, 1), 'Europe/Malta')).toBe(120); // summer differs from Dec
  });

  it('derives launch and finish from the first and last arrivals', () => {
    expect(s.start).toBe(s.stops[0].utc);
    expect(s.end).toBe(s.stops[s.stops.length - 1].depart);
    expect(s.start).toBeGreaterThan(Date.UTC(2026, 11, 24));
    expect(s.end).toBeLessThan(Date.UTC(2026, 11, 26));
  });

  it('data file is authored in UTC order (Morocco excepted on pre-2026 tz data)', () => {
    const morocco = ROUTE.find((x) => x.country === 'Morocco')!;
    const staleTzData = offsetMinutes(Date.UTC(2026, 11, 24, 23), morocco.timeZone) === 60;
    if (staleTzData) {
      // Old tzdata still has Morocco on UTC+1: Rabat sorts into the UTC+1 group but must not collide.
      const moroccanZones = ROUTE.filter((x) => /Casablanca|El_Aaiun/.test(x.timeZone)).map((x) => x.city);
      expect(s.warnings.every((w) => moroccanZones.some((c) => w.startsWith(c + ' ')))).toBe(true);
      expect(s.errors).toEqual([]);
    } else {
      expect(s.warnings).toEqual([]);
      expect(s.stops.filter((x) => !x.home).map((x) => x.city)).toEqual(ROUTE.map((x) => x.city));
    }
  });
});

describe('position over time', () => {
  it('holds at the North Pole before launch and after landing back home', () => {
    const pre = santaStateAt(s, s.start - 3600_000);
    expect(pre).toMatchObject({ phase: 'prelaunch', lat: s.stops[0].lat, ulon: s.stops[0].ulon, lastIndex: null, nextIndex: 0 });
    const post = santaStateAt(s, s.end + 3600_000);
    const last = s.stops[s.stops.length - 1];
    expect(post).toMatchObject({ phase: 'complete', lat: last.lat, ulon: last.ulon, nextIndex: null });
  });

  it('is deterministic: a fresh load gives the same position for the same time', () => {
    const t = s.start + 7.3 * 3600_000;
    expect(santaStateAt(buildSchedule(2026), t)).toEqual(santaStateAt(s, t));
  });

  it('scrubbing the whole trip reaches every stop, in order', () => {
    const seen: number[] = [];
    for (let t = s.start - MIN; t <= s.end + MIN; t += 10_000) {
      const st = santaStateAt(s, t);
      if (st.lastIndex !== null && st.lastIndex !== seen[seen.length - 1]) seen.push(st.lastIndex);
    }
    expect(seen).toEqual(s.stops.map((_, i) => i));
  });

  it('jumping to each arrival time puts Santa exactly on that stop', () => {
    const clock = new SimClock(s.start, s.end, () => 0);
    for (const stop of s.stops) {
      clock.seek(stop.utc);
      const st = santaStateAt(s, clock.time());
      expect(st.lastIndex).toBe(stop.index);
      expect(st.lat).toBeCloseTo(stop.lat, 9);
      expect(st.ulon).toBeCloseTo(stop.ulon, 9);
    }
  });

  it('takes the short way across the International Date Line', () => {
    let crossings = 0;
    for (let i = 1; i < s.stops.length; i++) {
      const a = s.stops[i - 1];
      const b = s.stops[i];
      expect(Math.abs(b.ulon - a.ulon), `${a.city} -> ${b.city}`).toBeLessThanOrEqual(180);
      if (Math.sign(a.lon) !== Math.sign(b.lon) && Math.abs(a.lon) > 90 && Math.abs(b.lon) > 90) {
        crossings++;
        // Sample the leg: Santa's longitude moves continuously, never jumping ~360 degrees.
        let prev = santaStateAt(s, a.utc).ulon;
        for (let k = 1; k <= 200; k++) {
          const u = santaStateAt(s, a.utc + ((b.utc - a.utc) * k) / 200).ulon;
          expect(Math.abs(u - prev)).toBeLessThan(1);
          prev = u;
        }
        // The leg spans well under half the globe (it does not go the long way round).
        expect(Math.abs(b.ulon - a.ulon)).toBeLessThan(30);
      }
    }
    expect(crossings).toBeGreaterThan(0);
    // Overall Santa circles the globe westward exactly once (plus a little overlap).
    const span = s.stops[s.stops.length - 2].ulon - s.stops[0].ulon;
    expect(span).toBeLessThan(-360);
    expect(span).toBeGreaterThan(-400);
  });

  it('marker copy selection stays continuous when the map follows Santa across the date line', () => {
    let center = s.stops[0].ulon;
    let prev = center;
    for (let t = s.start; t <= s.start + 6 * 3600_000; t += 5_000) {
      const lon = nearestCopy(santaStateAt(s, t).ulon, center);
      expect(Math.abs(lon - prev)).toBeLessThan(60); // no 360° jump between world copies
      prev = center = lon; // follow mode keeps the map centred on Santa
    }
  });
});

describe('30-second deliveries', () => {
  it('parks Santa at every stop for 30 s, then flies on', () => {
    for (const stop of drops) {
      expect(stop.depart - stop.utc).toBe(DELIVERY_MS);
      const during = santaStateAt(s, stop.utc + DELIVERY_MS / 2);
      expect(during).toMatchObject({ phase: 'delivering', lastIndex: stop.index, lat: stop.lat, ulon: stop.ulon, departsAt: stop.depart });
      const after = santaStateAt(s, stop.depart + 1);
      if (stop.index < s.stops.length - 1) {
        expect(after).toMatchObject({ phase: 'flying', lastIndex: stop.index, nextIndex: stop.index + 1, nextArrival: s.stops[stop.index + 1].utc });
      } else {
        expect(after.phase).toBe('complete');
      }
    }
  });

  it('flies home to the North Pole after the last delivery, and the trip ends on landing', () => {
    const home = s.stops[s.stops.length - 1];
    const last = s.stops[s.stops.length - 2];
    expect(home).toMatchObject({ home: true, city: 'North Pole', lat: s.stops[0].lat, lon: s.stops[0].lon, presents: 0 });
    expect(s.stops.filter((x) => x.home)).toHaveLength(1);
    expect(home.utc).toBe(last.depart + RETURN_FLIGHT_MS);
    expect(s.end).toBe(home.utc);
    expect(Math.abs(home.ulon - last.ulon)).toBeLessThanOrEqual(180); // short way home
    const midway = santaStateAt(s, last.depart + RETURN_FLIGHT_MS / 2);
    expect(midway).toMatchObject({ phase: 'flying', lastIndex: last.index, nextIndex: home.index, nextArrival: home.utc });
    expect(midway.lat).toBeGreaterThan(last.lat);
    expect(midway.presentsDelivered).toBe(8_300_000_000);
    expect(santaStateAt(s, s.end - 1).phase).toBe('flying');
    expect(santaStateAt(s, s.end)).toMatchObject({ phase: 'complete', lastIndex: home.index, lat: home.lat, ulon: home.ulon });
  });

  it('every stop leaves at least 30 s of flying before the next arrival', () => {
    for (let i = 1; i < s.stops.length; i++) expect(s.stops[i].utc - s.stops[i - 1].depart).toBeGreaterThanOrEqual(30_000);
  });
});

describe('presents delivered', () => {
  it('totals exactly 8.3 billion at the end of the trip', () => {
    expect(s.totalPresents).toBe(8_300_000_000);
    expect(santaStateAt(s, s.end).presentsDelivered).toBe(8_300_000_000);
    expect(santaStateAt(s, s.start - 1).presentsDelivered).toBe(0);
  });

  it('climbs during each 30 s delivery and adds the stop population by departure', () => {
    for (const stop of drops) {
      expect(stop.presents, stop.city).toBeGreaterThan(0);
      expect(santaStateAt(s, stop.utc).presentsDelivered).toBe(stop.presentsBefore);
      const mid = santaStateAt(s, stop.utc + DELIVERY_MS / 2).presentsDelivered;
      expect(Math.abs(mid - (stop.presentsBefore + stop.presents / 2))).toBeLessThanOrEqual(1);
      expect(santaStateAt(s, stop.depart).presentsDelivered).toBe(stop.presentsBefore + stop.presents);
    }
  });

  it('uses organic, non-round counts that are the same on every load', () => {
    const counts = drops.map((x) => x.presents);
    expect(counts.filter((n) => n % 1000 === 0).length).toBeLessThanOrEqual(1);
    expect(buildSchedule(2026).stops.map((x) => x.presents)).toEqual(s.stops.map((x) => x.presents));
  });

  it('never goes down while scrubbing', () => {
    let prev = -1;
    for (let t = s.start - 60_000; t <= s.end + 60_000; t += 3_000) {
      const p = santaStateAt(s, t).presentsDelivered;
      expect(p).toBeGreaterThanOrEqual(prev);
      prev = p;
    }
  });

  it('gives each country roughly its population (all its stops combined)', () => {
    const byCountry = (c: string) => s.stops.filter((x) => x.country === c && !/Hong Kong|Puerto Rico|Guam|Réunion|Mayotte|Caledonia|Guiana|Tahiti|Greenland|Faroe/.test(x.city)).reduce((a, x) => a + x.presents, 0);
    expect(byCountry('India') / 1e9).toBeCloseTo(1.47, 1);
    expect(byCountry('China') / 1e9).toBeCloseTo(1.42, 1);
    expect(byCountry('United States') / 1e6).toBeGreaterThan(340);
    expect(byCountry('Malta') / 1e3).toBeGreaterThan(500);
  });
});

describe('clock: preview vs live', () => {
  it('Go Live restores the real-time position and keeps preview time separate', () => {
    let now = s.start + 5 * 3600_000; // pretend we are mid-flight
    const clock = new SimClock(s.start, s.end, () => now);
    expect(clock.mode).toBe('live');
    expect(clock.isWithinLiveWindow()).toBe(true);

    clock.seek(s.stops[150].utc);
    expect(clock.mode).toBe('preview');
    expect(santaStateAt(s, clock.time()).lastIndex).toBe(150);

    now += 90_000; // real time keeps moving while previewing
    clock.goLive();
    expect(clock.mode).toBe('live');
    expect(clock.time()).toBe(now);
    expect(santaStateAt(s, clock.time())).toEqual(santaStateAt(s, now));
    expect(clock.previewTime).toBe(s.stops[150].utc); // untouched by live time
  });

  it('reports out-of-window so the app can open in preview at the first stop', () => {
    const clock = new SimClock(s.start, s.end, () => Date.UTC(2026, 10, 29));
    expect(clock.isWithinLiveWindow()).toBe(false);
    clock.seek(s.start);
    expect(santaStateAt(s, clock.time()).lastIndex).toBe(0);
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
    const seconds = frame / 1000;
    expect(seconds).toBeGreaterThan(100);
    expect(seconds).toBeLessThan(200);
  });
});

describe('yearly season', () => {
  it('opens Dec 20 12:00 CET, closes Dec 28 12:00 CET, and repeats every year', async () => {
    const { seasonFor } = await import('../src/config');
    for (const year of [2026, 2027, 2030]) {
      const opens = Date.UTC(year, 11, 20, 11, 0);
      const closes = Date.UTC(year, 11, 28, 11, 0);
      expect(seasonFor(Date.UTC(year, 0, 1))).toEqual({ year, opensAt: opens, closesAt: closes, open: false });
      expect(seasonFor(opens - 1).open).toBe(false);
      expect(seasonFor(opens)).toMatchObject({ year, open: true });
      expect(seasonFor(Date.UTC(year, 11, 24, 12)).open).toBe(true); // Christmas Eve
      expect(seasonFor(closes - 1)).toMatchObject({ year, open: true });
      // After closing: locked, counting down to next year's opening.
      expect(seasonFor(closes)).toEqual({ year: year + 1, opensAt: Date.UTC(year + 1, 11, 20, 11), closesAt: Date.UTC(year + 1, 11, 28, 11), open: false });
      expect(seasonFor(Date.UTC(year, 11, 31, 23, 59)).year).toBe(year + 1);
      // The whole trip (launch to landing) happens while the site is open.
      const sched = buildSchedule(year);
      expect(sched.start).toBeGreaterThan(opens);
      expect(sched.end).toBeLessThan(closes);
    }
  });
});
