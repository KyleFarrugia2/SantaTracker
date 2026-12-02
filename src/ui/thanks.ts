import { sleighSvg } from './icons';

export interface ThanksOptions {
  /** Admin preview from the dev tools: adds a close button (and Esc) to get back. */
  preview?: boolean;
  onClose?: () => void;
}

const LIGHT_COLOURS = ['#e2384f', '#f2c14e', '#3fa66b', '#6fb8ff', '#f7d98b'];

/**
 * End-of-season screen: once the goodbye lap is over the site fades to black and
 * thanks everyone, with a moonlit sky, Santa's sleigh flying off, a string of
 * twinkling lights and falling snow. Shown as a modal dialog (focus moves to it,
 * screen readers announce the message). Motion is held still for reduced-motion users.
 */
export function showThanks(parent: HTMLElement, opts: ThanksOptions = {}): () => void {
  document.querySelector('.thanks')?.remove();
  const el = document.createElement('div');
  el.className = 'thanks';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', 'thanks-title');
  el.setAttribute('aria-describedby', 'thanks-msg');
  el.tabIndex = -1;

  const lights = Array.from({ length: 24 }, (_, i) => {
    const c = LIGHT_COLOURS[i % LIGHT_COLOURS.length];
    return `<span class="thanks-bulb" style="--c:${c};--d:${(i % 5) * 0.37}s"></span>`;
  }).join('');
  const stars = Array.from({ length: 70 }, (_, i) => {
    // Deterministic scatter so the sky looks the same every time.
    const x = (i * 37.7) % 100;
    const y = (i * 23.3) % 62;
    const s = 1 + ((i * 7) % 3);
    return `<span class="thanks-star" style="left:${x}%;top:${y}%;--s:${s}px;--d:${(i % 9) * 0.41}s"></span>`;
  }).join('');
  const flakes = Array.from({ length: 40 }, (_, i) => {
    const x = (i * 53.1) % 100;
    return `<span class="thanks-flake" style="left:${x}%;--d:${(i % 10) * 0.9}s;--t:${8 + (i % 6)}s;--s:${4 + (i % 4) * 2}px"></span>`;
  }).join('');

  el.innerHTML = `
    <div class="thanks-sky" aria-hidden="true">
      ${stars}
      <div class="thanks-moon"></div>
      <div class="thanks-sleigh">${sleighSvg('thanks-sleigh-svg')}</div>
      ${flakes}
    </div>
    <div class="thanks-lights" aria-hidden="true">${lights}</div>
    <div class="thanks-card">
      <div class="thanks-tree" aria-hidden="true">🎄</div>
      <h1 id="thanks-title" class="thanks-title">Thank you for tracking Santa!</h1>
      <p id="thanks-msg" class="thanks-msg">
        Come back next year to track him again!
        <span class="thanks-wish">Happy Holidays and Happy New Year!</span>
      </p>
      <div class="thanks-deco" aria-hidden="true">🎁 ⭐ 🦌 ⭐ 🎁</div>
      ${opts.preview ? '<button type="button" class="thanks-close">Back to dev tools</button>' : ''}
    </div>
    <div class="thanks-hills" aria-hidden="true"></div>`;

  parent.appendChild(el);
  document.body.classList.add('is-thanks');
  const previouslyFocused = document.activeElement as HTMLElement | null;
  // Start the fade to black on the next frame, then move focus to the message.
  requestAnimationFrame(() => el.classList.add('is-on'));
  window.setTimeout(() => el.focus({ preventScroll: true }), 50);

  const close = (): void => {
    document.removeEventListener('keydown', onKey);
    el.remove();
    document.body.classList.remove('is-thanks');
    previouslyFocused?.focus?.();
    opts.onClose?.();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (opts.preview && e.key === 'Escape') close();
    // Keep keyboard focus inside the dialog.
    if (e.key === 'Tab') {
      const btn = el.querySelector<HTMLButtonElement>('.thanks-close');
      e.preventDefault();
      (btn ?? el).focus();
    }
  };
  document.addEventListener('keydown', onKey);
  el.querySelector('.thanks-close')?.addEventListener('click', close);
  return close;
}
