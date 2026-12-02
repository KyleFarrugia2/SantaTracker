/**
 * Full-screen lock page shown outside open windows. Before Dec 20 it shows the
 * next practice lift-off (with where Santa is headed) plus the real Christmas
 * lift-off timer. From Dec 20 it shows a single countdown to map unlock.
 */
import type { LockPhase } from '../config';
import { sleighSvg } from './icons';
import { setupMusic, TRACKS } from './music';

const SLIDES = Object.values(
  import.meta.glob<string>('../assets/slides/*.jpg', { eager: true, query: '?url', import: 'default' }),
);
const SLIDE_MS = 7000;

export interface LockOptions {
  phase: LockPhase;
  /** Christmas Eve launch (always shown in dual phase). */
  takeoffAt: number | null;
  /** Next practice take-off (dual phase). */
  practiceAt: number | null;
  /** Practice circuit name, e.g. "North Pole loop". */
  practiceName?: string | null;
  /** Short “where he's going” line for the practice night. */
  practiceWhere?: string | null;
}

function timerHtml(prefix: string): string {
  return `
    <div class="launch lock-count" data-timer="${prefix}" role="timer" aria-live="off">
      <span class="launch-cell"><b data-${prefix}="d">0</b><small>days</small></span>
      <span class="launch-cell"><b data-${prefix}="h">00</b><small>hours</small></span>
      <span class="launch-cell"><b data-${prefix}="m">00</b><small>mins</small></span>
      <span class="launch-cell"><b data-${prefix}="s">00</b><small>secs</small></span>
    </div>`;
}

export function showLock(parent: HTMLElement, unlockAt: number, onUnlock: () => void, opts: LockOptions): () => void {
  const dual = opts.phase === 'dual';
  const practiceTitle = opts.practiceName
    ? `Practice lift-off · ${opts.practiceName}`
    : 'Practice lift-off in';
  const practiceWhere = opts.practiceWhere
    ? `<p class="lock-where">Heading to ${opts.practiceWhere}</p>`
    : '';
  const el = document.createElement('section');
  el.className = 'lock';
  el.setAttribute('aria-labelledby', 'lock-title');
  el.innerHTML = dual
    ? `
    <div class="lock-slides" aria-hidden="true"><div class="lock-slide"></div><div class="lock-slide"></div></div>
    <div class="lock-card">
      <div class="ribbon" aria-hidden="true"></div>
      ${sleighSvg('lock-sleigh')}
      <h1 id="lock-title">Santa Tracker</h1>
      <p class="lock-label">${practiceTitle}</p>
      ${practiceWhere}
      ${timerHtml('practice')}
      <p class="lock-label lock-label-second">Real lift-off in:</p>
      ${timerHtml('takeoff')}
      <p class="lock-note">Santa tests the sleigh on northern practice nights · map opens 5 hours before practice lift-off</p>
      <button type="button" class="music-btn lock-music" aria-pressed="false" title="Toggle music">♪ <span>Music off</span></button>
    </div>`
    : `
    <div class="lock-slides" aria-hidden="true"><div class="lock-slide"></div><div class="lock-slide"></div></div>
    <div class="lock-card">
      <div class="ribbon" aria-hidden="true"></div>
      ${sleighSvg('lock-sleigh')}
      <h1 id="lock-title">Santa Tracker</h1>
      <p class="lock-label">Map unlocks in:</p>
      ${timerHtml('unlock')}
      <p class="lock-note">The elves are finishing the load · map opens 23 Dec 23:59 CET</p>
      <button type="button" class="music-btn lock-music" aria-pressed="false" title="Toggle music">♪ <span>Music off</span></button>
    </div>`;
  parent.appendChild(el);
  const stopSlides = startSlideshow(el.querySelectorAll<HTMLElement>('.lock-slide'));
  const stopMusic = setupMusic(el.querySelector<HTMLButtonElement>('.lock-music')!, TRACKS.waiting);

  const p = (n: number) => String(n).padStart(2, '0');
  const fill = (prefix: string, target: number | null, last: { v: number }) => {
    if (target == null) return;
    const total = Math.max(0, Math.ceil((target - Date.now()) / 1000));
    if (total === last.v) return;
    last.v = total;
    const root = el.querySelector(`[data-timer="${prefix}"]`);
    if (!root) return;
    root.querySelector(`[data-${prefix}="d"]`)!.textContent = String(Math.floor(total / 86400));
    root.querySelector(`[data-${prefix}="h"]`)!.textContent = p(Math.floor((total % 86400) / 3600));
    root.querySelector(`[data-${prefix}="m"]`)!.textContent = p(Math.floor((total % 3600) / 60));
    root.querySelector(`[data-${prefix}="s"]`)!.textContent = p(total % 60);
  };

  const lastTakeoff = { v: -1 };
  const lastPractice = { v: -1 };
  const lastUnlock = { v: -1 };
  let timer = 0;
  let removed = false;

  const remove = () => {
    if (removed) return;
    removed = true;
    window.clearInterval(timer);
    stopSlides();
    stopMusic();
    el.classList.add('is-leaving');
    window.setTimeout(() => el.remove(), 600);
  };

  const tick = () => {
    if (dual) {
      fill('practice', opts.practiceAt, lastPractice);
      fill('takeoff', opts.takeoffAt, lastTakeoff);
    } else {
      fill('unlock', unlockAt, lastUnlock);
    }
    if (Date.now() >= unlockAt) {
      remove();
      onUnlock();
    }
  };
  tick();
  timer = window.setInterval(tick, 250);
  return remove;
}

/** Crossfade between two layers, visiting the pictures in a fresh random order each round. */
function startSlideshow(layers: NodeListOf<HTMLElement>): () => void {
  if (!SLIDES.length) return () => {};
  let queue: string[] = [];
  let prev = '';
  const nextUrl = () => {
    if (!queue.length) {
      queue = [...SLIDES].sort(() => Math.random() - 0.5);
      if (queue[0] === prev && queue.length > 1) queue.push(queue.shift()!);
    }
    prev = queue.shift()!;
    return prev;
  };
  const load = (url: string) =>
    new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = img.onerror = () => resolve();
      img.src = url;
    });

  let front = 0;
  let stopped = false;
  let timer = 0;
  const show = async (url: string) => {
    await load(url);
    if (stopped) return;
    const layer = layers[front];
    layer.style.backgroundImage = `url("${url}")`;
    layer.classList.remove('is-active');
    void layer.offsetWidth;
    layer.classList.add('is-active');
    layers[1 - front].classList.remove('is-active');
    front = 1 - front;
    const upcoming = nextUrl();
    void load(upcoming);
    timer = window.setTimeout(() => void show(upcoming), SLIDE_MS);
  };
  void show(nextUrl());

  const onVisibility = () => {
    if (document.hidden) window.clearTimeout(timer);
    else if (!stopped) {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void show(nextUrl()), SLIDE_MS);
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
