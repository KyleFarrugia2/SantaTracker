import './styles.css';
import { SimClock } from './clock';
import { ADMIN_LOGIN, resolveTripYear, seasonFor } from './config';
import { MapView } from './map/mapView';
import { santaStateAt, type SantaState } from './route/position';
import { buildSchedule, loadRoute, type Schedule } from './route/schedule';
import { logoutAdmin, setupAdmin } from './ui/admin';
import { showLock } from './ui/lock';
import { startSnow } from './ui/snow';
import { setupMusic } from './ui/music';
import { Overlay, type ViewKind } from './ui/overlay';
import type { Insets, TrackerView } from './views/types';

const season = seasonFor();
const app = document.getElementById('app')!;
startSnow(app);
const VIEW_PREF = 'santa-tracker:view';

interface Tracker {
  enableDevTools(): Promise<void>;
}
let tracker: Promise<Tracker> | null = null;
let removeLock: (() => void) | null = null;

/** Load this year's route, then build the views, the flight board and the frame loop. Runs once. */
async function startTracker(): Promise<Tracker> {
  const schedule: Schedule = buildSchedule(await loadRoute(resolveTripYear()));
  if (schedule.errors.length) console.error(`Route validation: ${schedule.errors.length} problem(s)\n` + schedule.errors.join('\n'));
  removeLock?.();
  removeLock = null;
  document.body.classList.add('is-unlocked');

  // One clock and one schedule drive everything: both views, the board and the dev slider.
  const clock = new SimClock(schedule.start, schedule.end);
  const stateNow = (): SantaState => santaStateAt(schedule, clock.time());

  const mapEl = document.getElementById('map')!;
  const globeEl = document.createElement('div');
  globeEl.id = 'globe';
  globeEl.hidden = true;
  mapEl.after(globeEl);

  const map2d = new MapView(mapEl, schedule);
  let globe: TrackerView | null = null;
  let view: TrackerView = map2d;
  let following = true;
  let insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

  const overlay = new Overlay(app, schedule, {
    onFollow: (on) => {
      following = on;
      view.setFollow(on);
      if (on) view.recenter(stateNow());
    },
    onView: (kind) => void setView(kind),
  });
  overlay.setFollow(true);
  const userBrokeFollow = (on: boolean) => {
    following = on;
    overlay.setFollow(on);
  };
  map2d.onFollow(userBrokeFollow);
  setupMusic(document.querySelector<HTMLButtonElement>('.overlay .music-btn')!);

  const activate = (next: TrackerView): void => {
    const state = stateNow();
    next.setInsets(insets);
    next.setFollow(following);
    next.setVisible(true);
    next.update(state);
    if (!following) next.recenter(state);
    if (next !== view) view.setVisible(false);
    view = next;
    overlay.setView(next.kind);
    document.body.dataset.view = next.kind;
  };

  const toast = (msg: string): void => {
    const t = document.createElement('div');
    t.className = 'toast';
    t.setAttribute('role', 'status');
    t.textContent = msg;
    app.appendChild(t);
    window.setTimeout(() => t.classList.add('is-leaving'), 5000);
    window.setTimeout(() => t.remove(), 5600);
  };

  /** The 3D globe is fetched on first use. If it cannot start, the 2D map stays on. */
  const fallback = (msg: string): void => {
    globe = null;
    globeEl.replaceChildren();
    globeEl.hidden = true;
    activate(map2d);
    document.body.classList.add('no-3d');
    localStorage.setItem(VIEW_PREF, '2d');
    toast(msg);
  };
  let loading3d = false;
  const setView = async (kind: ViewKind): Promise<void> => {
    if (kind === view.kind || loading3d) return;
    localStorage.setItem(VIEW_PREF, kind);
    if (kind === '2d') return activate(map2d);
    if (!globe) {
      loading3d = true;
      overlay.setView('3d', true);
      try {
        const { GlobeView } = await import('./globe/globeView');
        globe = new GlobeView(globeEl, schedule, {
          onFailure: (reason) => fallback(`${reason} Showing the 2D map.`),
        });
        globe.onFollow(userBrokeFollow);
      } catch (err) {
        console.error('3D view failed to start', err);
        loading3d = false;
        fallback("The 3D globe isn't available on this device, so you're seeing the 2D map.");
        return;
      }
      loading3d = false;
    }
    activate(globe);
  };

  /** Keep Santa centred in the part of the screen the panels leave uncovered. */
  /**
   * Lay the views out around the floating panels so Follow keeps Santa in the middle of
   * the visible area. Phones in portrait: the views start below the card (Santa can never
   * hide under it, even at the North Pole). Elsewhere the card and dev panel float over
   * the map and the centre is offset away from them.
   */
  let mapTop = -1;
  const updateInsets = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const card = overlay.el.getBoundingClientRect();
    const stacked = card.width > w * 0.6; // phone portrait: card spans the width
    const top = stacked ? Math.round(card.bottom + 6) : 0;
    if (top !== mapTop) {
      mapTop = top;
      document.documentElement.style.setProperty('--map-top', `${top}px`);
      map2d.map.invalidateSize({ pan: false });
    }
    const next: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
    if (card.width && !stacked) next.left = card.right;
    const dev = document.querySelector('.dev-panel')?.getBoundingClientRect();
    if (dev && dev.height > 80 && !document.body.classList.contains('is-visitor-view')) {
      if (dev.top > h * 0.3) next.bottom = h - dev.top; // docked along the bottom
      else next.right = w - dev.left; // docked down the right side
    }
    insets = next;
    view.setInsets(next);
  };
  const panelObserver = new ResizeObserver(updateInsets);
  panelObserver.observe(overlay.el);
  window.addEventListener('resize', updateInsets);
  updateInsets();

  let devPanel: { update(state: SantaState): void } | null = null;

  /** Developer tools: only loaded after an admin logs in. */
  const enableDevTools = async (): Promise<void> => {
    if (devPanel) return;
    // Outside the live window there is nothing to watch in real time: open in preview at launch.
    if (!clock.isWithinLiveWindow()) clock.seek(schedule.start);
    const { DevPanel } = await import('./dev/devPanel');
    devPanel = new DevPanel(app, schedule, clock, {
      onJump: () => {
        const s = stateNow();
        if (!view.isFollowing() || view.kind === '3d') view.recenter(s);
      },
      onLogout: logoutAdmin,
      onVisitorView: () => setVisitorView(true),
    });
    document.body.classList.add('is-admin');
    panelObserver.observe(document.querySelector('.dev-panel')!);
    updateInsets();
    // Handle for automated checks and console poking.
    Object.assign(window, {
      __santa: { schedule, clock, state: stateNow, setView, view: () => view.kind, following: () => view.isFollowing(), debug: () => view.debug(), insets: () => insets },
    });
  };

  /** Admin "Visitor view": hide the dev panel and follow the real clock, exactly as visitors see it. */
  let backBtn: HTMLButtonElement | null = null;
  const setVisitorView = (on: boolean): void => {
    document.body.classList.toggle('is-visitor-view', on);
    if (on) {
      clock.goLive();
      view.recenter(stateNow());
      if (!backBtn) {
        backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'admin-btn visitor-exit';
        backBtn.textContent = '🛠 Dev tools';
        backBtn.title = 'Leave visitor view';
        backBtn.addEventListener('click', () => setVisitorView(false));
        app.appendChild(backBtn);
      }
    }
    updateInsets();
  };

  const frame = (ts: number) => {
    clock.tick(ts);
    const state = stateNow();
    view.update(state);
    overlay.update(state, clock.mode);
    devPanel?.update(state);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  const wanted = new URLSearchParams(location.search).get('view') ?? localStorage.getItem(VIEW_PREF);
  if (wanted === '3d') void setView('3d');

  return { enableDevTools };
}

function start(): Promise<Tracker> {
  tracker ??= startTracker();
  return tracker;
}

// Admins skip the lock (a saved session logs in straight away, before the lock check).
if (ADMIN_LOGIN) setupAdmin(app, () => void start().then((t) => t.enableDevTools()));

if (!tracker) {
  if (season.open) void start();
  else removeLock = showLock(app, season.opensAt, () => void start());
}

// The season ends on Dec 28: visitors who still have the page open are sent back to the
// lock screen (now counting down to next year). Admins keep their session.
const closeTimer = window.setInterval(() => {
  if (Date.now() < season.closesAt || !tracker) return;
  window.clearInterval(closeTimer);
  if (!document.body.classList.contains('is-admin')) location.reload();
}, 10_000);
