import './styles.css';
import { SimClock } from './clock';
import { ADMIN_LOGIN, resolveTripYear, seasonFor, type Season } from './config';
import { MapView } from './map/mapView';
import { deliveryEndOf, GOODBYE, withGoodbyeRun } from './route/goodbye';
import { santaStateAt, type SantaState } from './route/position';
import {
  buildPracticeSchedule,
  nextPracticeWindow,
  practiceSeasonRuns,
  practiceWindowAt,
  practiceWindows,
  previewPracticeWindow,
  type SeasonRun,
} from './route/practice';
import { buildSchedule, loadRoute, type Schedule } from './route/schedule';
import { formatUtc, zonedToUtc } from './route/time';
import { logoutAdmin, setupAdmin } from './ui/admin';
import { showLock } from './ui/lock';
import { showThanks } from './ui/thanks';
import { startSnow } from './ui/snow';
import { setupMusic } from './ui/music';
import { Overlay, type ViewKind } from './ui/overlay';
import type { Insets, TrackerView } from './views/types';

const app = document.getElementById('app')!;
startSnow(app);
const VIEW_PREF = 'santa-tracker:view';
/** Admin visitor preview: map unlocked as a normal visitor would see it. */
const VISITOR_VIEW_KEY = 'santa-tracker:visitor-view';

interface Tracker {
  enableDevTools(): Promise<void>;
  enableVisitorChrome(): void;
  /** Jump preview to the Dec 26 goodbye lap (no page reload). */
  seekGoodbye(play?: boolean): void;
}
let tracker: Promise<Tracker> | null = null;
let removeLock: (() => void) | null = null;
let season: Season = seasonFor();

function readVisitorView(): boolean {
  try {
    return sessionStorage.getItem(VISITOR_VIEW_KEY) === '1';
  } catch {
    return false;
  }
}

function writeVisitorView(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(VISITOR_VIEW_KEY, '1');
    else sessionStorage.removeItem(VISITOR_VIEW_KEY);
  } catch {
    /* private mode */
  }
}

/** Advancing clock that starts at `origin` instead of wall time (unlock simulation). */
function advancingFrom(origin: number): () => number {
  const wall0 = Date.now();
  return () => origin + (Date.now() - wall0);
}

/**
 * What a non-admin visitor gets when the map unlocks “right now”:
 * the live open window, or the next unlock treated as having just fired.
 */
async function loadVisitorUnlock(now = Date.now()): Promise<{ schedule: Schedule; clockNow: () => number }> {
  const year = resolveTripYear(now);
  const livePractice = practiceWindowAt(now, year);
  if (livePractice) return { schedule: buildPracticeSchedule(livePractice), clockNow: Date.now };

  const christmas = withGoodbyeRun(buildSchedule(await loadRoute(year)));
  if (christmas.errors.length) console.error(`Route validation: ${christmas.errors.length} problem(s)\n` + christmas.errors.join('\n'));
  const s = seasonFor(now, christmas.start);
  if (s.open && s.mode === 'christmas') return { schedule: christmas, clockNow: Date.now };

  if (s.mode === 'practice') {
    const night = nextPracticeWindow(now, year);
    if (night) return { schedule: buildPracticeSchedule(night), clockNow: advancingFrom(night.unlockAt) };
  }
  return { schedule: christmas, clockNow: advancingFrom(s.opensAt) };
}

function enterVisitorView(): void {
  writeVisitorView(true);
  const url = new URL(location.href);
  url.searchParams.delete('practiceRoute');
  url.searchParams.delete('practiceDay');
  url.searchParams.delete('seek');
  url.searchParams.delete('run');
  location.href = url.pathname + url.search + url.hash;
}

function leaveVisitorView(): void {
  writeVisitorView(false);
  location.reload();
}

function buildSeasonRuns(year: number, christmas: Schedule): SeasonRun[] {
  const runs = practiceSeasonRuns(year);
  const unlockAt = zonedToUtc(year, 12, 23, 23, 59, 'Europe/Paris');
  const deliveryEnd = deliveryEndOf(christmas);
  runs.push({
    id: 'christmas',
    kind: 'christmas',
    label: 'Christmas Eve · full delivery run',
    detail: `Lift-off ${formatUtc(christmas.start)} UTC · home ${formatUtc(deliveryEnd)} UTC (by Dec 25 noon CET)`,
    unlockAt,
    launchAt: christmas.start,
    endAt: deliveryEnd,
  });
  if (christmas.goodbyeFromIndex != null) {
    const launchAt = zonedToUtc(year, 12, GOODBYE.day, GOODBYE.hour, GOODBYE.minute, GOODBYE.timeZone);
    runs.push({
      id: 'goodbye',
      kind: 'goodbye',
      label: 'Dec 26 · goodbye world run',
      detail: `All day Dec 26 · lift-off ${formatUtc(launchAt)} UTC · home ${formatUtc(christmas.end)} UTC`,
      unlockAt: launchAt,
      launchAt,
      endAt: christmas.end,
    });
  }
  return runs;
}

