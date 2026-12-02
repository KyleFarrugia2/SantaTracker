import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { distanceKm, slerp, unwrapNear } from '../route/geo';
import { nearestCopy, type SantaState } from '../route/position';
import type { Schedule, Stop } from '../route/schedule';
import { giftSvg, PALETTE, sleighSvg } from '../ui/icons';
import { esc, placeName, stopDetailsHtml } from '../ui/stopInfo';
import type { Insets, TrackerView, ViewDebug } from '../views/types';
import { createBasemap } from './basemap';

/**
 * The 2D flight map. The route uses unwrapped longitudes (continuous across the date line),
 * so its extent is wider than one world: lines and stops are drawn on several adjacent world
 * copies and Santa sits on the copy nearest the map centre. Legs are drawn as great circles.
 */
const COPIES = [-3, -2, -1, 0, 1, 2, 3];
const SAMPLE_KM = 120;
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

type LL = [number, number];

/** Great-circle samples from a to b (excluding a), unwrapped to stay continuous. */
function legSamples(a: Stop, b: Stop, upTo = 1): LL[] {
  const n = Math.max(1, Math.ceil(distanceKm(a, b) / SAMPLE_KM));
  const out: LL[] = [];
  let ref = a.ulon;
  for (let j = 1; j <= n; j++) {
    const f = j / n;
    if (f > upTo) break;
    const p = slerp(a, b, f);
    ref = unwrapNear(p.lon, ref);
    out.push([p.lat, ref]);
  }
  return out;
}

export class MapView implements TrackerView {
  readonly kind = '2d' as const;
  readonly map: L.Map;
  private readonly renderer = L.canvas({ padding: 0.5 });
  private readonly trailGlow: L.Polyline[] = [];
  private readonly trail: L.Polyline[] = [];
  private readonly ahead: L.Polyline[] = [];
  private readonly stopDots: L.CircleMarker[][] = [];
  /** Densified route: all points up to and including stop k are path[0..ends[k]]. */
  private readonly path: LL[] = [];
  private readonly ends: number[] = [];
  private readonly santa: L.Marker;
  private santaEl: HTMLElement | null = null;
  private readonly nextPin: L.Marker;
  private readonly gifts = new Map<number, { marker: L.Marker; copy: number }>();
  private readonly giftIcon = L.divIcon({ className: 'gift-pin', html: giftSvg(), iconSize: [16, 16], iconAnchor: [8, 10] });
  private deliveredUpTo = 0;
  private lastIndexDrawn: number | null | undefined = undefined;
  private lastRouteKey = '';
  private lastNext: number | null = -1;
  private follow = true;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private lastFollowTarget: L.LatLng | null = null;
  private onFollowChange: (on: boolean) => void = () => {};

