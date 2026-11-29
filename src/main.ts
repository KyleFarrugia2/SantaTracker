import './styles.css';
import { SimClock } from './clock';
import { ADMIN_LOGIN, resolveTripYear } from './config';
import { MapView } from './map/mapView';
import { santaStateAt } from './route/position';
import { buildSchedule } from './route/schedule';
import { logoutAdmin, setupAdmin } from './ui/admin';
import { setupMusic } from './ui/music';
import { startSnow } from './ui/snow';
import { Overlay } from './ui/overlay';

const schedule = buildSchedule(resolveTripYear());
if (schedule.errors.length) console.error(`Route validation: ${schedule.errors.length} problem(s)\n` + schedule.errors.join('\n'));

const clock = new SimClock(schedule.start, schedule.end);
const app = document.getElementById('app')!;
const mapView = new MapView(document.getElementById('map')!, schedule);
const overlay = new Overlay(app, schedule, (on) => {
  mapView.setFollow(on);
  if (on) mapView.centerOnSanta(santaStateAt(schedule, clock.time()));
});
mapView.onFollow((on) => overlay.setFollow(on));
setupMusic(document.querySelector<HTMLButtonElement>('.music-btn')!);
startSnow(app);

let devPanel: { update(state: ReturnType<typeof santaStateAt>): void } | null = null;

/** Developer tools: only loaded after an admin logs in. */
async function enableDevTools(): Promise<void> {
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
  });
  document.body.classList.add('is-admin');
  // Handle for automated checks and console poking.
  Object.assign(window, { __santa: { schedule, clock, state: () => santaStateAt(schedule, clock.time()) } });
}

if (ADMIN_LOGIN) setupAdmin(app, () => void enableDevTools());

function frame(ts: number) {
  clock.tick(ts);
  const state = santaStateAt(schedule, clock.time());
  mapView.update(state);
  overlay.update(state, clock.mode);
  devPanel?.update(state);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
