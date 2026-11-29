/**
 * Full-screen lock page shown to visitors until the take-off map unlocks.
 * Counts down to `unlockAt` and calls `onUnlock` the moment it is reached.
 */
export function showLock(parent: HTMLElement, unlockAt: number, cetLabel: string, onUnlock: () => void): () => void {
  const el = document.createElement('section');
  el.className = 'lock';
  el.setAttribute('aria-labelledby', 'lock-title');
  const local = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(unlockAt);
  const date = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' }).format(unlockAt);
  el.innerHTML = `
    <div class="lock-card">
      <div class="ribbon" aria-hidden="true"></div>
      <div class="lock-sleigh" aria-hidden="true">🎅🦌</div>
      <h1 id="lock-title">Santa Tracker</h1>
      <p class="lock-label">Take-off Map will unlock in:</p>
      <div class="launch lock-count" role="timer" aria-live="off">
        <span class="launch-cell"><b data-u="d">0</b><small>days</small></span>
        <span class="launch-cell"><b data-u="h">00</b><small>hours</small></span>
        <span class="launch-cell"><b data-u="m">00</b><small>mins</small></span>
        <span class="launch-cell"><b data-u="s">00</b><small>secs</small></span>
      </div>
      <p class="lock-when">${date} · ${cetLabel}</p>
      <p class="lock-local">Your time: ${local}</p>
      <p class="lock-note">The elves are still loading the sleigh 🎁</p>
    </div>`;
  parent.appendChild(el);

  const cell = (k: string) => el.querySelector<HTMLElement>(`[data-u="${k}"]`)!;
  const [d, h, m, s] = ['d', 'h', 'm', 's'].map(cell);
  const p = (n: number) => String(n).padStart(2, '0');
  let last = -1;
  let timer = 0;

  const remove = () => {
    window.clearInterval(timer);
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
