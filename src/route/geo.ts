/** Great-circle helpers shared by the planner, the 2D map and the 3D globe. */

export const EARTH_RADIUS_KM = 6371;
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export interface LatLon {
  lat: number;
  lon: number;
}

/** Great-circle distance in km (haversine). */
export function distanceKm(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * D2R;
  const dLon = (b.lon - a.lon) * D2R;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Unit vector for a lat/lon (x towards 0°E, y towards 90°E, z north). */
export function toVec(p: LatLon): [number, number, number] {
  const la = p.lat * D2R;
  const lo = p.lon * D2R;
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
}

export function fromVec([x, y, z]: [number, number, number]): LatLon {
  return { lat: Math.atan2(z, Math.hypot(x, y)) * R2D, lon: Math.atan2(y, x) * R2D };
}

/**
 * Point a fraction `f` along the great circle from a to b (spherical interpolation).
 * Longitude is returned in [-180, 180]; callers that need continuity unwrap it.
 */
export function slerp(a: LatLon, b: LatLon, f: number): LatLon {
  const va = toVec(a);
  const vb = toVec(b);
  const dot = Math.min(1, Math.max(-1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const omega = Math.acos(dot);
  if (omega < 1e-9) return { lat: a.lat, lon: a.lon };
  const s = Math.sin(omega);
  const ka = Math.sin((1 - f) * omega) / s;
  const kb = Math.sin(f * omega) / s;
  const p = fromVec([va[0] * ka + vb[0] * kb, va[1] * ka + vb[1] * kb, va[2] * ka + vb[2] * kb]);
  // At the poles longitude is arbitrary: keep the other end's so lines stay straight.
  if (Math.abs(p.lat) > 89.999) p.lon = Math.abs(a.lat) > 89.999 ? b.lon : a.lon;
  return p;
}

/** Shift `lon` by whole turns so it is within 180° of `ref` (keeps paths continuous across the date line). */
export function unwrapNear(lon: number, ref: number): number {
  return lon + Math.round((ref - lon) / 360) * 360;
}

/** Initial bearing from a to b, degrees clockwise from north. */
export function bearing(a: LatLon, b: LatLon): number {
  const la1 = a.lat * D2R;
  const la2 = b.lat * D2R;
  const dLon = (b.lon - a.lon) * D2R;
  const y = Math.sin(dLon) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
  return (Math.atan2(y, x) * R2D + 360) % 360;
}
