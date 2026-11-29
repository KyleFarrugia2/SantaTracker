import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LABELS_URL, TILE_ATTRIBUTION, TILE_URL } from '../config';
import { nearestCopy, type SantaState } from '../route/position';
import type { Schedule } from '../route/schedule';

/**
 * The route uses unwrapped longitudes (continuous across the date line), so its
 * extent is wider than one world. We draw it on several adjacent world copies so
 * it looks seamless wherever the user pans, and always place Santa on the copy
 * nearest the map centre. Every leg is therefore drawn the short way.
 */
const COPIES = [-3, -2, -1, 0, 1, 2, 3];

const COLORS = {
  traveled: '#f2c14e', // gold tinsel trail behind Santa (nothing is drawn ahead of him)
  stop: '#fff7e8',
  visited: '#f2c14e',
};

export class MapView {
  readonly map: L.Map;
  private readonly renderer = L.canvas({ padding: 0.5 });
  private readonly traveled: L.Polyline[] = [];
  private readonly stopDots: L.CircleMarker[][] = []; // [stopIndex][copy]
  private readonly santa: L.Marker;
  /** 🎁 markers for stops whose delivery is finished, keyed by stop index. */
  private readonly gifts = new Map<number, { marker: L.Marker; copy: number }>();
  private readonly giftIcon = L.divIcon({ className: 'gift-marker', html: '<span>🎁</span>', iconSize: [18, 18], iconAnchor: [9, 9] });
  private deliveredUpTo = 0;
  private lastIndexDrawn: number | null | undefined = undefined;
  private lastRouteKey = '';
  private follow = true;
  /** Screen area covered by the dashboard / dev panel, so Santa is centred in what is left. */
  private insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private lastFollowTarget: L.LatLng | null = null;
  private onFollowChange: (on: boolean) => void = () => {};

