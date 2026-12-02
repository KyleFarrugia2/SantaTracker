/**
 * Vector world (Natural Earth 1:50m via the world-atlas package), shared by the 2D basemap
 * and the 3D globe texture. Loaded on demand so it is its own chunk.
 */
import { feature, mesh } from 'topojson-client';

export interface Shape {
  /** Flat [lon, lat, lon, lat, ...]; longitudes are continuous and may go past ±180. */
  pts: Float32Array;
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}

/** Longitude shifts (0 and ±360) at which a shape must be drawn to cover the -180..180 world. */
export function wrapShifts(s: Shape): number[] {
  const out = [0];
  if (s.maxLon > 180) out.push(-360);
  if (s.minLon < -180) out.push(360);
  return out;
}

export interface World {
  /** Outer and inner rings of every land polygon (drawn with even-odd fill). */
  land: Shape[][];
  /** Country borders (shared edges only, no coastlines). */
  borders: Shape[];
}

let cached: Promise<World> | null = null;

export function loadWorld(): Promise<World> {
  cached ??= import('world-atlas/countries-50m.json').then((m) => build(m.default as unknown as Topo));
  return cached;
}

type Topo = Parameters<typeof feature>[0] & { objects: Record<string, Parameters<typeof feature>[1]> };

function shape(coords: number[][]): Shape {
  const pts = new Float32Array(coords.length * 2);
  let minLon = 180, maxLon = -180, minLat = 90, maxLat = -90;
  // Unwrap longitudes so rings that cross the date line (Fiji, Chukotka) stay continuous
  // instead of jumping from 180 to -180; renderers draw a copy shifted by 360° where needed.
  let prev = coords[0]?.[0] ?? 0;
  coords.forEach(([rawLon, lat], i) => {
    const lon = rawLon + Math.round((prev - rawLon) / 360) * 360;
    prev = lon;
    pts[i * 2] = lon;
    pts[i * 2 + 1] = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  });
  return { pts, minLon, maxLon, minLat, maxLat };
}

function build(topo: Topo): World {
  const land: Shape[][] = [];
  const geo = feature(topo, topo.objects.land) as unknown as GeoJSON.FeatureCollection | GeoJSON.Feature;
  const feats = 'features' in geo ? geo.features : [geo];
  for (const f of feats) {
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const p of polys) land.push(p.map(shape));
  }
  const b = mesh(topo, topo.objects.countries as never, (a: unknown, c: unknown) => a !== c) as GeoJSON.MultiLineString;
  return { land, borders: b.coordinates.map(shape) };
}
