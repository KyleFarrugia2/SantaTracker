import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { BASEMAP_COLORS } from '../map/basemap';
import { loadWorld, wrapShifts, type World } from '../map/world';
import { isGoodbyeNoInkLeg, isGoodbyePhase, isGoodbyeWaypoint } from '../route/goodbye';
import { distanceKm, slerp } from '../route/geo';
import type { SantaState } from '../route/position';
import type { Schedule } from '../route/schedule';
import { PALETTE } from '../ui/icons';
import { stopDetailsHtml } from '../ui/stopInfo';
import type { Insets, TrackerView, ViewDebug } from '../views/types';
import { buildSleigh, type SleighModel } from './sleigh';

/**
 * 3D globe view (three.js, loaded only when the visitor switches to 3D).
 * Same SantaState as the 2D map; nothing here keeps its own time. Positions are unit-sphere
 * vectors, so the date line needs no special handling at all.
 */
const D2R = Math.PI / 180;
const SLEIGH_SCALE = 0.011;
/** Follow view defaults: an elevated three-quarter view from behind and to the side. */
const DEFAULT_YAW = 0.7;
const DEFAULT_PITCH = 0.65;
const DEFAULT_FOLLOW_DIST = 0.214;
/** Closest follow distance: a close-up of Santa's face and hat. */
const MIN_FOLLOW_DIST = 0.008;
const MAX_FOLLOW_DIST = 4;
/** Close-up angle: in front of Santa, a little to one side and slightly above his face. */
const FACE_YAW = 2.5;
const FACE_PITCH = 0.18;
const GROUND = 1.0;
const TRAIL_R = 1.0035;
const SAMPLE_KM = 150;

/** lat/lon -> point on a sphere of radius r (three.js SphereGeometry UV convention). */
export function toXYZ(lat: number, lon: number, r = 1, out = new THREE.Vector3()): THREE.Vector3 {
  const la = lat * D2R;
  const lo = lon * D2R;
  return out.set(r * Math.cos(la) * Math.cos(lo), r * Math.sin(la), -r * Math.cos(la) * Math.sin(lo));
}

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface GlobeOptions {
  /** WebGL failed after start-up (context lost): the app falls back to 2D. */
  onFailure: (reason: string) => void;
}

export class GlobeView implements TrackerView {
  readonly kind = '3d' as const;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly globeMat: THREE.MeshStandardMaterial;
  private readonly sleigh: SleighModel;
  private readonly sleighRoot = new THREE.Group();
  private readonly sleighPose = new THREE.Group();
  private readonly glow: THREE.Sprite;
  private readonly lanternLight: THREE.PointLight;
  private readonly stopPoints: THREE.Points;
  private readonly gifts: THREE.InstancedMesh;
  private readonly drops: THREE.Mesh[] = [];
  private readonly ring: THREE.Mesh;
  private readonly nextMarker: THREE.Sprite;
  private readonly trail: Line2[];
  private readonly trailTip: Line2[];
  /** Goodbye-only trail (world lap + skywrite) — separate so Christmas cities never redraw behind him. */
  private readonly goodbyeTrail: Line2[];
  private readonly lineMats: LineMaterial[] = [];
  private readonly ahead: THREE.Line;
  private readonly pathPts: THREE.Vector3[] = [];
  /** Index of the first path sample of leg k (leg k flies stop k-1 -> k) and its sample count. */
  private readonly legStart: number[] = [];
  private readonly legN: number[] = [];
  /** pathPts index at the North Pole rest (start of goodbye ink), or -1. */
  private readonly goodbyePathBase: number;
  private readonly popup: HTMLElement;
  private readonly reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly coarse = window.matchMedia('(pointer: coarse)').matches;

  private follow = true;
  private onFollowChange: (on: boolean) => void = () => {};
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private visible = false;
  private lastFrame = performance.now();
  private snapNext = true;
  /** Follow camera has caught up with Santa and now moves with him. */
  private locked = false;
  private readonly offset = new THREE.Vector3();
  // Camera state (current, smoothed) and targets.
  private readonly camPos = new THREE.Vector3(0, 2, 3);
  private readonly camLook = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3(0, 1, 0);
  private readonly fwdSmooth = new THREE.Vector3(1, 0, 0);
  /**
   * Follow camera orbit around Santa's head, relative to his direction of travel:
   * yaw 0 is straight behind, PI is in front (looking at his face); pitch is the
   * height angle; distance is in globe radii. Drag orbits, wheel/pinch zooms.
   */
  private orbitYaw = DEFAULT_YAW;
  private orbitPitch = DEFAULT_PITCH;
  private followDist = DEFAULT_FOLLOW_DIST;
  private lastInput = 0;
  private readonly focus = new THREE.Vector3();
  private freeDir = new THREE.Vector3(0, 0.5, 1).normalize();
  private freeDist = 3;
  private lastLeg = -2;
  private lastDone = -1;
  private lastNext = -1;
  private readonly santaPos = new THREE.Vector3();
  private lastState: SantaState | null = null;
  private readonly disposers: (() => void)[] = [];

