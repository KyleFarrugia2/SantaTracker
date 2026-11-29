import './styles.css';
import { SimClock } from './clock';
import { ADMIN_LOGIN, resolveTripYear, seasonFor } from './config';
import { MapView } from './map/mapView';
import { santaStateAt } from './route/position';
import { buildSchedule } from './route/schedule';
import { logoutAdmin, setupAdmin } from './ui/admin';
import { showLock } from './ui/lock';
import { setupMusic } from './ui/music';
import { startSnow } from './ui/snow';
import { Overlay } from './ui/overlay';

const season = seasonFor();
const schedule = buildSchedule(resolveTripYear());
if (schedule.errors.length) console.error(`Route validation: ${schedule.errors.length} problem(s)\n` + schedule.errors.join('\n'));

const app = document.getElementById('app')!;
startSnow(app);

interface Tracker {
  enableDevTools(): Promise<void>;
}
let tracker: Tracker | null = null;
let removeLock: (() => void) | null = null;

/** Build the map, dashboard and animation loop. Runs once, after unlock or admin login. */
function startTracker(): Tracker {
  removeLock?.();
  removeLock = null;
  document.body.classList.add('is-unlocked');

  const clock = new SimClock(schedule.start, schedule.end);
  const mapView = new MapView(document.getElementById('map')!, schedule);
  const overlay = new Overlay(app, schedule, (on) => {
    mapView.setFollow(on);
    if (on) mapView.centerOnSanta(santaStateAt(schedule, clock.time()));
  });
  mapView.onFollow((on) => overlay.setFollow(on));
  setupMusic(document.querySelector<HTMLButtonElement>('.music-btn')!);

  /**
   * Lay the map out around the floating panels so Follow keeps Santa in the middle
   * of the visible map. Phones in portrait: the map starts below the card (Santa can
   * never hide under it, even at the North Pole). Elsewhere: the card and dev panel
   * float over the map and we offset the centre away from them.
   */
  let mapTop = -1;
  const updateInsets = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const card = document.querySelector('.overlay')?.getBoundingClientRect();
    const stacked = !!card && card.width > w * 0.6; // phone portrait: card spans the width
    const top = stacked ? Math.round(card!.bottom + 6) : 0;
    if (top !== mapTop) {
      mapTop = top;
      document.documentElement.style.setProperty('--map-top', `${top}px`);
      mapView.map.invalidateSize({ pan: false });
    }
    const insets = { top: 0, right: 0, bottom: 0, left: 0 };
    if (card && card.width && !stacked) insets.left = card.right;
    const dev = document.querySelector('.dev-panel')?.getBoundingClientRect();
    if (dev && dev.height > 80) {
      if (dev.top > h * 0.3) insets.bottom = h - dev.top; // docked along the bottom
      else insets.right = w - dev.left; // docked down the right side
    }
    mapView.setInsets(insets);
  };
  const panelObserver = new ResizeObserver(updateInsets);
  panelObserver.observe(document.querySelector('.overlay')!);
  window.addEventListener('resize', updateInsets);
  updateInsets();

  let devPanel: { update(state: ReturnType<typeof santaStateAt>): void } | null = null;

  /** Developer tools: only loaded after an admin logs in. */
  const enableDevTools = async (): Promise<void> => {
    if (devPanel) return;
    if (schedule.warnings.length) console.warn('Route order:\n' + schedule.warnings.join('\n'));
    // Outside the live window there is nothing to watch in real time, so open in
    // Preview at the first stop for immediate testing.
    if (!clock.isWithinLiveWindow()) clock.seek(schedule.start);
    const { DevPanel } = await import('./dev/devPanel');
    devPanel = new DevPanel(app, schedule, clock, {
      onJump: () => {
        if (!mapView.isFollowing()) mapView.centerOnSanta(santaStateAt(schedule, clock.time()));
      },
      onLogout: logoutAdmin,
      onVisitorView: () => setVisitorView(true),
    });
    document.body.classList.add('is-admin');
    panelObserver.observe(document.querySelector('.dev-panel')!);
    // Handle for automated checks and console poking.
    Object.assign(window, { __santa: { schedule, clock, state: () => santaStateAt(schedule, clock.time()) } });
  };

  /**
   * Admin "Visitor view": hide the dev panel and follow the real clock, so the page is
   * exactly what visitors get. A small floating button brings the dev tools back.
   */
  let backBtn: HTMLButtonElement | null = null;
  const setVisitorView = (on: boolean): void => {
    document.body.classList.toggle('is-visitor-view', on);
    if (on) {
      clock.goLive();
      if (!mapView.isFollowing()) mapView.centerOnSanta(santaStateAt(schedule, clock.time()));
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
    const state = santaStateAt(schedule, clock.time());
    mapView.update(state);
    overlay.update(state, clock.mode);
    devPanel?.update(state);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  return { enableDevTools };
}

function start(): Tracker {
  tracker ??= startTracker();
  return tracker;
}

// Admins skip the lock (a saved session logs in straight away, before the lock check).
if (ADMIN_LOGIN) setupAdmin(app, () => void start().enableDevTools());

if (!tracker) {
  if (season.open) start();
  else removeLock = showLock(app, season.opensAt, () => start());
}

// The season ends on Dec 28: visitors who still have the page open are sent back to
// the lock screen (now counting down to next year). Admins keep their session.
const closeTimer = window.setInterval(() => {
  if (Date.now() < season.closesAt || !tracker) return;
  window.clearInterval(closeTimer);
  if (!document.body.classList.contains('is-admin')) location.reload();
}, 10_000);