/** Full Christmas Eve schedule (deliveries + Dec 26 goodbye), for admin season runs. */
async function loadChristmasSchedule(year = resolveTripYear()): Promise<Schedule> {
  const schedule = withGoodbyeRun(buildSchedule(await loadRoute(year)));
  if (schedule.errors.length) console.error(`Route validation: ${schedule.errors.length} problem(s)\n` + schedule.errors.join('\n'));
  return schedule;
}

/**
 * Christmas Eve route (with Dec 26 goodbye), a live practice night, or an admin preview.
 * Explicit season-run URLs (`run=christmas|goodbye`, `seek=lift|goodbye`) always load the
 * full Christmas schedule — never the short practice loop, even during a practice window.
 */
async function loadLiveSchedule(): Promise<Schedule> {
  const year = resolveTripYear();
  const params = new URLSearchParams(location.search);
  const run = params.get('run');
  const seek = params.get('seek');
  if (run === 'christmas' || run === 'goodbye' || seek === 'lift' || seek === 'goodbye') {
    return loadChristmasSchedule(year);
  }
  const practiceDay = Number(params.get('practiceDay'));
  if (Number.isInteger(practiceDay) && practiceDay > 0) {
    const night = practiceWindows(year).find((w) => w.day === practiceDay);
    if (night) return buildPracticeSchedule(night);
  }
  // Only when the URL asks for it: Number(null) is 0, which would turn every visit into a practice preview.
  const preview = params.has('practiceRoute') ? Number(params.get('practiceRoute')) : NaN;
  if (Number.isInteger(preview) && preview >= 0 && preview <= 4) {
    return buildPracticeSchedule(previewPracticeWindow(year, preview), preview);
  }
  const practice = practiceWindowAt(Date.now(), year);
  if (practice) return buildPracticeSchedule(practice);
  return loadChristmasSchedule(year);
}

