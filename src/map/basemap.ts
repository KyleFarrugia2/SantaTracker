import L from 'leaflet';
import { PALETTE } from '../ui/icons';
import { loadWorld, wrapShifts, type Shape, type World } from './world';

/**
 * Illustrated basemap drawn on canvas tiles from the vector world: deep-blue sea, raised
 * land with a soft frost coastline, faint dashed borders and a graticule. No external
 * tile server. Tiles wrap around the world, so the route can cross the date line freely.
 */
const MAX_LAT = 85.0511;
const D2R = Math.PI / 180;

export const BASEMAP_COLORS = {
  sea: PALETTE.ink800,
  seaDeep: PALETTE.ink900,
  land: '#213c61',
  landHi: '#24426a',
  coast: 'rgba(170, 205, 240, 0.55)',
  coastGlow: 'rgba(120, 170, 230, 0.16)',
  border: 'rgba(220, 232, 245, 0.22)',
  grid: 'rgba(143, 166, 193, 0.09)',
};

export function createBasemap(): L.GridLayer {
  let world: World | null = null;
  const Layer = L.GridLayer.extend({
    createTile(this: L.GridLayer, coords: L.Coords) {
      const tile = document.createElement('canvas');
      const size = this.getTileSize();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      tile.width = size.x * dpr;
      tile.height = size.y * dpr;
      const ctx = tile.getContext('2d')!;
      ctx.scale(dpr, dpr);
      drawTile(ctx, coords, size.x, world);
      return tile;
    },
  });
  const layer = new (Layer as unknown as new (o: L.GridLayerOptions) => L.GridLayer)({
    tileSize: 256,
    updateWhenZooming: false,
    keepBuffer: 3,
    className: 'basemap',
  });
  loadWorld().then((w) => {
    world = w;
    layer.redraw();
  });
  return layer;
}

function drawTile(ctx: CanvasRenderingContext2D, c: L.Coords, size: number, world: World | null): void {
  const W = size * 2 ** c.z;
  const ox = c.x * size;
  const oy = c.y * size;
  const px = (lon: number) => ((lon + 180) / 360) * W - ox;
  const py = (lat: number) => {
    const l = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * D2R;
    return (0.5 - Math.log(Math.tan(Math.PI / 4 + l / 2)) / (2 * Math.PI)) * W - oy;
  };
  // Sea: slightly darker towards the poles.
  const g = ctx.createLinearGradient(0, -oy, 0, W - oy);
  g.addColorStop(0, BASEMAP_COLORS.seaDeep);
  g.addColorStop(0.5, BASEMAP_COLORS.sea);
  g.addColorStop(1, BASEMAP_COLORS.seaDeep);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Graticule every 15°.
  ctx.strokeStyle = BASEMAP_COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let lon = -180; lon <= 180; lon += 15) {
    const x = Math.round(px(lon)) + 0.5;
    if (x >= 0 && x < size) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size);
    }
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = Math.round(py(lat)) + 0.5;
    if (y >= 0 && y < size) {
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
    }
  }
  ctx.stroke();
  if (!world) return;

  // Tile bounds in degrees (with a margin for strokes), for culling.
  const lon0 = (ox / W) * 360 - 180 - 2;
  const lon1 = ((ox + size) / W) * 360 - 180 + 2;
  const unY = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / W))) * 180) / Math.PI;
  const lat1 = unY(oy) + 2;
  const lat0 = unY(oy + size) - 2;
  const hit = (s: Shape, d: number) => s.maxLon + d >= lon0 && s.minLon + d <= lon1 && s.maxLat >= lat0 && s.minLat <= lat1;
  const minStep = 0.6; // skip points closer than this many pixels

  const trace = (s: Shape, close: boolean, d: number) => {
    const p = s.pts;
    let lx = px(p[0] + d);
    let ly = py(p[1]);
    ctx.moveTo(lx, ly);
    for (let i = 2; i < p.length; i += 2) {
      const x = px(p[i] + d);
      const y = py(p[i + 1]);
      if (Math.abs(x - lx) + Math.abs(y - ly) < minStep && i < p.length - 2) continue;
      ctx.lineTo(x, y);
      lx = x;
      ly = y;
    }
    if (close) ctx.closePath();
  };

  ctx.beginPath();
  for (const poly of world.land) {
    for (const d of wrapShifts(poly[0])) {
      if (!hit(poly[0], d)) continue;
      for (const ring of poly) trace(ring, true, d);
    }
  }
  // Reuse the built path: fill, then glow + coastline.
  const zoomScale = Math.min(1.6, 0.6 + c.z * 0.18);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = BASEMAP_COLORS.coastGlow;
  ctx.lineWidth = 5 * zoomScale;
  ctx.stroke();
  ctx.fillStyle = BASEMAP_COLORS.land;
  ctx.fill('evenodd');
  ctx.strokeStyle = BASEMAP_COLORS.coast;
  ctx.lineWidth = 0.9 * zoomScale;
  ctx.stroke();
  ctx.restore();

  if (c.z >= 2) {
    ctx.beginPath();
    for (const b of world.borders) for (const d of wrapShifts(b)) if (hit(b, d)) trace(b, false, d);
    ctx.setLineDash(c.z >= 4 ? [4, 3] : [2, 2]);
    ctx.strokeStyle = BASEMAP_COLORS.border;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.setLineDash([]);
  }
}
