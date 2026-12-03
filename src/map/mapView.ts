import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { isGoodbyeNoInkLeg, isGoodbyePhase, isGoodbyeWaypoint } from '../route/goodbye';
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
 *
 * Lat 90 sits above Leaflet's Mercator top (~85°). We still sample the true geographic leg
 * (so the trail stays under Santa), and only clamp latitudes onto the map. The pole endpoint
 * is placed on the top edge at the longitude the leg actually uses — never remapped onto a
 * shorter fake vertical, which made the trail run ahead of him.
 */
const COPIES = [-3, -2, -1, 0, 1, 2, 3];
const SAMPLE_KM = 120;
/** Inside Leaflet's mercator range. */
const MAP_MAX_LAT = 85;
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

type LL = [number, number];

function isPoleStop(s: { lat: number; id?: string; role?: string }): boolean {
  return Math.abs(s.lat) >= 89.5 || s.role === 'origin' || s.role === 'home' || !!s.id?.startsWith('north-pole');
}

function clampLat(lat: number): number {
  return Math.max(-MAP_MAX_LAT, Math.min(MAP_MAX_LAT, lat));
}

/** Pole endpoint on the top edge, using the longitude of the true leg (not a fake shortcut). */
function poleEndpoint(pole: Stop, other: Stop): LL {
  const tip = slerp(pole, other, 0.02);
  const ulon = unwrapNear(tip.lon, pole.ulon);
  return [MAP_MAX_LAT, ulon];
}

function stopPoint(s: Stop, toward: Stop): LL {
  return isPoleStop(s) ? poleEndpoint(s, toward) : [s.lat, s.ulon];
}

/** Great-circle samples from a to b (excluding a), unwrapped to stay continuous. */
function legSamples(a: Stop, b: Stop, upTo = 1): LL[] {
  // Same-latitude world-lap arcs: step by longitude so the ring stays on the parallel
  // instead of bowing as a great-circle chord.
  const sameLat = Math.abs(a.lat - b.lat) < 0.05 && Math.abs(a.lat) < 80;
  const lonSpan = Math.abs(b.ulon - a.ulon);
  const n = sameLat && lonSpan > 20
    ? Math.max(8, Math.ceil(lonSpan / 3))
    : Math.max(1, Math.ceil(distanceKm(a, b) / SAMPLE_KM));
  const out: LL[] = [];
  let ref = stopPoint(a, b)[1];
  for (let j = 1; j <= n; j++) {
    const f = j / n;
    if (f > upTo) break;
    if (sameLat && lonSpan > 20) {
      const ulon = a.ulon + (b.ulon - a.ulon) * f;
      ref = ulon;
      out.push([clampLat(a.lat), ulon]);
    } else {
      const p = slerp(a, b, f);
      ref = unwrapNear(p.lon, ref);
      out.push([clampLat(p.lat), ref]);
    }
  }
  return out;
}

/** Mercator y in degree units (same scale as longitude), so curves are shaped on screen. */
const mercY = (lat: number) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI;
const mercLat = (y: number) => (360 / Math.PI) * Math.atan(Math.exp((y * Math.PI) / 180)) - 90;
const TOP_Y = mercY(MAP_MAX_LAT);
const POLE_CURVE_SAMPLES = 48;

/** A leg between the North Pole and a town (either way). */
function isPoleLeg(a: Stop, b: Stop): boolean {
  return isPoleStop(a) !== isPoleStop(b);
}

/**
 * Where the North Pole label sits: midway between the longitudes Santa really uses to leave
 * and to come back, so both curved pole legs meet it from nearby.
 */
function poleLabelLon(stops: Stop[]): number {
  if (stops.length < 2) return stops[0]?.ulon ?? 0;
  const out = poleEndpoint(stops[0]!, stops[1]!)[1];
  const back = stops.findIndex((s, i) => i > 1 && isPoleStop(s));
  return back < 0 ? out : (out + unwrapNear(poleEndpoint(stops[back]!, stops[back - 1]!)[1], out)) / 2;
}

/**
 * Pole leg on the flat map: a smooth arc from the North Pole label down to the town (or back),
 * instead of a ruler-straight vertical line. Shaped in Mercator space so it looks curved on
 * screen; it bows sideways/southward and never rises above the top edge.
 */