/** Load this year's route, then build the views, the flight board and the frame loop. Runs once. */
async function startTracker(opts: { visitor?: boolean } = {}): Promise<Tracker> {
  const visitor = opts.visitor === true;
  const loaded = visitor ? await loadVisitorUnlock() : { schedule: await loadLiveSchedule(), clockNow: Date.now };
  const schedule = loaded.schedule;
  removeLock?.();
  removeLock = null;
  document.body.classList.add('is-unlocked');
  document.body.dataset.schedule = schedule.mode;

  // One clock and one schedule drive everything: both views, the board and the dev slider.
  // Visitor unlock preview may run a synthetic “now” from the unlock instant.
  const clock = new SimClock(schedule.start, schedule.end, loaded.clockNow);
  const stateNow = (): SantaState => santaStateAt(schedule, clock.time());

  const deliveryEnd = deliveryEndOf(schedule);

  /** Christmas Eve deliveries only — timeline stops when he's home (Dec 25), not Dec 26. */
  const seekChristmas = (play = false): void => {
    clock.setRange(schedule.start, deliveryEnd);
    clock.replayFrom = schedule.start;
    clock.seek(schedule.start);
    clock.setPlaying(play);
  };

  /** Jump to Dec 26 pole lift-off for the world lap (never the Christmas delivery segment). */
  const seekGoodbye = (play = true): void => {
    if (schedule.goodbyeFromIndex == null) return;
    const leavePole = schedule.stops[schedule.goodbyeFromIndex]!;
    clock.setRange(leavePole.takeoff, schedule.end);
    clock.replayFrom = leavePole.takeoff;
    clock.seek(leavePole.takeoff + 1_500);
    // Real-time by default — the lap fills all of Dec 26; use the speed buttons to scrub.
    clock.setSpeed(1);
    clock.setPlaying(play);
  };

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

  const overlay = new Overlay(
    app,
    schedule,
    {
      onFollow: (on) => {
        following = on;
        view.setFollow(on);
        if (on) view.recenter(stateNow());
      },
      onView: (kind) => void setView(kind),
    },
    { realLiftOffAt: schedule.mode === 'practice' ? season.takeoffAt : null },
  );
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
    const stacked = card.width > w * 0.6;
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
      if (dev.top > h * 0.3) next.bottom = h - dev.top;
      else next.right = w - dev.left;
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
    const urlSeek = new URLSearchParams(location.search).get('seek');
    const urlRun = new URLSearchParams(location.search).get('run');
    // Don't clobber an explicit season-run seek (lift / goodbye) by jumping to schedule.start.
    if (urlSeek !== 'lift' && urlSeek !== 'goodbye' && urlRun !== 'goodbye' && !clock.isWithinLiveWindow()) {
      clock.seek(schedule.start);
    }
    const year = resolveTripYear();
    const christmas = schedule.mode === 'christmas' ? schedule : await loadChristmasSchedule(year);
    const seasonRuns = buildSeasonRuns(year, christmas);
    const { DevPanel } = await import('./dev/devPanel');
    devPanel = new DevPanel(app, schedule, clock, {
      seasonRuns,
      onJump: () => {
        const s = stateNow();
        if (!view.isFollowing() || view.kind === '3d') view.recenter(s);
      },
      onLogout: logoutAdmin,
      onVisitorView: enterVisitorView,
      onThanks: () => showThanks(app, { preview: true }),
      onPreviewPractice: (routeIndex) => {
        const url = new URL(location.href);
        url.searchParams.delete('practiceDay');
        url.searchParams.delete('seek');
        url.searchParams.delete('run');
        url.searchParams.set('run', 'practice');
        url.searchParams.set('practiceRoute', String(routeIndex));
        location.href = url.toString();
      },
      onOpenSeasonRun: (run) => {
        // Already on the Christmas+goodbye schedule: jump in place (no reload → no delivery flash).
        if (run.kind === 'goodbye' && schedule.mode === 'christmas' && schedule.goodbyeFromIndex != null) {
          const url = new URL(location.href);
          url.searchParams.delete('practiceRoute');
          url.searchParams.delete('practiceDay');
          url.searchParams.set('run', 'goodbye');
          url.searchParams.set('seek', 'goodbye');
          history.replaceState(null, '', url.toString());
          seekGoodbye(true);
          view.recenter(stateNow());
          return;
        }
        if (run.kind === 'christmas' && schedule.mode === 'christmas') {
          const url = new URL(location.href);
          url.searchParams.delete('practiceRoute');
          url.searchParams.delete('practiceDay');
          url.searchParams.set('run', 'christmas');
          url.searchParams.set('seek', 'lift');
          history.replaceState(null, '', url.toString());
          seekChristmas(false);
          view.recenter(stateNow());
          return;
        }
        const url = new URL(location.href);
        url.searchParams.delete('practiceRoute');
        url.searchParams.delete('practiceDay');
        url.searchParams.delete('seek');
        url.searchParams.delete('run');
        if (run.kind === 'practice' && run.day != null) {
          url.searchParams.set('run', 'practice');
          url.searchParams.set('practiceDay', String(run.day));
        } else if (run.kind === 'christmas') {
          url.searchParams.set('run', 'christmas');
          url.searchParams.set('seek', 'lift');
        } else if (run.kind === 'goodbye') {
          url.searchParams.set('run', 'goodbye');
          url.searchParams.set('seek', 'goodbye');
        }
        location.href = url.toString();
      },
    });
    document.body.classList.add('is-admin');
    document.body.classList.remove('is-visitor-view');
    panelObserver.observe(document.querySelector('.dev-panel')!);
    updateInsets();
    Object.assign(window, {
      __santa: { schedule, clock, state: stateNow, setView, view: () => view.kind, following: () => view.isFollowing(), debug: () => view.debug(), insets: () => insets },
    });
    // Re-assert after async panel mount (frames may have run; play must not restart at Dec 24 lift-off).
    if (urlSeek === 'goodbye' || urlRun === 'goodbye') seekGoodbye(true);
    else if (urlSeek === 'lift' || urlRun === 'christmas') seekChristmas(false);
  };

  /** Map unlocked as a normal visitor sees it (no admin UI). Exit returns to Elf HQ tools. */
  let backBtn: HTMLButtonElement | null = null;
  const enableVisitorChrome = (): void => {
    document.body.classList.add('is-admin', 'is-visitor-view');
    clock.goLive();
    view.recenter(stateNow());
    if (!backBtn) {
      backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'admin-btn visitor-exit';
      backBtn.textContent = '🛠 Dev tools';
      backBtn.title = 'Leave visitor view';
      backBtn.addEventListener('click', leaveVisitorView);
      app.appendChild(backBtn);
    }
    updateInsets();
  };

  const params = new URLSearchParams(location.search);
  const bootSeek = params.get('seek');
  const bootRun = params.get('run');

  // Apply season-run seeks BEFORE the frame loop so the first paint isn't Christmas lift-off.
  if (!visitor) {
    if (bootSeek === 'lift' || bootRun === 'christmas') {
      seekChristmas(false);
    } else if (bootSeek === 'goodbye' || bootRun === 'goodbye') {
      seekGoodbye(true);
    } else if (bootRun === 'practice' || params.get('practiceDay') || params.get('practiceRoute')) {
      if (!clock.isWithinLiveWindow()) clock.seek(schedule.start);
    } else if (schedule.mode === 'christmas' && schedule.goodbyeFromIndex != null) {
      // Default Christmas schedule: preview window is deliveries only (through Dec 25 home).
      clock.setRange(schedule.start, deliveryEnd);
      clock.replayFrom = schedule.start;
    }
  }

  // Season over: the moment Santa lands back at the North Pole after the goodbye lap, the
  // site fades to black and thanks everyone. Fires on the exact frame the clock passes the
  // landing time — live (real time), or while an admin plays the goodbye run in preview.
  // Visitors who open the site after he has landed get it straight away.
  let thanksShown = false;
  let lastT = clock.time();
  let wasPlaying = clock.playing;
  const maybeThanks = (): void => {
    const t = clock.time();
    const prev = lastT;
    // Preview playback stops on the very tick it reaches the landing, so count last frame's play state.
    const playing = clock.playing || wasPlaying;
    lastT = t;
    wasPlaying = clock.playing;
    if (schedule.mode !== 'christmas' || schedule.goodbyeFromIndex == null) return;
    const landed = schedule.end;
    if (t < landed) {
      thanksShown = false; // scrubbed back before the landing: ready to show again
      return;
    }
    if (thanksShown) return;
    const body = document.body.classList;
    const devTools = body.contains('is-admin') && !body.contains('is-visitor-view');
    const justLanded = prev < landed && (clock.mode === 'live' || playing);
    const arrivedAfter = clock.mode === 'live' && !devTools;
    if (!justLanded && !arrivedAfter) return;
    thanksShown = true;
    // Admins can close it (Esc / click) to get back to their tools; visitors keep it until the
    // season closes. Nobody sees a close button.
    showThanks(app, devTools ? { preview: true } : {});
  };

  const paint = (): void => {
    try {
      clock.tick();
      maybeThanks();
      const state = stateNow();
      view.update(state);
      overlay.update(state, clock.mode);
      devPanel?.update(state);
    } catch (err) {
      console.error('Santa Tracker frame error', err);
    }
  };
  const frame = () => {
    paint();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  // Backup: keep preview playback + paints moving if rAF is throttled/stalled.
  window.setInterval(() => {
    if (clock.mode === 'preview' && clock.playing) paint();
  }, 100);

  const wanted = params.get('view') ?? localStorage.getItem(VIEW_PREF);
  if (wanted === '3d') void setView('3d');

  return { enableDevTools, enableVisitorChrome, seekGoodbye };
}

