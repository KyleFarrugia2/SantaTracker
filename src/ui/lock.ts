/**
 * Full-screen lock page shown to visitors outside the tracker season, over a
 * crossfading slideshow of Christmas pictures. Counts down to `unlockAt` and
 * calls `onUnlock` the moment it is reached.
 */
import { ICON_MUSIC, sleighSvg } from './icons';
import { setupMusic, TRACKS } from './music';
import { startSnow } from './snow';

const SLIDES = Object.values(
  import.meta.glob<string>('../assets/slides/*.jpg', { eager: true, query: '?url', import: 'default' }),
);
const SLIDE_MS = 7000;

export function showLock(parent: HTMLElement, unlockAt: number, onUnlock: () => void): () => void {
  const el = document.createElement('section');
  el.className = 'lock';
  el.setAttribute('aria-labelledby', 'lock-title');
  el.innerHTML = `
    <div class="lock-slides" aria-hidden="true"><div class="lock-slide"></div><div class="lock-slide"></div></div>
    <div class="lock-card">
      ${sleighSvg('lock-sleigh')}
      <h1 id="lock-title">Santa Tracker</h1>
      <p class="lock-label">Take-off Map will unlock in:</p>
      <div class="launch lock-count" role="timer" aria-live="off">
        <span class="launch-cell"><b data-u="d">0</b><small>days</small></span>
        <span class="launch-cell"><b data-u="h">00</b><small>hours</small></span>
        <span class="launch-cell"><b data-u="m">00</b><small>mins</small></span>
        <span class="launch-cell"><b data-u="s">00</b><small>secs</small></span>
      </div>
      <p class="lock-note">The elves are still loading the sleigh.</p>
      <button type="button" class="music-btn lock-music" aria-pressed="false" title="Music">${ICON_MUSIC}<span>Music on</span></button>
    </div>`;
  parent.appendChild(el);
  const stopSnow = startSnow(el);
  const stopSlides = startSlideshow(el.querySelectorAll<HTMLElement>('.lock-slide'));
  const stopMusic = setupMusic(el.querySelector<HTMLButtonElement>('.lock-music')!, TRACKS.waiting);

  const cell = (k: string) => el.querySelector<HTMLElement>(`[data-u="${k}"]`)!;
  const [d, h, m, s] = ['d', 'h', 'm', 's'].map(cell);
  const p = (n: number) => String(n).padStart(2, '0');
  let last = -1;
  let timer = 0;
  let removed = false;

  const remove = () => {
    if (removed) return;
    removed = true;
    window.clearInterval(timer);
    stopSlides();
    stopSnow();
    stopMusic(); // the tracker's button takes over the player and switches to the main theme
    el.classList.add('is-leaving');
    window.setTimeout(() => el.remove(), 600);
  };

  const tick = () => {
    const total = Math.max(0, Math.ceil((unlockAt - Date.now()) / 1000));
    if (total !== last) {
      last = total;
      d.textContent = String(Math.floor(total / 86400));
      h.textContent = p(Math.floor((total % 86400) / 3600));
      m.textContent = p(Math.floor((total % 3600) / 60));
      s.textContent = p(total % 60);
    }
    if (total === 0) {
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
      if (queue[0] === prev && queue.length > 1) queue.push(queue.shift()!); // no repeat across rounds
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
    await load(url); // never fade to a half-loaded picture
    if (stopped) return;
    const layer = layers[front];
    layer.style.backgroundImage = `url("${url}")`;
    layer.classList.remove('is-active');
    void layer.offsetWidth; // restart the slow zoom
    layer.classList.add('is-active');
    layers[1 - front].classList.remove('is-active');
    front = 1 - front;
    const upcoming = nextUrl();
    void load(upcoming); // warm the cache for the next one
    timer = window.setTimeout(() => void show(upcoming), SLIDE_MS);
  };
  void show(nextUrl());

  // Don't burn battery cycling pictures in a background tab.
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