  constructor(private readonly container: HTMLElement, private readonly schedule: Schedule, private readonly opts: GlobeOptions) {
    const probe = document.createElement('canvas');
    if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) throw new Error('WebGL is not available');

    this.renderer = new THREE.WebGLRenderer({ antialias: !this.coarse, powerPreference: this.coarse ? 'low-power' : 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.coarse ? 1.5 : 2));
    this.renderer.setClearColor(PALETTE.ink900);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const canvas = this.renderer.domElement;
    canvas.className = 'globe-canvas';
    container.appendChild(canvas);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.opts.onFailure('The 3D view stopped (graphics context lost).');
    });

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.002, 200);

    // Lights: cool moonlight plus a soft fill; the lantern adds a warm pool around Santa.
    this.scene.add(new THREE.AmbientLight('#6f8fbf', 1.1));
    const moon = new THREE.DirectionalLight('#cfe0ff', 1.6);
    moon.position.set(3, 2, 4);
    this.scene.add(moon);
    this.scene.add(new THREE.HemisphereLight('#3d5f8c', '#08121f', 0.6));

    // Globe: plain sea colour until the vector world arrives, then an illustrated texture.
    this.globeMat = new THREE.MeshStandardMaterial({ color: BASEMAP_COLORS.sea, roughness: 0.95, metalness: 0 });
    const globe = new THREE.Mesh(new THREE.SphereGeometry(GROUND, 128, 96), this.globeMat);
    this.scene.add(globe);
    this.scene.add(this.atmosphere());
    this.scene.add(this.stars());
    loadWorld().then((w) => this.applyWorld(w));

    // Route geometry along great circles.
    const stops = schedule.stops;
    this.pathPts.push(toXYZ(stops[0].lat, stops[0].lon, TRAIL_R));
    this.legStart.push(0);
    this.legN.push(0);
    for (let k = 1; k < stops.length; k++) {
      const a = stops[k - 1]!;
      const b = stops[k]!;
      this.legStart.push(this.pathPts.length - 1);
      if (a.id === 'north-pole-rest' && b.area === 'Goodbye lap') {
        // Trail begins on the ring (no pole→ring segment).
        this.legN.push(1);
        this.pathPts.push(toXYZ(b.lat, b.ulon, TRAIL_R));
        continue;
      }
      if (isGoodbyeNoInkLeg(a, b)) {
        // Home climb: zero ink so the trail never shoots up to the pole.
        this.legN.push(0);
        continue;
      }
      const parallel = Math.abs(a.lat - b.lat) < 0.05 && Math.abs(a.lat) < 80 && Math.abs(b.ulon - a.ulon) > 20;
      const n = parallel
        ? Math.max(8, Math.ceil(Math.abs(b.ulon - a.ulon) / 3))
        : Math.max(1, Math.ceil(distanceKm(a, b) / SAMPLE_KM));
      this.legN.push(n);
      for (let j = 1; j <= n; j++) {
        const f = j / n;
        if (parallel) {
          const ulon = a.ulon + (b.ulon - a.ulon) * f;
          this.pathPts.push(toXYZ(a.lat, ulon, TRAIL_R));
        } else {
          const p = slerp(a, b, f);
          this.pathPts.push(toXYZ(p.lat, p.lon, TRAIL_R));
        }
      }
    }
    const flat = this.pathPts.flatMap((v) => [v.x, v.y, v.z]);
    const mkLine = (color: string, width: number, opacity: number, positions: number[]) => {
      const g = new LineGeometry();
      g.setPositions(positions);
      const m = new LineMaterial({ color, linewidth: width, transparent: opacity < 1, opacity, depthWrite: opacity === 1 });
      this.lineMats.push(m);
      const l = new Line2(g, m);
      l.computeLineDistances();
      this.scene.add(l);
      return l;
    };
    this.trail = [mkLine(PALETTE.lantern, 7, 0.22, flat), mkLine(PALETTE.lanternSoft, 2.2, 1, flat)];
    this.trailTip = [mkLine(PALETTE.lantern, 7, 0.22, [0, 0, 0, 0, 0, 0]), mkLine(PALETTE.lanternSoft, 2.2, 1, [0, 0, 0, 0, 0, 0])];
    for (const t of this.trail) t.geometry.instanceCount = 0;

    // Ink from the first ring waypoint only — never the pole→ring drop.
    const ringIdx = schedule.goodbyeFromIndex ?? -1;
    this.goodbyePathBase = ringIdx > 0 ? this.legStart[ringIdx]! : ringIdx === 0 ? 0 : -1;
    if (this.goodbyePathBase >= 0) {
      const goodbyeFlat = this.pathPts.slice(this.goodbyePathBase).flatMap((v) => [v.x, v.y, v.z]);
      this.goodbyeTrail =
        goodbyeFlat.length >= 6
          ? [mkLine(PALETTE.lantern, 7, 0.22, goodbyeFlat), mkLine(PALETTE.lanternSoft, 2.2, 1, goodbyeFlat)]
          : [];
      for (const t of this.goodbyeTrail) {
        t.geometry.instanceCount = 0;
        t.visible = false;
      }
    } else {
      this.goodbyeTrail = [];
    }

    const aheadGeo = new THREE.BufferGeometry();
    const aheadMat = new THREE.LineDashedMaterial({ color: PALETTE.frost, dashSize: 0.008, gapSize: 0.01, transparent: true, opacity: 0.6 });
    this.ahead = new THREE.Line(aheadGeo, aheadMat);
    this.scene.add(this.ahead);

    // Upcoming stops.
    const dot = canvasTexture(64, (ctx, s) => {
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.ink900;
      ctx.fill();
      ctx.lineWidth = s * 0.12;
      ctx.strokeStyle = PALETTE.frostDim;
      ctx.stroke();
    });
    // City dots; goodbye skywrite waypoints are collapsed so they never show as stops.
    const sp = stops.slice(1, -1).flatMap((s) =>
      isGoodbyeWaypoint(s) ? [0, 0, 0] : toXYZ(s.lat, s.lon, 1.0015).toArray(),
    );
    const stopGeo = new THREE.BufferGeometry();
    stopGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    this.stopPoints = new THREE.Points(
      stopGeo,
      new THREE.PointsMaterial({ size: this.coarse ? 9 : 8, sizeAttenuation: false, map: dot, transparent: true, alphaTest: 0.3, depthWrite: false }),
    );
    this.scene.add(this.stopPoints);

    // Delivered presents: one small wrapped box standing on each finished stop.
    const giftGeo = new THREE.BoxGeometry(0.0055, 0.0055, 0.0055);
    giftGeo.translate(0, 0.00275, 0);
    const giftMat = new THREE.MeshStandardMaterial({ color: PALETTE.lantern, emissive: PALETTE.lantern, emissiveIntensity: 0.55, roughness: 0.6 });
    this.gifts = new THREE.InstancedMesh(giftGeo, giftMat, stops.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const yAxis = new THREE.Vector3(0, 1, 0);
    stops.forEach((s, i) => {
      const pos = toXYZ(s.lat, s.lon, GROUND);
      q.setFromUnitVectors(yAxis, pos.clone().normalize());
      q.multiply(new THREE.Quaternion().setFromAxisAngle(yAxis, i * 0.7));
      // North Pole and goodbye skywrite waypoints never get a present.
      const show = s.role !== 'origin' && s.role !== 'home' && !isGoodbyeWaypoint(s) && s.id !== 'north-pole-rest';
      m.compose(pos, q, new THREE.Vector3().setScalar(show ? 1 : 0));
      this.gifts.setMatrixAt(i, m);
    });
    this.gifts.count = 0;
    this.scene.add(this.gifts);

    // Presents falling during a delivery, and the ring of light on the ground.
    const dropGeo = new THREE.BoxGeometry(0.0035, 0.0035, 0.0035);
    for (let k = 0; k < 4; k++) {
      const d = new THREE.Mesh(dropGeo, k % 2 ? giftMat : new THREE.MeshStandardMaterial({ color: PALETTE.ember, emissive: PALETTE.ember, emissiveIntensity: 0.4 }));
      d.visible = false;
      this.drops.push(d);
      this.scene.add(d);
    }
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1, 48),
      new THREE.MeshBasicMaterial({ color: PALETTE.lantern, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.ring.visible = false;
    this.scene.add(this.ring);

    // Next-stop marker.
    this.nextMarker = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: canvasTexture(128, (ctx, s) => {
          ctx.beginPath();
          ctx.arc(s / 2, s / 2, s * 0.36, 0, Math.PI * 2);
          ctx.lineWidth = s * 0.08;
          ctx.strokeStyle = PALETTE.lantern;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(s / 2, s / 2, s * 0.12, 0, Math.PI * 2);
          ctx.fillStyle = PALETTE.lanternSoft;
          ctx.fill();
        }),
        sizeAttenuation: false,
        depthTest: true,
        transparent: true,
      }),
    );
    this.nextMarker.scale.setScalar(0.035);
    this.scene.add(this.nextMarker);

    // Santa.
    this.sleigh = buildSleigh();
    this.sleigh.group.scale.setScalar(SLEIGH_SCALE);
    this.sleighPose.add(this.sleigh.group);
    this.sleighRoot.add(this.sleighPose);
    this.scene.add(this.sleighRoot);
    this.lanternLight = new THREE.PointLight(PALETTE.lantern, 0.02, 0.04, 2);
    this.sleighRoot.add(this.lanternLight);
    this.glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: canvasTexture(128, (ctx, s) => {
          const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
          g.addColorStop(0, 'rgba(255,230,180,1)');
          g.addColorStop(0.2, 'rgba(255,165,58,0.75)');
          g.addColorStop(1, 'rgba(255,165,58,0)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, s, s);
        }),
        sizeAttenuation: false,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.glow.scale.setScalar(0.06);
    this.scene.add(this.glow);

    this.popup = document.createElement('div');
    this.popup.className = 'globe-popup';
    this.popup.hidden = true;
    container.appendChild(this.popup);

    this.bindInput(canvas);
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(container);
    this.disposers.push(() => ro.disconnect());
    this.resize();
  }

  // ---------------------------------------------------------------- TrackerView

  onFollow(cb: (on: boolean) => void): void {
    this.onFollowChange = cb;
  }

  isFollowing(): boolean {
    return this.follow;
  }

  setFollow(on: boolean, notify = false): void {
    if (this.follow === on) return;
    this.follow = on;
    this.locked = false;
    if (!on) {
      this.freeDir.copy(this.camPos).normalize();
      this.freeDist = Math.max(1.9, Math.min(6, this.camPos.length())); // ease out to a regional overview
    }
    if (notify) this.onFollowChange(on);
  }

  recenter(state: SantaState): void {
    if (this.follow) {
      this.snapNext = true;
      return;
    }
    this.freeDir.copy(toXYZ(state.lat, state.ulon)).normalize();
    this.freeDist = Math.min(this.freeDist, 2.2);
  }

  setInsets(insets: Insets): void {
    this.insets = insets;
    this.resize();
  }

  setVisible(on: boolean): void {
    this.visible = on;
    this.container.hidden = !on;
    if (on) {
      this.snapNext = true;
      this.lastFrame = performance.now();
      this.resize();
    } else this.popup.hidden = true;
  }

  update(state: SantaState): void {
    if (!this.visible) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.lastState = state;
    const rm = this.reduceMotion.matches;
    this.updateRoute(state);
    this.updateSleigh(state, now / 1000, rm);
    this.updateDelivery(state, rm);
    this.updateCamera(dt, rm);
    this.renderer.render(this.scene, this.camera);
  }

  debug(): ViewDebug {
    const v = this.sleigh.head.getWorldPosition(new THREE.Vector3()).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: ((v.x + 1) / 2) * r.width, y: ((1 - v.y) / 2) * r.height, gifts: this.gifts.count - 1, delivering: this.ring.visible && this.drops[0].visible, camDist: this.camPos.distanceTo(this.camLook) };
  }

  // ---------------------------------------------------------------- scene parts

  private atmosphere(): THREE.Mesh {
    const mat = new THREE.ShaderMaterial({
      uniforms: { glow: { value: new THREE.Color('#4f86c6') } },
      vertexShader: `varying vec3 vN; varying vec3 vV;
        void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 glow; varying vec3 vN; varying vec3 vV;
        void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 3.0); gl_FragColor = vec4(glow, f * 0.9); }`,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return new THREE.Mesh(new THREE.SphereGeometry(1.08, 64, 48), mat);
  }

  private stars(): THREE.Points {
    const n = this.coarse ? 900 : 1800;
    const pos = new Float32Array(n * 3);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const u = rnd() * 2 - 1;
      const t = rnd() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u) * 60;
      pos.set([r * Math.cos(t), u * 60, r * Math.sin(t)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return new THREE.Points(g, new THREE.PointsMaterial({ color: PALETTE.frost, size: 1.3, sizeAttenuation: false, transparent: true, opacity: 0.7 }));
  }

  /** Illustrated equirectangular texture plus crisp vector coastlines and borders. */
  private applyWorld(w: World): void {
    const W = this.coarse ? 2048 : 4096;
    const H = W / 2;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d')!;
    const x = (lon: number) => ((lon + 180) / 360) * W;
    const y = (lat: number) => ((90 - lat) / 180) * H;
    const sea = ctx.createLinearGradient(0, 0, 0, H);
    sea.addColorStop(0, BASEMAP_COLORS.seaDeep);
    sea.addColorStop(0.5, '#10233c');
    sea.addColorStop(1, BASEMAP_COLORS.seaDeep);
    ctx.fillStyle = sea;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = BASEMAP_COLORS.grid;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let lon = -180; lon <= 180; lon += 15) (ctx.moveTo(x(lon), 0), ctx.lineTo(x(lon), H));
    for (let lat = -75; lat <= 75; lat += 15) (ctx.moveTo(0, y(lat)), ctx.lineTo(W, y(lat)));
    ctx.stroke();
    ctx.beginPath();
    for (const poly of w.land)
      for (const d of wrapShifts(poly[0]))
        for (const ring of poly) {
          const p = ring.pts;
          ctx.moveTo(x(p[0] + d), y(p[1]));
          for (let i = 2; i < p.length; i += 2) ctx.lineTo(x(p[i] + d), y(p[i + 1]));
          ctx.closePath();
        }
    ctx.lineJoin = 'round';
    ctx.strokeStyle = BASEMAP_COLORS.coastGlow;
    ctx.lineWidth = W / 600;
    ctx.stroke();
    ctx.fillStyle = '#2f5687'; // a touch lighter than 2D: the globe is lit, not flat
    ctx.fill('evenodd');
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.globeMat.color.set('#ffffff');
    this.globeMat.map = tex;
    this.globeMat.needsUpdate = true;

    const segs = (shapes: { pts: Float32Array }[], closed: boolean, r: number) => {
      const out: number[] = [];
      const v = new THREE.Vector3();
      const u = new THREE.Vector3();
      for (const s of shapes) {
        const p = s.pts;
        const n = p.length / 2;
        for (let i = 0; i < n - (closed ? 0 : 1); i++) {
          const j = (i + 1) % n;
          toXYZ(p[i * 2 + 1], p[i * 2], r, v);
          toXYZ(p[j * 2 + 1], p[j * 2], r, u);
          out.push(v.x, v.y, v.z, u.x, u.y, u.z);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
      return g;
    };
    const coast = new THREE.LineSegments(
      segs(w.land.flat(), true, 1.0006),
      new THREE.LineBasicMaterial({ color: '#aacdf0', transparent: true, opacity: 0.55 }),
    );
    const borders = new THREE.LineSegments(
      segs(w.borders, false, 1.0006),
      new THREE.LineBasicMaterial({ color: PALETTE.frost, transparent: true, opacity: 0.18 }),
    );
    this.scene.add(coast, borders);
  }

  // ---------------------------------------------------------------- per frame

  private updateRoute(state: SantaState): void {
    const stops = this.schedule.stops;
    const last = state.lastIndex ?? -1;
    const flying = state.phase === 'flying' && state.nextIndex !== null;
    const goodbye = isGoodbyePhase(this.schedule, state.lastIndex);
    // Trail: every finished leg, plus the part of the current leg already flown.
    let segments = last >= 0 ? this.legStart[last]! + this.legN[last]! : 0;
    if (flying) segments = this.legStart[state.nextIndex!]! + Math.floor(state.legProgress * this.legN[state.nextIndex!]!);

    if (goodbye && this.goodbyePathBase >= 0 && this.goodbyeTrail.length) {
      // Hide the Christmas city trail; only ink the world lap + Merry Christmas.
      for (const t of this.trail) {
        t.geometry.instanceCount = 0;
        t.visible = false;
      }
      const local = Math.max(0, segments - this.goodbyePathBase);
      for (const t of this.goodbyeTrail) {
        t.visible = true;
        t.geometry.instanceCount = local;
      }
    } else {
      for (const t of this.goodbyeTrail) {
        t.visible = false;
        t.geometry.instanceCount = 0;
      }
      for (const t of this.trail) {
        t.visible = true;
        t.geometry.instanceCount = segments;
      }
    }

    const tipFrom = this.pathPts[segments] ?? this.pathPts[this.pathPts.length - 1]!;
    toXYZ(state.lat, state.ulon, TRAIL_R, this.santaPos);
    const aStop = state.lastIndex != null ? stops[state.lastIndex]! : null;
    const bStop = state.nextIndex != null ? stops[state.nextIndex]! : null;
    const hideTip = !!(aStop && bStop && isGoodbyeNoInkLeg(aStop, bStop));
    for (const t of this.trailTip) {
      t.visible = flying && !hideTip;
      if (flying && !hideTip) {
        (t.geometry as LineGeometry).setPositions([tipFrom.x, tipFrom.y, tipFrom.z, this.santaPos.x, this.santaPos.y, this.santaPos.z]);
      }
    }

    // Dashed line ahead: the rest of the current (or next) leg.
    const legKey = state.nextIndex ?? -1;
    if (legKey !== this.lastLeg) {
      this.lastLeg = legKey;
      if (state.nextIndex !== null) {
        const k = state.nextIndex;
        const pts = this.pathPts.slice(this.legStart[k], this.legStart[k] + this.legN[k] + 1);
        this.ahead.geometry.setFromPoints(pts);
        this.ahead.computeLineDistances();
        this.ahead.visible = true;
      } else this.ahead.visible = false;
    }

    // Delivered presents and remaining stop dots (both in stop order). Practice nights drop none.
    // Goodbye phase hides city dots entirely — this is a lap + skywrite, not another tour.
    const done = last < 0 ? 0 : state.phase === 'delivering' ? last - 1 : last;
    if (done !== this.lastDone || goodbye) {
      this.lastDone = done;
      this.gifts.count = this.schedule.mode === 'practice' || goodbye ? 0 : Math.max(0, Math.min(stops.length - 1, done + 1));
      if (goodbye) this.stopPoints.geometry.setDrawRange(0, 0);
      else this.stopPoints.geometry.setDrawRange(Math.max(0, done), Infinity);
    }
    const nextStop = state.nextIndex !== null ? stops[state.nextIndex] : null;
    const next =
      nextStop && nextStop.role !== 'home' && !isGoodbyeWaypoint(nextStop) ? state.nextIndex! : -1;
    if (next !== this.lastNext) {
      this.lastNext = next;
      this.nextMarker.visible = next >= 0;
      if (next >= 0) toXYZ(stops[next].lat, stops[next].lon, 1.003, this.nextMarker.position);
    }
    if (next >= 0) {
      const pulse = this.reduceMotion.matches ? 1 : 1 + 0.15 * Math.sin(performance.now() / 300);
      this.nextMarker.scale.setScalar(0.03 * pulse);
    }
  }

  private updateSleigh(state: SantaState, t: number, rm: boolean): void {
    const up = toXYZ(state.lat, state.ulon, 1).normalize();
    const la = state.lat * D2R;
    const lo = state.ulon * D2R;
    const north = new THREE.Vector3(-Math.sin(la) * Math.cos(lo), Math.cos(la), Math.sin(la) * Math.sin(lo));
    const east = new THREE.Vector3(-Math.sin(lo), 0, -Math.cos(lo));
    const h = state.heading * D2R;
    const fwd = north.multiplyScalar(Math.cos(h)).add(east.multiplyScalar(Math.sin(h)));
    fwd.sub(up.clone().multiplyScalar(fwd.dot(up))).normalize();
    if (!Number.isFinite(fwd.x) || fwd.lengthSq() < 0.5) fwd.copy(this.fwdSmooth);

    const goodbye = isGoodbyePhase(this.schedule, state.lastIndex);
    const delivering = this.schedule.mode !== 'practice' && !goodbye && state.phase === 'delivering';
    const alt =
      state.phase === 'flying' ? state.altitude : delivering ? 0.3 : state.phase === 'waiting' || state.phase === 'delivering' ? 0.12 : 0;
    const r = GROUND + 0.009 + alt * 0.035;
    this.sleighRoot.position.copy(up).multiplyScalar(r);
    const side = new THREE.Vector3().crossVectors(fwd, up).normalize();
    this.sleighRoot.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(fwd, up, side));

    // Pose: climb on departure, descend on arrival, gentle bob and gallop in flight.
    let pitch = 0;
    let bob = 0;
    if (state.phase === 'flying') {
      if (state.stage === 'departure') pitch = 0.32 * (1 - state.altitude) + 0.08;
      else if (state.stage === 'arrival') pitch = -0.26 * (1 - state.altitude) - 0.06;
      if (!rm) bob = Math.sin(t * 3.2) * 0.12;
    } else if (delivering && !rm) bob = Math.sin(t * 2) * 0.08;
    this.sleighPose.rotation.set(0, 0, pitch + (rm ? 0 : Math.sin(t * 1.6) * 0.02));
    this.sleighPose.position.set(0, bob * SLEIGH_SCALE, 0);
    const gallop = state.phase === 'flying' && !rm;
    this.sleigh.legs.forEach((legs, d) => {
      legs.forEach((leg, i) => {
        const front = i < 2;
        const ph = t * 11 + d * 0.9 + (i % 2) * 0.35;
        leg.rotation.z = gallop ? Math.sin(ph + (front ? 0 : Math.PI)) * 0.7 + (front ? 0.5 : -0.5) : front ? 0.15 : -0.15;
      });
    });

    this.sleighRoot.updateMatrixWorld(true);
    this.sleigh.lantern.getWorldPosition(this.glow.position);
    const glowPulse = rm ? 1 : 1 + 0.08 * Math.sin(t * 5);
    this.glow.scale.setScalar((delivering ? 0.075 : 0.055) * glowPulse);
    this.lanternLight.intensity = delivering ? 0.03 : 0.02;
  }

  /** Presents fall from the sleigh and a ring of light spreads on the ground, all as a function of sim time. */
  private updateDelivery(state: SantaState, rm: boolean): void {
    const goodbye = isGoodbyePhase(this.schedule, state.lastIndex);
    const delivering =
      this.schedule.mode !== 'practice' && !goodbye && state.phase === 'delivering' && state.lastIndex !== null;
    this.ring.visible = delivering;
    this.drops.forEach((d) => (d.visible = delivering));
    if (!delivering) return;
    const stop = this.schedule.stops[state.lastIndex!];
    const ground = toXYZ(stop.lat, stop.lon, GROUND + 0.0005);
    const up = ground.clone().normalize();
    const dp = state.deliveryProgress;
    const from = this.sleighRoot.position;
    this.drops.forEach((d, k) => {
      const f = rm ? 1 : (dp * 3 + 1 - k / 4) % 1;
      const spread = new THREE.Vector3(Math.sin(k * 2.1), 0, Math.cos(k * 2.1)).multiplyScalar(0.004 * f);
      d.position.lerpVectors(from, ground, f * f).add(spread.applyQuaternion(this.sleighRoot.quaternion));
      d.rotation.set(f * 4 + k, f * 3, 0);
      d.scale.setScalar(rm ? 0.8 : 1 - f * 0.2);
    });
    const rp = rm ? 0.6 : (dp * 3) % 1;
    this.ring.position.copy(ground);
    this.ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), up);
    this.ring.scale.setScalar(0.004 + rp * 0.03);
    (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - rp);
  }

  private updateCamera(dt: number, rm: boolean): void {
    const santa = this.sleighRoot.position;
    const up = santa.clone().normalize();
    const pos = new THREE.Vector3();
    const look = new THREE.Vector3();
    const camUp = new THREE.Vector3();
    if (this.follow) {
      // Smooth the forward direction so the camera does not whip round at each stop.
      const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(this.sleighRoot.quaternion);
      this.fwdSmooth.lerp(fwd, this.snapNext || rm ? 1 : 1 - Math.exp(-dt * 1.5));
      this.fwdSmooth.sub(up.clone().multiplyScalar(this.fwdSmooth.dot(up))).normalize();
      if (!Number.isFinite(this.fwdSmooth.x)) this.fwdSmooth.copy(fwd);
      // Portrait screens have a narrow field of view: pull back so the whole team fits
      // (not when zoomed right in on Santa's face).
      const dist = this.followDist * (this.camera.aspect < 1 && this.followDist > 0.05 ? 1.5 : 1);
      // Orbit around Santa's face in his own frame, so the view turns with the sleigh.
      const side = new THREE.Vector3().crossVectors(this.fwdSmooth, up).normalize();
      const cp = Math.cos(this.orbitPitch);
      const dir = new THREE.Vector3()
        .addScaledVector(this.fwdSmooth, -Math.cos(this.orbitYaw) * cp)
        .addScaledVector(side, Math.sin(this.orbitYaw) * cp)
        .addScaledVector(up, Math.sin(this.orbitPitch));
      this.sleigh.head.getWorldPosition(this.focus);
      pos.copy(this.focus).addScaledVector(dir, dist);
      // Never inside the globe: lift the camera, Santa stays centred because it looks at him.
      const minR = GROUND + 0.002;
      if (pos.length() < minR) pos.setLength(minR);
      look.copy(this.focus);
      camUp.copy(up);
      this.setNear(Math.min(0.002, Math.max(0.00015, dist * 0.08)));
    } else {
      pos.copy(this.freeDir).multiplyScalar(this.freeDist);
      look.set(0, 0, 0);
      camUp.set(0, 1, 0);
      this.setNear(0.002);
    }
    const far = this.camPos.distanceTo(pos) > 0.8;
    // Respond quickly while the user is dragging or zooming, ease gently otherwise.
    const rate = performance.now() - this.lastInput < 400 ? 18 : 5;
    const k = this.snapNext || rm || far ? 1 : 1 - Math.exp(-dt * rate);
    if (this.follow && (this.locked || k === 1)) {
      // Locked on: Santa stays exactly centred; only the camera's offset from him is
      // smoothed, so turns at each stop are eased but fast travel never leaves him behind.
      if (!this.locked || k === 1) this.offset.copy(pos).sub(look);
      else this.offset.lerp(pos.clone().sub(look), k);
      this.locked = true;
      this.camPos.copy(look).add(this.offset);
      this.camLook.copy(look);
    } else {
      // Easing between free orbit and follow; locks on once the camera has caught up.
      this.camPos.lerp(pos, k);
      this.camLook.lerp(look, k);
      if (this.follow && this.camPos.distanceTo(pos) < 0.003 && this.camLook.distanceTo(look) < 0.003) this.locked = true;
    }
    this.snapNext = false;
    const minR = this.follow ? GROUND + 0.002 : 1.02;
    if (this.camPos.length() < minR) this.camPos.setLength(minR);
    this.camUp.lerp(camUp, k).normalize();
    this.camera.position.copy(this.camPos);
    this.camera.up.copy(this.camUp);
    this.camera.lookAt(this.camLook);
  }

  private setNear(near: number): void {
    if (Math.abs(this.camera.near - near) < near * 0.05) return;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- input

  private bindInput(el: HTMLCanvasElement): void {
    const pointers = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let pinch = 0;
    el.style.touchAction = 'none';
    const down = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      if (pointers.size === 2) pinch = this.pinchDist(pointers);
    };
    const move = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      if (pointers.size === 2) {
        const d = this.pinchDist(pointers);
        if (pinch) this.zoom(pinch / d);
        pinch = d;
        return;
      }
      if (moved < 4) return;
      // Follow on: orbit around Santa and stay locked on him. Follow off: spin the globe.
      if (this.follow) this.orbit(dx, dy);
      else this.rotate(dx, dy);
    };
    const up = (e: PointerEvent) => {
      if (pointers.size === 1 && moved < 6) this.pick(e);
      pointers.delete(e.pointerId);
      pinch = 0;
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', (e) => pointers.delete(e.pointerId));
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoom(Math.exp(e.deltaY * (this.follow ? 0.0018 : 0.0012)));
      },
      { passive: false },
    );
    this.popup.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.globe-popup-close')) this.popup.hidden = true;
    });
  }

  private pinchDist(p: Map<number, { x: number; y: number }>): number {
    const [a, b] = [...p.values()];
    return Math.hypot(a.x - b.x, a.y - b.y) || 1;
  }

  /** Wheel / pinch: in follow mode changes the follow distance, otherwise the orbit radius. */
  private zoom(factor: number): void {
    this.lastInput = performance.now();
    if (this.follow) {
      this.followDist = Math.max(MIN_FOLLOW_DIST, Math.min(MAX_FOLLOW_DIST, this.followDist * factor));
      // Zooming in close swings gently round to the front, so the close-up is of his face.
      if (factor < 1 && this.followDist < 0.06) {
        const yaw = Math.atan2(Math.sin(this.orbitYaw), Math.cos(this.orbitYaw));
        const step = Math.min(1, (1 - factor) * 1.5);
        this.orbitYaw = yaw + ((yaw < 0 ? -FACE_YAW : FACE_YAW) - yaw) * step;
        this.orbitPitch += (FACE_PITCH - this.orbitPitch) * step;
      }
    }
    else this.freeDist = Math.max(1.12, Math.min(6, 1 + (this.freeDist - 1) * factor));
  }

  /** Drag in follow mode: swing the camera round Santa (left/right) and up/down over him. */
  private orbit(dx: number, dy: number): void {
    this.lastInput = performance.now();
    this.orbitYaw = (this.orbitYaw - dx * 0.006) % (Math.PI * 2);
    this.orbitPitch = Math.max(-0.25, Math.min(1.45, this.orbitPitch + dy * 0.006));
  }

  private rotate(dx: number, dy: number): void {
    const speed = 0.0045 * Math.max(0.05, this.freeDist - 1);
    const yAxis = new THREE.Vector3(0, 1, 0);
    this.freeDir.applyAxisAngle(yAxis, -dx * speed);
    const right = new THREE.Vector3().crossVectors(yAxis, this.freeDir).normalize();
    const next = this.freeDir.clone().applyAxisAngle(right, -dy * speed);
    if (Math.abs(next.y) < 0.985) this.freeDir.copy(next);
    this.freeDir.normalize();
  }

  /** Click a stop dot or a delivered present to see its details. */
  private pick(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const stops = this.schedule.stops;
    // Screen-space nearest stop within 14 px that is on the visible hemisphere.
    let best = -1;
    let bestD = 14;
    const v = new THREE.Vector3();
    const camDir = this.camera.position.clone();
    for (let i = 1; i < stops.length - 1; i++) {
      toXYZ(stops[i].lat, stops[i].lon, 1, v);
      if (v.clone().sub(camDir).dot(v) > 0) continue; // far side of the globe
      v.project(this.camera);
      const d = Math.hypot(((v.x - ndc.x) * rect.width) / 2, ((v.y - ndc.y) * rect.height) / 2);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best < 0) {
      this.popup.hidden = true;
      return;
    }
    this.popup.innerHTML = `<button type="button" class="globe-popup-close" aria-label="Close">×</button>${stopDetailsHtml(stops[best], stops[best - 1])}`;
    this.popup.hidden = false;
    const x = Math.min(rect.width - 290, Math.max(10, e.clientX - rect.left + 12));
    const y = Math.min(rect.height - 220, Math.max(10, e.clientY - rect.top + 12));
    this.popup.style.transform = `translate(${x}px, ${y}px)`;
  }

  private resize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Shift the picture so Santa sits in the middle of the area not covered by panels.
    const { top, right, bottom, left } = this.insets;
    const dx = (left - right) / 2;
    const dy = (top - bottom) / 2;
    if (dx || dy) this.camera.setViewOffset(w, h, -dx, -dy, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    for (const m of this.lineMats) m.resolution.set(w, h);
    if (this.visible && this.lastState) this.renderer.render(this.scene, this.camera);
  }
}

