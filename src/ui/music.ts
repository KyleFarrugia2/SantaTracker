import trackUrl from '../../music/Google Santa Tracker Main Village Theme 2018-2023.mp3?url';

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

/**
 * Looping background music with an on/off button. Browsers block audio until the
 * user interacts, so if autoplay is refused we start on the first click or key press.
 */
export function setupMusic(button: HTMLButtonElement): void {
  const audio = new Audio(trackUrl);
  audio.loop = true;
  audio.volume = 0.45;
  audio.preload = 'auto';
  let wanted = readPref();
  const label = button.querySelector('span')!;

  const render = () => {
    const playing = !audio.paused;
    button.setAttribute('aria-pressed', String(playing));
    button.classList.toggle('is-on', playing);
    label.textContent = playing ? 'Music on' : wanted ? 'Music (tap to start)' : 'Music off';
  };

  const tryPlay = () => audio.play().then(render, render);

  const onFirstGesture = (e: Event) => {
    if (button.contains(e.target as Node)) return; // the button handles its own click
    if (wanted && audio.paused) tryPlay();
  };
  window.addEventListener('pointerdown', onFirstGesture, { once: true, capture: true });
  window.addEventListener('keydown', onFirstGesture, { once: true, capture: true });

  button.addEventListener('click', () => {
    wanted = audio.paused;
    writePref(wanted);
    if (wanted) tryPlay();
    else {
      audio.pause();
      render();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) audio.pause();
    else if (wanted && audio.paused) tryPlay();
  });
  audio.addEventListener('play', render);
  audio.addEventListener('pause', render);

  render();
  if (wanted) tryPlay();
}