  constructor(container: HTMLElement, private readonly schedule: Schedule) {
    const first = schedule.stops[0];
    this.map = L.map(container, {
      center: [first.lat, first.ulon],
      zoom: 3,
      minZoom: 2,
      maxZoom: 10,
      worldCopyJump: false,
      zoomControl: false,
      preferCanvas: true,
      // North edge past the tiles' 85° limit so the North Pole launch site can be centred.
      maxBounds: L.latLngBounds([-85, -1260], [88, 900]),
      tapTolerance: 20,
      maxBoundsViscosity: 1,
    });
    // Touch screens pinch to zoom; buttons only for mouse users.
    if (!window.matchMedia('(pointer: coarse)').matches) L.control.zoom({ position: 'bottomleft' }).addTo(this.map);
    L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxNativeZoom: 16, maxZoom: 19 }).addTo(this.map);
    this.map.createPane('labels').style.zIndex = '450'; // above route lines, below markers
    this.map.getPane('labels')!.style.pointerEvents = 'none';
    L.tileLayer(LABELS_URL, { pane: 'labels', maxNativeZoom: 16, maxZoom: 19, opacity: 0.8 }).addTo(this.map);

    COPIES.forEach(() => {
      this.traveled.push(
        L.polyline([], { renderer: this.renderer, color: COLORS.traveled, weight: 2.5, opacity: 0.9, interactive: false }).addTo(this.map),
      );
    });

    schedule.stops.forEach((s) => {
      if (s.home) {
        this.stopDots.push([]); // same place as the launch dot
        return;
      }
      const dots = COPIES.map((k) =>
        L.circleMarker([s.lat, s.ulon + k * 360], {
          renderer: this.renderer,
          radius: s.origin ? 6 : s.waypoint ? 2.5 : 3,
          color: COLORS.stop,
          weight: 1,
          fillColor: COLORS.stop,
          fillOpacity: 0.6,
          opacity: 0.8,
        })
          .bindTooltip(s.origin || s.city.includes(s.country) ? s.city : `${s.city}, ${s.country}`, { direction: 'top', offset: [0, -4] })
          .addTo(this.map),
      );
      this.stopDots.push(dots);
    });

    this.santa = L.marker([first.lat, first.ulon], {
      icon: L.divIcon({
        className: 'santa-marker',
        html: '<div class="santa-halo"></div><div class="santa-badge" aria-label="Santa">🎅</div><div class="santa-gift" aria-hidden="true">🎁</div>',
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      }),
      keyboard: false,
      zIndexOffset: 1000,
    }).addTo(this.map);

    // Panning by hand releases follow mode so the user can explore freely.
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
    if (notify) this.onFollowChange(on);
  }

  setInsets(insets: { top: number; right: number; bottom: number; left: number }): void {
    this.insets = insets;
    this.lastFollowTarget = null;
  }

  /** Map centre that puts `latlng` in the middle of the uncovered part of the screen. */
  private centerFor(latlng: L.LatLngExpression): L.LatLng {
    const { top, right, bottom, left } = this.insets;
    const shift = L.point((left - right) / 2, (top - bottom) / 2);
    const z = this.map.getZoom();
    return this.map.unproject(this.map.project(latlng, z).subtract(shift), z);
  }

  /** Recentre on Santa once (used after a jump in the dev panel). */
  centerOnSanta(state: SantaState): void {
    const lon = nearestCopy(state.ulon, this.map.getCenter().lng);
    this.lastFollowTarget = null;
    this.map.panTo(this.centerFor([state.lat, lon]), { animate: true, duration: 0.6 });
  }

  update(state: SantaState): void {
    const center = this.map.getCenter();
    const lon = nearestCopy(state.ulon, center.lng);
    this.santa.setLatLng([state.lat, lon]);
    this.santa.getElement()?.classList.toggle('is-delivering', state.phase === 'delivering');

    if (this.follow) {
      const target = this.centerFor([state.lat, lon]);
      const z = this.map.getZoom();
      const moved = (a: L.LatLng, b: L.LatLng) => this.map.project(a, z).distanceTo(this.map.project(b, z)) > 0.5;
      // Skip when already there, or when the map edge clamps us and the target hasn't changed.
      if (moved(target, this.map.getCenter()) && (!this.lastFollowTarget || moved(target, this.lastFollowTarget))) {
        this.map.panTo(target, { animate: false });
        this.lastFollowTarget = target;
      }
    }

    // Trail up to Santa's current position. Skip redraws while he hasn't moved a pixel.
    const px = this.map.project([state.lat, state.ulon], this.map.getZoom());
    const routeKey = `${state.lastIndex}|${Math.round(px.x * 2)}|${Math.round(px.y * 2)}|${this.map.getZoom()}`;
    if (routeKey !== this.lastRouteKey) {
      this.lastRouteKey = routeKey;
      this.drawRoute(state);
    }

    // A stop is done once Santa has left it (the origin never gets a gift).
    const done = state.lastIndex === null ? 0 : state.phase === 'delivering' ? state.lastIndex - 1 : state.lastIndex;
    if (done !== this.deliveredUpTo) this.setDelivered(done);

    if (state.lastIndex !== this.lastIndexDrawn) {
      const visitedUpTo = state.lastIndex ?? -1;
      this.stopDots.forEach((dots, i) => {
        const visited = i <= visitedUpTo;
        const style = visited
          ? { color: COLORS.visited, fillColor: COLORS.visited, fillOpacity: 0, opacity: 0 } // the 🎁 takes its place
          : { color: COLORS.stop, fillColor: COLORS.stop, fillOpacity: 0.6, opacity: 0.8 };
        dots.forEach((d) => d.setStyle(style));
      });
      this.lastIndexDrawn = state.lastIndex;
    }
  }

  /** Add or remove 🎁 markers so stops 1..upTo (inclusive) show as delivered. */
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
      if (this.gifts.has(i) || s.home) continue;
      const copy = Math.round((centerLng - s.ulon) / 360);
      const marker = L.marker([s.lat, s.ulon + copy * 360], { icon: this.giftIcon, interactive: false, keyboard: false }).addTo(this.map);
      this.gifts.set(i, { marker, copy });
    }
    this.deliveredUpTo = upTo;
  }

  /** Keep each 🎁 on the world copy nearest the view (needed after panning across the date line). */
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
    const done = state.lastIndex === null ? [] : stops.slice(0, state.lastIndex + 1).map((s) => [s.lat, s.ulon] as [number, number]);
    if (state.phase === 'flying') done.push([state.lat, state.ulon]);
    COPIES.forEach((k, ci) => {
      this.traveled[ci].setLatLngs(done.map(([a, b]) => [a, b + k * 360] as [number, number]));
    });
  }
}
