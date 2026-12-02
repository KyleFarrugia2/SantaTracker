/**
 * Continuous skywrite path for the Dec 26 goodbye run: “MERRY CHRISTMAS”
 * drawn as one trail (multi-stroke letters use retracing so the path never lifts).
 * Unit letter box is x∈[0,1], y∈[0,1] (y up); letters connect along the baseline.
 */
import type { LatLon } from './geo';

type Pt = readonly [number, number];

/** Stroke polylines in the unit letter box; concatenated with retraces into one path. */
const GLYPHS: Record<string, Pt[][]> = {
  M: [
    [
      [0, 0],
      [0, 1],
      [0.5, 0.4],
      [1, 1],
      [1, 0],
    ],
  ],
  E: [
    [
      [0, 0],
      [0, 1],
      [1, 1],
    ],
    [
      [0, 1],
      [0, 0.5],
      [0.75, 0.5],
    ],
    [
      [0, 0.5],
      [0, 0],
      [1, 0],
    ],
  ],
  R: [
    [
      [0, 0],
      [0, 1],
      [0.7, 1],
      [1, 0.78],
      [0.7, 0.55],
      [0, 0.55],
    ],
    [
      [0.45, 0.55],
      [1, 0],
    ],
  ],
  Y: [
    [
      [0, 1],
      [0.5, 0.55],
      [1, 1],
    ],
    [
      [0.5, 0.55],
      [0.5, 0],
    ],
  ],
  C: [
    [
      [0.9, 0.85],
      [0.55, 1],
      [0.15, 0.85],
      [0, 0.5],
      [0.15, 0.15],
      [0.55, 0],
      [0.9, 0.15],
    ],
  ],
  H: [
    [
      [0, 0],
      [0, 1],
    ],
    [
      [0, 0.5],
      [1, 0.5],
    ],
    [
      [1, 1],
      [1, 0],
    ],
  ],
  I: [
    [
      [0.15, 1],
      [0.85, 1],
    ],
    [
      [0.5, 1],
      [0.5, 0],
    ],
    [
      [0.15, 0],
      [0.85, 0],
    ],
  ],
  S: [
    [
      [0.9, 0.82],
      [0.55, 1],
      [0.15, 0.85],
      [0.12, 0.65],
      [0.88, 0.38],
      [0.88, 0.18],
      [0.55, 0],
      [0.12, 0.18],
    ],
  ],
  T: [
    [
      [0, 1],
      [1, 1],
    ],
    [
      [0.5, 1],
      [0.5, 0],
    ],
  ],
  A: [
    [
      [0, 0],
      [0.5, 1],
      [1, 0],
    ],
    [
      [0.28, 0.38],
      [0.72, 0.38],
    ],
  ],
};

function densify(stroke: Pt[], steps = 2): Pt[] {
  if (stroke.length < 2) return [...stroke];
  const out: Pt[] = [stroke[0]!];
  for (let i = 1; i < stroke.length; i++) {
    const a = stroke[i - 1]!;
    const b = stroke[i]!;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/** Join glyph strokes into one path, retracing to the next stroke start when needed. */
function glyphPath(ch: string): Pt[] {
  const strokes = GLYPHS[ch];
  if (!strokes?.length) return [];
  const out: Pt[] = [];
  let cursor: Pt | null = null;
  for (const raw of strokes) {
    const stroke = densify(raw);
    if (!stroke.length) continue;
    if (cursor) {
      const bridge = densify([cursor, stroke[0]!], 3);
      out.push(...bridge.slice(1));
    }
    if (!cursor) out.push(stroke[0]!);
    out.push(...stroke.slice(1));
    cursor = stroke[stroke.length - 1]!;
  }
  return out;
}

export interface SkywriteLayout {
  /** Bottom-left of the first letter (degrees). */
  originLon: number;
  originLat: number;
  letterWidthDeg: number;
  letterHeightDeg: number;
  letterGapDeg: number;
  spaceDeg: number;
}

/** Pacific skywrite — two lines so “Merry Christmas” reads on the map. */
export const MERRY_CHRISTMAS_LAYOUT: SkywriteLayout = {
  originLon: -150,
  originLat: 28,
  letterWidthDeg: 10,
  letterHeightDeg: 16,
  letterGapDeg: 2.5,
  spaceDeg: 5,
};

/** Second line sits under the first (used by merryChristmasTrail). */
const CHRISTMAS_LINE: SkywriteLayout = {
  originLon: -160,
  originLat: 5,
  letterWidthDeg: 9,
  letterHeightDeg: 14,
  letterGapDeg: 2.2,
  spaceDeg: 0,
};

function place(pt: Pt, lon0: number, lat0: number, w: number, h: number): LatLon {
  return { lon: lon0 + pt[0] * w, lat: lat0 + pt[1] * h };
}

function writeLine(text: string, layout: SkywriteLayout, prev: LatLon | null): { pts: LatLon[]; last: LatLon | null } {
  const { originLon, originLat, letterWidthDeg: w, letterHeightDeg: h, letterGapDeg: gap, spaceDeg } = layout;
  const out: LatLon[] = [];
  let x0 = originLon;
  let cursor = prev;

  for (const ch of text) {
    if (ch === ' ') {
      x0 += spaceDeg;
      continue;
    }
    const local = glyphPath(ch);
    if (!local.length) {
      x0 += w + gap;
      continue;
    }
    const world = local.map((p) => place(p, x0, originLat, w, h));
    if (cursor) {
      const bridge = densify(
        [
          [0, 0],
          [1, 0],
        ] as Pt[],
        2,
      ).map((p) => ({
        lon: cursor!.lon + (world[0]!.lon - cursor!.lon) * p[0],
        lat: cursor!.lat + (world[0]!.lat - cursor!.lat) * p[0],
      }));
      out.push(...bridge.slice(1));
    }
    out.push(...world);
    cursor = world[world.length - 1]!;
    x0 += w + gap;
  }
  return { pts: out, last: cursor };
}

/** Dense continuous lat/lon path that skywrites “MERRY” then “CHRISTMAS” over the Pacific. */
export function merryChristmasTrail(layout: SkywriteLayout = MERRY_CHRISTMAS_LAYOUT): LatLon[] {
  const merry = writeLine('MERRY', layout, null);
  const christmas = writeLine('CHRISTMAS', CHRISTMAS_LINE, merry.last);
  return [...merry.pts, ...christmas.pts];
}

/** One clean parallel eastward — dense so it reads as a ring, not city-to-city hops. */
export function worldLapTrail(startLon: number, lapLat: number, steps = 72): LatLon[] {
  const out: LatLon[] = [];
  for (let i = 0; i <= steps; i++) {
    out.push({ lat: lapLat, lon: startLon + (i / steps) * 360 });
  }
  return out;
}