  constructor(private readonly container: HTMLElement, private readonly schedule: Schedule) {
    const stops = schedule.stops;
    const first = stops[0];
    this.map = L.map(container, {
      center: [first.lat, first.ulon],
      zoom: 3,
      minZoom: 2,
      maxZoom: 9,
      worldCopyJump: false,
      zoomControl: false,
      preferCanvas: true,
      maxBounds: L.latLngBounds([-85, -1260], [88, 900]),
      maxBoundsViscosity: 1,
      tapTolerance: 20,
      attributionControl: true,
    });
    if (!window.matchMedia('(pointer: coarse)').matches) L.control.zoom({ position: 'bottomright' }).addTo(this.map);
    this.map.attributionControl.setPrefix(false).addAttribution('Map data: Natural Earth');
    createBasemap().addTo(this.map);

    // Route geometry.
    this.path.push([first.lat, first.ulon]);
    this.ends.push(0);
    for (let k = 1; k < stops.length; k++) {
      this.path.push(...legSamples(stops[k - 1], stops[k]));
      this.ends.push(this.path.length - 1);
    }

    const line = (o: L.PolylineOptions) => L.polyline([], { renderer: this.renderer, interactive: false, ...o }).addTo(this.map);
    for (let i = 0; i < COPIES.length; i++) {
      this.trailGlow.push(line({ color: PALETTE.lantern, weight: 7, opacity: 0.16, lineCap: 'round' }));
      this.trail.push(line({ color: PALETTE.lanternSoft, weight: 2, opacity: 0.95, lineCap: 'round' }));
      this.ahead.push(line({ color: PALETTE.frost, weight: 1.5, opacity: 0.55, dashArray: '2 6', lineCap: 'round' }));
    }

    stops.forEach((s, i) => {
      if (s.role === 'home' || s.role === 'origin') {
        this.stopDots.push([]);
        return;
      }
      const dots = COPIES.map((k) =>
        L.circleMarker([s.lat, s.ulon + k * 360], {
          renderer: this.renderer,
          radius: s.role === 'main' ? 3.6 : 2.6,
          color: PALETTE.frostDim,
          weight: 1.2,
          fillColor: PALETTE.ink900,
          fillOpacity: 1,
          opacity: 0.9,
        })
          .bindTooltip(esc(placeName(s)), { direction: 'top', offset: [0, -4], className: 'stop-tip' })
          .bindPopup(() => stopDetailsHtml(s, stops[i - 1]), { className: 'stop-popup', maxWidth: 300, autoPanPadding: [24, 24] })
          .addTo(this.map),
      );
      this.stopDots.push(dots);
    });

    // North Pole marker (launch and landing).
    const pole = L.divIcon({ className: 'pole-pin', html: '<span class="pole-star"></span><span class="pole-label">North Pole</span>', iconSize: [14, 14], iconAnchor: [7, 7] });
    for (const k of COPIES) L.marker([85, first.lon + k * 360], { icon: pole, interactive: false, keyboard: false }).addTo(this.map);

    this.nextPin = L.marker([0, 0], {
      icon: L.divIcon({ className: 'next-pin', html: '<span class="next-ring"></span><span class="next-label"></span>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      interactive: false,
      keyboard: false,
      zIndexOffset: 500,
    });

    this.santa = L.marker([first.lat, first.ulon], {
      icon: L.divIcon({
        className: 'santa-pin',
        html: `<div class="santa" data-phase="prelaunch">
            <span class="santa-ring"></span>
            <span class="santa-shadow"></span>
            <span class="santa-drops">${giftSvg('drop')}${giftSvg('drop')}${giftSvg('drop')}</span>
            <span class="santa-body">${sleighSvg()}</span>
          </div>`,
        iconSize: [84, 40],
        iconAnchor: [42, 20],
      }),
      keyboard: false,
      interactive: false,
      zIndexOffset: 1000,
    }).addTo(this.map);

    this.map.on('dragstart', () => this.setFollow(false, true));
    this.map.on('moveend', () => this.placeGifts());
  }

  onFollow(cb: (on: boolean) => void): void {
    this.onFollowChange = cb;
  }

  isFollowing(): boolean {
    return this.follow;
  }

  setFollow(on: boolean, notify = false): void {
    if (this.follow === on) return;
    this.follow = on;
    this.lastFollowTarget = null;
    if (notify) this.onFollowChange(on);
  }

  setInsets(insets: Insets): void {
    this.insets = insets;
    this.lastFollowTarget = null;
  }

  setVisible(on: boolean): void {
    this.container.hidden = !on;
    if (on) {
      this.map.invalidateSize({ pan: false });
      this.lastFollowTarget = null;
      this.lastRouteKey = '';
    }
  }

  debug(): ViewDebug {
    const p = this.map.latLngToContainerPoint(this.santa.getLatLng());
    const el = this.santaEl;
    return { x: p.x, y: p.y, gifts: this.gifts.size, delivering: el?.dataset.phase === 'delivering' && Number(getComputedStyle(el.querySelector('.drop')!).opacity) > 0 };
  }

  private centerFor(latlng: L.LatLngExpression): L.LatLng {
    const { top, right, bottom, left } = this.insets;
    const shift = L.point((left - right) / 2, (top - bottom) / 2);
    const z = this.map.getZoom();
    return this.map.unproject(this.map.project(latlng, z).subtract(shift), z);
  }

  recenter(state: SantaState): void {
    const lon = nearestCopy(state.ulon, this.map.getCenter().lng);
    this.lastFollowTarget = null;
    this.map.panTo(this.centerFor([state.lat, lon]), { animate: !reduceMotion(), duration: 0.6 });
  }

  update(state: SantaState): void {
    if (this.container.hidden) return;
    const lon = nearestCopy(state.ulon, this.map.getCenter().lng);
    this.santa.setLatLng([state.lat, lon]);
    this.styleSanta(state);

    if (this.follow) {
      const target = this.centerFor([state.lat, lon]);
      const z = this.map.getZoom();
      const moved = (a: L.LatLng, b: L.LatLng) => this.map.project(a, z).distanceTo(this.map.project(b, z)) > 0.5;
      if (moved(target, this.map.getCenter()) && (!this.lastFollowTarget || moved(target, this.lastFollowTarget))) {
        this.map.panTo(target, { animate: false });
        this.lastFollowTarget = target;
      }
    }

    const px = this.map.project([state.lat, state.ulon], this.map.getZoom());
    const routeKey = `${state.lastIndex}|${state.phase}|${Math.round(px.x)}|${Math.round(px.y)}|${this.map.getZoom()}`;
    if (routeKey !== this.lastRouteKey) {
      this.lastRouteKey = routeKey;
      this.drawRoute(state);
    }

    // A stop is done once its delivery has finished.
    const done = state.lastIndex === null ? 0 : state.phase === 'delivering' ? state.lastIndex - 1 : state.lastIndex;
    if (done !== this.deliveredUpTo) this.setDelivered(done);

    if (state.lastIndex !== this.lastIndexDrawn) {
      const visitedUpTo = done;
      this.stopDots.forEach((dots, i) => {
        const hide = i <= visitedUpTo;
        dots.forEach((d) => d.setStyle(hide ? { opacity: 0, fillOpacity: 0 } : { opacity: 0.9, fillOpacity: 1 }));
      });
      this.lastIndexDrawn = state.lastIndex;
    }

    // "Where he's going next" pin.
    const nextIdx = state.nextIndex !== null && this.schedule.stops[state.nextIndex].role !== 'home' ? state.nextIndex : null;
    if (nextIdx !== this.lastNext) {
      this.lastNext = nextIdx;
      if (nextIdx === null) this.nextPin.remove();
      else {
        const n = this.schedule.stops[nextIdx];
        this.nextPin.addTo(this.map);
        const el = this.nextPin.getElement()?.querySelector('.next-label');
        if (el) el.textContent = n.city;
      }
    }
    if (nextIdx !== null) {
      const n = this.schedule.stops[nextIdx];
      this.nextPin.setLatLng([n.lat, nearestCopy(n.ulon, lon)]);
    }
  }

  /** Marker pose: faces the direction of travel, lifts with altitude, drops presents while delivering. */
  private styleSanta(state: SantaState): void {
    const el = (this.santaEl ??= this.santa.getElement()?.querySelector<HTMLElement>('.santa') ?? null);
    if (!el) return;
    const h = state.heading;
    const west = h > 180 && h < 360;
    const tilt = -Math.max(-28, Math.min(28, west ? h - 270 : 90 - h)); // nose up when heading poleward-ish
    el.dataset.phase = state.phase;
    el.dataset.stage = state.stage ?? '';
    el.style.setProperty('--flip', west ? '-1' : '1');
    el.style.setProperty('--tilt', `${state.phase === 'flying' ? tilt : 0}deg`);
    el.style.setProperty('--alt', String(state.phase === 'flying' ? state.altitude : state.phase === 'delivering' ? 0.35 : 0.15));
    // Delivery animation is a function of simulated time, so it scrubs with the slider.
    const dp = state.phase === 'delivering' ? state.deliveryProgress : 0;
    el.style.setProperty('--ring', String(dp > 0 ? (dp * 3) % 1 : 0));
    el.querySelectorAll<HTMLElement>('.drop').forEach((d, k) => {
      const f = dp > 0 ? (dp * 3 + 1 - k / 3) % 1 : 0;
      d.style.setProperty('--f', f.toFixed(3));
    });
  }

  private setDelivered(upTo: number): void {
    const stops = this.schedule.stops;
    for (const [i, g] of this.gifts) {
      if (i > upTo) {
        g.marker.remove();
        this.gifts.delete(i);
      }
    }
    const centerLng = this.map.getCenter().lng;
    for (let i = 1; i <= upTo; i++) {
      const s = stops[i];
      if (this.gifts.has(i) || s.role === 'home') continue;
      const copy = Math.round((centerLng - s.ulon) / 360);
      const marker = L.marker([s.lat, s.ulon + copy * 360], { icon: this.giftIcon, keyboard: false })
        .bindPopup(() => stopDetailsHtml(s, stops[i - 1]), { className: 'stop-popup', maxWidth: 300 })
        .addTo(this.map);
      this.gifts.set(i, { marker, copy });
    }
    this.deliveredUpTo = upTo;
  }

  private placeGifts(): void {
    const centerLng = this.map.getCenter().lng;
    const stops = this.schedule.stops;
    for (const [i, g] of this.gifts) {
      const s = stops[i];
      const copy = Math.round((centerLng - s.ulon) / 360);
      if (copy !== g.copy) {
        g.copy = copy;
        g.marker.setLatLng([s.lat, s.ulon + copy * 360]);
      }
    }
  }

  private drawRoute(state: SantaState): void {
    const stops = this.schedule.stops;
    let done: LL[] = [];
    let ahead: LL[] = [];
    if (state.lastIndex !== null) {
      done = this.path.slice(0, this.ends[state.lastIndex] + 1);
      const a = stops[state.lastIndex];
      const b = state.nextIndex !== null ? stops[state.nextIndex] : null;
      if (b && state.phase === 'flying') {
        done.push(...legSamples(a, b, state.legProgress));
        const here: LL = [state.lat, state.ulon];
        done.push(here);
        ahead = [here, ...legSamples(a, b).filter((_, j, arr) => (j + 1) / arr.length > state.legProgress)];
      } else if (b) {
        ahead = [[a.lat, a.ulon], ...legSamples(a, b)];
      }
    } else {
      ahead = [[stops[0].lat, stops[0].ulon], ...legSamples(stops[0], stops[1])];
    }
    COPIES.forEach((k, ci) => {
      const shift = (pts: LL[]) => pts.map(([la, lo]) => [la, lo + k * 360] as LL);
      const d = shift(done);
      this.trailGlow[ci].setLatLngs(d);
      this.trail[ci].setLatLngs(d);
      this.ahead[ci].setLatLngs(shift(ahead));
    });
  }
}