function poleCurve(a: Stop, b: Stop, poleLon: number, f: number): LL {
  const outbound = isPoleStop(a);
  const town = outbound ? b : a;
  const pinLon = nearestCopy(poleLon, town.ulon);
  const townPt = { x: town.ulon, y: mercY(town.lat) };
  const pinPt = { x: pinLon, y: TOP_Y };
  const p0 = outbound ? pinPt : townPt;
  const p2 = outbound ? townPt : pinPt;
  const dx = p2.x - p0.x;
  const dy = p2.y - p0.y;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  if (Math.abs(ny) < 0.3) {
    // Mostly north-south: leave the pole swinging east, come home swinging in from the west.
    const want = outbound ? 1 : -1;
    if (Math.sign(nx) !== want) {
      nx = -nx;
      ny = -ny;
    }
  } else if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  const bow = Math.max(6, 0.28 * len);
  const c = { x: (p0.x + p2.x) / 2 + nx * bow, y: Math.min(TOP_Y, (p0.y + p2.y) / 2 + ny * bow) };
  const t = Math.max(0, Math.min(1, f));
  const u = 1 - t;
  const x = u * u * p0.x + 2 * u * t * c.x + t * t * p2.x;
  const y = Math.min(TOP_Y, u * u * p0.y + 2 * u * t * c.y + t * t * p2.y);
  return [mercLat(y), x];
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
  /** One North Pole pin kept at the top of the view (pole longitude is arbitrary on a 2D map). */
  private readonly polePin: L.Marker;
  private readonly gifts = new Map<number, { marker: L.Marker; copy: number }>();
  private readonly giftIcon = L.divIcon({ className: 'gift-pin', html: giftSvg(), iconSize: [16, 16], iconAnchor: [8, 10] });
  private deliveredUpTo = 0;
  private lastIndexDrawn: number | null | undefined = undefined;
  private lastGoodbyeDrawn = false;
  private lastRouteKey = '';
  private lastNext: number | null = -1;
  private follow = true;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private lastFollowTarget: L.LatLng | null = null;
  private onFollowChange: (on: boolean) => void = () => {};

  constructor(private readonly container: HTMLElement, private readonly schedule: Schedule) {
    const stops = schedule.stops;
    const first = stops[0];
    this.poleLon = poleLabelLon(stops);
    const start = this.endPoint(first, stops[1] ?? first);
    this.map = L.map(container, {
      center: start,
      zoom: 3,
      minZoom: 2,
      maxZoom: 9,
      worldCopyJump: false,
      zoomControl: false,
      preferCanvas: true,
      maxBounds: L.latLngBounds([-MAP_MAX_LAT, -1260], [MAP_MAX_LAT + 0.5, 900]),
      maxBoundsViscosity: 1,
      tapTolerance: 20,
      attributionControl: true,
    });
    if (!window.matchMedia('(pointer: coarse)').matches) L.control.zoom({ position: 'bottomright' }).addTo(this.map);
    this.map.attributionControl.setPrefix(false).addAttribution('Map data: Natural Earth');
    createBasemap().addTo(this.map);

    // Route geometry — true great circles, latitudes clamped onto the map.
    // Pole ↔ ring legs never connect in ink (that drew a vertical line to the North Pole).
    this.path.push(start);
    this.ends.push(0);
    for (let k = 1; k < stops.length; k++) {
      const a = stops[k - 1]!;
      const b = stops[k]!;
      if (a.id === 'north-pole-rest' && b.area === 'Goodbye lap') {
        // Start the yellow trail on the ring — not from the pole.
        this.path.push([clampLat(b.lat), b.ulon]);
      } else if (isGoodbyeNoInkLeg(a, b)) {
        // Climb home: no new points (keeps the trail on the parallel).
      } else {
        this.path.push(...this.legPts(a, b));
      }
      this.ends.push(this.path.length - 1);
    }

    const line = (o: L.PolylineOptions) => L.polyline([], { renderer: this.renderer, interactive: false, ...o }).addTo(this.map);
    for (let i = 0; i < COPIES.length; i++) {
      this.trailGlow.push(line({ color: PALETTE.lantern, weight: 7, opacity: 0.16, lineCap: 'round' }));
      this.trail.push(line({ color: PALETTE.lanternSoft, weight: 2, opacity: 0.95, lineCap: 'round' }));
      this.ahead.push(line({ color: PALETTE.frost, weight: 1.5, opacity: 0.55, dashArray: '2 6', lineCap: 'round' }));
    }

    stops.forEach((s, i) => {
      // Goodbye skywrite waypoints are trail-only — no city dots.
      if (s.role === 'home' || s.role === 'origin' || isGoodbyeWaypoint(s)) {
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

    // North Pole label: one fixed spot on the top edge (see placePole).
    this.polePin = L.marker([87, first.ulon], {
      icon: L.divIcon({
        className: 'pole-pin',
        html: '<span class="pole-star"></span><span class="pole-label">North Pole</span>',
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      }),
      interactive: false,
      keyboard: false,
      zIndexOffset: 200,
    }).addTo(this.map);

    this.nextPin = L.marker([0, 0], {
      icon: L.divIcon({ className: 'next-pin', html: '<span class="next-ring"></span><span class="next-label"></span>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      interactive: false,
      keyboard: false,
      zIndexOffset: 500,
    });

    this.santa = L.marker(start, {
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
    this.map.on('moveend', () => {
      this.placeGifts();
      this.placePole();
    });
    this.map.on('zoomend', () => this.placePole());
    this.placePole();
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
    const [lat, lon] = this.displayPos(state);
    this.lastFollowTarget = null;
    this.map.panTo(this.centerFor([lat, lon]), { animate: !reduceMotion(), duration: 0.6 });
  }

  update(state: SantaState): void {
    if (this.container.hidden) return;
    const [lat, lon] = this.displayPos(state);
    this.santa.setLatLng([lat, lon]);
    this.styleSanta(state);

    if (this.follow) {
      const target = this.centerFor([lat, lon]);
      const z = this.map.getZoom();
      const moved = (a: L.LatLng, b: L.LatLng) => this.map.project(a, z).distanceTo(this.map.project(b, z)) > 0.5;
      if (moved(target, this.map.getCenter()) && (!this.lastFollowTarget || moved(target, this.lastFollowTarget))) {
        this.map.panTo(target, { animate: false });
        this.lastFollowTarget = target;
      }
    }

    // Bucket leg progress so we don't rebuild huge polylines on every pixel (goodbye skywrite).
    const routeKey = `${state.lastIndex}|${state.nextIndex}|${state.phase}|${Math.round(state.legProgress * 40)}|${this.map.getZoom()}`;
    if (routeKey !== this.lastRouteKey) {
      this.lastRouteKey = routeKey;
      this.drawRoute(state, lat, lon);
    }

    // A stop is done once its delivery has finished (practice nights leave no gifts).
    const done = state.lastIndex === null ? 0 : state.phase === 'delivering' ? state.lastIndex - 1 : state.lastIndex;
    const goodbye = isGoodbyePhase(this.schedule, state.lastIndex);
    // Goodbye: Christmas is over — clear every gift marker; no new drops.
    if (goodbye) {
      if (this.gifts.size) {
        for (const [, g] of this.gifts) g.marker.remove();
        this.gifts.clear();
      }
      this.deliveredUpTo = -1;
    } else if (done !== this.deliveredUpTo) {
      this.setDelivered(done);
    }

    if (state.lastIndex !== this.lastIndexDrawn || goodbye !== this.lastGoodbyeDrawn) {
      const visitedUpTo = done;
      this.stopDots.forEach((dots, i) => {
        // During the goodbye lap, hide every delivery city so it doesn't look like another tour.
        const hide = goodbye || i <= visitedUpTo;
        dots.forEach((d) => d.setStyle(hide ? { opacity: 0, fillOpacity: 0 } : { opacity: 0.9, fillOpacity: 1 }));
      });
      this.lastIndexDrawn = state.lastIndex;
      this.lastGoodbyeDrawn = goodbye;
    }

    // "Where he's going next" pin — hidden during the silent goodbye skywrite.
    const nextStop = state.nextIndex !== null ? this.schedule.stops[state.nextIndex] : null;
    const nextIdx =
      nextStop && nextStop.role !== 'home' && !isGoodbyeWaypoint(nextStop) ? state.nextIndex : null;
    if (nextIdx !== this.lastNext) {
      this.lastNext = nextIdx;
      if (nextIdx === null) this.nextPin.remove();
      else {
        const n = this.schedule.stops[nextIdx]!;
        this.nextPin.addTo(this.map);
        const el = this.nextPin.getElement()?.querySelector('.next-label');
        if (el) el.textContent = n.city;
      }
    }
    if (nextIdx !== null) {
      const n = this.schedule.stops[nextIdx]!;
      this.nextPin.setLatLng([n.lat, nearestCopy(n.ulon, lon)]);
    }
  }

  /** Marker pose: faces the direction of travel, lifts with altitude, drops presents while delivering. */
  private styleSanta(state: SantaState): void {
    const el = (this.santaEl ??= this.santa.getElement()?.querySelector<HTMLElement>('.santa') ?? null);
    if (!el) return;
    const practice = this.schedule.mode === 'practice';
    const goodbye = isGoodbyePhase(this.schedule, state.lastIndex);
    // Practice + goodbye never drop presents (Christmas deliveries are already finished).
    const delivering = state.phase === 'delivering' && !practice && !goodbye;
    const h = state.heading;
    const west = h > 180 && h < 360;
    const tilt = -Math.max(-28, Math.min(28, west ? h - 270 : 90 - h)); // nose up when heading poleward-ish
    // Practice touchdowns are sleigh checks, not deliveries — no gift-drop animation.
    el.dataset.phase = delivering ? 'delivering' : state.phase === 'delivering' ? 'waiting' : state.phase;
    el.dataset.stage = state.stage ?? '';
    el.style.setProperty('--flip', west ? '-1' : '1');
    el.style.setProperty('--tilt', `${state.phase === 'flying' ? tilt : 0}deg`);
    el.style.setProperty('--alt', String(state.phase === 'flying' ? state.altitude : delivering ? 0.35 : 0.15));
    const dp = delivering ? state.deliveryProgress : 0;
    el.style.setProperty('--ring', String(dp > 0 ? (dp * 3) % 1 : 0));
    el.querySelectorAll<HTMLElement>('.drop').forEach((d, k) => {
      const f = dp > 0 ? (dp * 3 + 1 - k / 3) % 1 : 0;
      d.style.setProperty('--f', f.toFixed(3));
    });
  }

  private setDelivered(upTo: number): void {
    if (this.schedule.mode === 'practice') {
      for (const [, g] of this.gifts) g.marker.remove();
      this.gifts.clear();
      this.deliveredUpTo = upTo;
      return;
    }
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
      if (this.gifts.has(i) || s.role === 'home' || s.id === 'north-pole-rest' || isGoodbyeWaypoint(s)) continue;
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

  /**
   * The North Pole is a fixed place: one label on the top edge (on the world copy nearest the
   * view). Santa's curved pole legs start and end exactly on it; it never moves with him.
   */
  private readonly poleLon: number;

  private placePole(): void {
    this.polePin.setLatLng([MAP_MAX_LAT, nearestCopy(this.poleLon, this.map.getCenter().lng)]);
  }

  /** A stop as drawn on the flat map; the North Pole is the label's spot. */
  private endPoint(s: Stop, toward: Stop): LL {
    if (isPoleStop(s) && !isPoleStop(toward)) return [MAP_MAX_LAT, nearestCopy(this.poleLon, toward.ulon)];
    return stopPoint(s, toward);
  }

  /** Points along a leg (excluding its start) up to fraction upTo; pole legs are curved. */
  private legPts(a: Stop, b: Stop, upTo = 1): LL[] {
    if (!isPoleLeg(a, b)) return legSamples(a, b, upTo);
    const out: LL[] = [];
    for (let j = 1; j <= POLE_CURVE_SAMPLES; j++) {
      const f = j / POLE_CURVE_SAMPLES;
      if (f > upTo) break;
      out.push(poleCurve(a, b, this.poleLon, f));
    }
    return out;
  }

  /**
   * Santa on the flat map. Same great-circle as the sim; if he's above the Mercator top,
   * sit on the trail's pole tip (not at origin lon −157, which left the trail ahead of him).
   * During the goodbye drop onto the ring, follow clamped lat so he isn't stuck on the top edge.
   */
  private displayPos(state: SantaState): LL {
    const center = this.map.getCenter().lng;
    const stops = this.schedule.stops;
    const a0 = state.lastIndex === null ? null : stops[state.lastIndex]!;
    const b0 = state.nextIndex === null ? null : stops[state.nextIndex]!;
    if (a0 && b0 && state.phase === 'flying' && isPoleLeg(a0, b0)) {
      const [la, lo] = poleCurve(a0, b0, this.poleLon, state.legProgress);
      return [la, nearestCopy(lo, center)];
    }
    // At the North Pole (before lift-off, between runs, back home): on the label.
    const here = a0 ?? stops[0]!;
    if (isPoleStop(here) && state.phase !== 'flying') return [MAP_MAX_LAT, nearestCopy(this.poleLon, center)];
    const goodbye = isGoodbyePhase(this.schedule, state.lastIndex);
    if (goodbye && state.phase === 'flying') {
      return [clampLat(state.lat), nearestCopy(state.ulon, center)];
    }
    if (state.lat <= MAP_MAX_LAT) {
      return [state.lat, nearestCopy(state.ulon, center)];
    }
    if (state.phase === 'flying' && state.lastIndex != null && state.nextIndex != null) {
      const p = slerp(stops[state.lastIndex]!, stops[state.nextIndex]!, Math.max(state.legProgress, 0.02));
      return [MAP_MAX_LAT, nearestCopy(unwrapNear(p.lon, state.ulon), center)];
    }
    const a = state.lastIndex === null ? stops[0]! : stops[state.lastIndex]!;
    const b = state.nextIndex != null ? stops[state.nextIndex]! : stops[1]!;
    const tip = isPoleStop(a) ? poleEndpoint(a, b) : stopPoint(a, b);
    return [MAP_MAX_LAT, nearestCopy(tip[1], center)];
  }

  private drawRoute(state: SantaState, hereLat: number, hereLon: number): void {
    const stops = this.schedule.stops;
    const goodbyeFrom = this.schedule.goodbyeFromIndex;
    const inGoodbye = goodbyeFrom != null && state.lastIndex != null && state.lastIndex >= goodbyeFrom - 1;
    // Ink starts at the first ring waypoint — never from the North Pole rest.
    const trailFrom = inGoodbye && goodbyeFrom != null ? this.ends[goodbyeFrom]! : 0;
    let done: LL[] = [];
    let ahead: LL[] = [];

    if (state.lastIndex === null) {
      ahead = [this.endPoint(stops[0]!, stops[1]!), ...this.legPts(stops[0]!, stops[1]!)];
    } else {
      const a = stops[state.lastIndex]!;
      const b = state.nextIndex !== null ? stops[state.nextIndex]! : null;
      const leavingPole = a.id === 'north-pole-rest';
      const goingHome = !!b && isGoodbyeNoInkLeg(a, b);

      if (leavingPole) {
        // Drop onto the ring with no yellow trail from the pole.
        done = [];
        ahead = [];
      } else {
        done = this.path.slice(trailFrom, this.ends[state.lastIndex]! + 1);
        if (b && state.phase === 'flying' && !goingHome) {
          done.push(...this.legPts(a, b, state.legProgress));
          const ref = done.length ? done[done.length - 1]![1] : this.endPoint(a, b)[1];
          const here: LL = [hereLat, nearestCopy(hereLon, ref)];
          done.push(here);
          ahead = [here, ...this.legPts(a, b).filter((_, j, arr) => (j + 1) / arr.length > state.legProgress)];
        } else if (b && !goingHome) {
          ahead = [this.endPoint(a, b), ...this.legPts(a, b)];
        }
      }
    }

    COPIES.forEach((k, ci) => {
      const shift = (pts: LL[]) => pts.map(([la, lo]) => [la, lo + k * 360] as LL);
      this.trailGlow[ci]!.setLatLngs(shift(done));
      this.trail[ci]!.setLatLngs(shift(done));
      this.ahead[ci]!.setLatLngs(shift(ahead));
    });
  }
}