function start(opts: { visitor?: boolean } = {}): Promise<Tracker> {
  tracker ??= startTracker(opts);
  return tracker;
}

async function boot(): Promise<void> {
  const year = resolveTripYear();
  const christmas = withGoodbyeRun(buildSchedule(await loadRoute(year)));
  season = seasonFor(Date.now(), christmas.start);

  const visitor = readVisitorView();
  // Visitor preview only makes sense while signed in as admin.
  if (visitor) {
    try {
      if (sessionStorage.getItem('santa-tracker:admin') !== '1') writeVisitorView(false);
    } catch {
      writeVisitorView(false);
    }
  }
  const asVisitor = readVisitorView();

  if (ADMIN_LOGIN) {
    setupAdmin(app, () =>
      void start({ visitor: asVisitor }).then((t) => (asVisitor ? t.enableVisitorChrome() : t.enableDevTools())),
    );
  }

  if (!tracker) {
    if (asVisitor || season.open) {
      void start({ visitor: asVisitor }).then((t) => {
        if (asVisitor) t.enableVisitorChrome();
      });
    } else {
      removeLock = showLock(app, season.opensAt, () => void start(), {
        phase: season.lockPhase,
        takeoffAt: season.takeoffAt,
        practiceAt: season.nextPracticeAt,
        practiceName: season.practiceName,
        practiceWhere: season.practiceWhere,
      });
    }
  }

  const closeTimer = window.setInterval(() => {
    const now = Date.now();
    if (now < season.closesAt) return;
    season = seasonFor(now, christmas.start);
    if (!document.body.classList.contains('is-admin')) {
      window.clearInterval(closeTimer);
      location.reload();
    }
  }, 10_000);
}

void boot();
