// Web copy of "Take Off Music.mp3" (1 hour, re-encoded at 96 kbps so phones can stream it).
import mainTheme from '../../music/Take Off Music (web).mp3?url';
import waitingTheme from '../../music/Waiting Music Countdown.mp3?url';

/** Tracker music once the site unlocks (loops), and the lock-screen countdown track. */
export const TRACKS = { main: mainTheme, waiting: waitingTheme };

const PREF_KEY = 'santa-tracker:music';

function readPref(): boolean {
  try {
    return localStorage.getItem(PREF_KEY) !== 'off'; // on by default
  } catch {
    return true;
  }
}

function writePref(on: boolean): void {
  try {
    localStorage.setItem(PREF_KEY, on ? 'on' : 'off');
  } catch {
    /* storage unavailable: preference just isn't remembered */
  }
}

/*
 * One audio element for the whole site. Browsers (iOS Safari especially) only let
 * an element play after a tap, so switching tracks on the same element keeps the
 * music going when the lock screen hands over to the tracker.
 */
let audio: HTMLAudioElement | null = null;
let wanted = readPref();
let track = '';
let render: () => void = () => {};

function player(): HTMLAudioElement {
  if (audio) return audio;
  const a = new Audio();
  a.loop = true;
  a.volume = 0.45;
  a.preload = 'metadata'; // stream as it plays; the take-off track is an hour long
  a.addEventListener('play', () => render());
  a.addEventListener('pause', () => render());

  // Browsers refuse sound until the visitor interacts, so music is "on" but starts on the
  // first tap / click / key press anywhere. Phones only grant this when the finger lifts
  // (touchend / pointerup), so listen to all of them and keep trying until it plays.
  const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;
  const onGesture = (e: Event) => {
    if ((e.target as Element | null)?.closest?.('.music-btn')) return; // the button handles its own click
    if (wanted && a.paused) tryPlay();
  };
  GESTURES.forEach((g) => window.addEventListener(g, onGesture, { capture: true, passive: true }));
  a.addEventListener('playing', () => GESTURES.forEach((g) => window.removeEventListener(g, onGesture, { capture: true })), { once: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) a.pause();
    else if (wanted && a.paused) tryPlay();
  });
  audio = a;
  return a;
}

function tryPlay(): void {
  audio?.play().then(
    () => render(),
    () => render(),
  );
}

/**
 * Looping background music with an on/off button that plays `trackUrl`. Calling it
 * again (with a new button and track) takes over the same player. The on/off choice
 * is remembered across visits. Returns a function that detaches the button.
 */
export function setupMusic(button: HTMLButtonElement, trackUrl: string = TRACKS.main): () => void {
  const a = player();
  const label = button.querySelector('span')!;

  // Shows the setting (on by default); playback follows on the first interaction.
  render = () => {
    button.setAttribute('aria-pressed', String(wanted));
    button.classList.toggle('is-on', wanted);
    label.textContent = wanted ? 'Music on' : 'Music off';
  };

  const onClick = () => {
    wanted = !wanted;
    writePref(wanted);
    if (wanted) tryPlay();
    else a.pause();
    render();
  };
  button.addEventListener('click', onClick);

  if (track !== trackUrl) {
    const wasPlaying = !a.paused;
    track = trackUrl;
    a.src = trackUrl;
    if (wasPlaying || wanted) tryPlay();
  }
  render();
  if (wanted && a.paused) tryPlay();

  return () => {
    button.removeEventListener('click', onClick);
  };
}
