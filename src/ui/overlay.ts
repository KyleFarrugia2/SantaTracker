import type { ClockMode } from '../clock';
import type { SantaState } from '../route/position';
import { DELIVERY_MS, type Schedule, type Stop } from '../route/schedule';
import { formatLocal, formatUtc } from '../route/time';

const NUM = new Intl.NumberFormat('en-US');

/**
 * Santa's dashboard: Estimated Time of Arrival board (next stop, in that stop's
 * local time), presents counter, where Santa is now, and the Follow / Music toggles.
 */
export class Overlay {
  private readonly el: HTMLElement;
  private readonly $: Record<string, HTMLElement>;
  private readonly follow: HTMLInputElement;
  private legKey = '';
  private tickKey = '';
  private lastPresents = -1;

  constructor(parent: HTMLElement, private readonly schedule: Schedule, onFollow: (on: boolean) => void) {
    this.el = document.createElement('section');
    this.el.className = 'overlay';
    this.el.innerHTML = `
      <div class="ribbon" aria-hidden="true"></div>
      <header class="overlay-head">
        <h1>Santa Tracker</h1>
        <span class="mode-badge" data-mode="live">Live</span>
      </header>
      <p class="overlay-status" data-el="status"></p>

      <div class="eta" data-el="eta" data-phase="prelaunch">
        <span class="eta-label" data-el="etaLabel">Estimated time of arrival</span>
        <span class="eta-place"><span class="eta-city" data-el="etaCity"></span><span class="eta-country" data-el="etaCountry"></span></span>
        <span class="eta-time"><span data-el="etaTime"></span><small data-el="etaZone">local time</small></span>
        <span class="launch" aria-live="off">
          <span class="launch-cell"><b data-el="launchD">0</b><small>days</small></span>
          <span class="launch-cell"><b data-el="launchH">00</b><small>hours</small></span>
          <span class="launch-cell"><b data-el="launchM">00</b><small>mins</small></span>
          <span class="launch-cell"><b data-el="launchS">00</b><small>secs</small></span>
        </span>
        <span class="eta-sub" data-el="etaSub"></span>
        <span class="eta-bar" aria-hidden="true"><span data-el="etaBar"></span></span>
      </div>

      <div class="presents">
        <span class="presents-label">Presents delivered</span>
        <span class="presents-value" data-el="presents">0</span>
        <span class="presents-here" data-el="presentsHere"></span>
      </div>

      <div class="now" data-el="now" data-active="false">
        <span class="now-label" data-el="nowLabel"></span>
        <span class="now-city" data-el="nowCity"></span>
        <span class="now-detail" data-el="nowDetail"></span>
      </div>

      <div class="overlay-toggles">
        <label class="toggle">
          <input type="checkbox" checked />
          <span class="toggle-track" aria-hidden="true"><span class="toggle-thumb"></span></span>
          <span>Follow Santa</span>
        </label>
        <button type="button" class="music-btn" aria-pressed="false" title="Toggle music">♪ <span>Music off</span></button>
      </div>`;
    parent.appendChild(this.el);
    this.$ = {};
    this.el.querySelectorAll<HTMLElement>('[data-el]').forEach((n) => (this.$[n.dataset.el!] = n));
    this.$.mode = this.el.querySelector('.mode-badge')!;
    this.follow = this.el.querySelector('input')!;
    this.follow.addEventListener('change', () => onFollow(this.follow.checked));
  }

  setFollow(on: boolean): void {
    this.follow.checked = on;
  }

  update(state: SantaState, mode: ClockMode): void {
    const stops = this.schedule.stops;
    const $ = this.$;

    if (state.presentsDelivered !== this.lastPresents) {
      this.lastPresents = state.presentsDelivered;
      $.presents.textContent = NUM.format(state.presentsDelivered);
    }

    // Per-second parts: countdowns and progress bars.
    const cur = state.lastIndex === null ? null : stops[state.lastIndex];
    const next = state.nextIndex === null ? null : stops[state.nextIndex];
    const untilNext = state.nextArrival === null ? '' : countdown(state.nextArrival - state.time);
    const deliveryLeft = state.phase === 'delivering' ? countdown(state.departsAt! - state.time) : '';
    const barFrac =
      state.phase === 'flying' ? state.legProgress : state.phase === 'delivering' ? 1 - (state.departsAt! - state.time) / DELIVERY_MS : state.phase === 'complete' ? 1 : 0;
    const tick = `${untilNext}|${deliveryLeft}|${Math.round(barFrac * 300)}`;
    if (tick !== this.tickKey) {
      this.tickKey = tick;
      if (state.phase === 'prelaunch') {
        const total = Math.max(0, Math.ceil((state.nextArrival! - state.time) / 1000));
        const p = (n: number) => String(n).padStart(2, '0');
        $.launchD.textContent = String(Math.floor(total / 86400));
        $.launchH.textContent = p(Math.floor((total % 86400) / 3600));
        $.launchM.textContent = p(Math.floor((total % 3600) / 60));
        $.launchS.textContent = p(total % 60);
      } else if (next?.home) $.etaSub.textContent = `Landing in ${untilNext}`;
      else if (next) $.etaSub.textContent = `${formatUtc(next.utc)} UTC · in ${untilNext}`;
      if (state.phase === 'delivering') $.nowDetail.textContent = `Leaves in ${deliveryLeft}`;
      $.etaBar.style.transform = `scaleX(${Math.min(1, Math.max(0, barFrac))})`;
      $.eta.dataset.bar = state.phase;
    }

    const key = `${state.phase}|${state.lastIndex}|${state.nextIndex}|${mode}`;
    if (key === this.legKey) return;
    this.legKey = key;

    $.mode.dataset.mode = mode;
    $.mode.textContent = mode === 'live' ? 'Live' : 'Preview';

    const countries = this.schedule.countryStops;
    const lastDrop = stops[stops.length - 1].home ? stops[stops.length - 2] : stops[stops.length - 1];
    const totalStops = lastDrop.index + 1;
    const visited = state.lastIndex === null ? 0 : stops.slice(0, state.lastIndex + 1).filter((s) => !s.waypoint && !s.origin).length;
    $.status.textContent =
      state.phase === 'prelaunch'
        ? 'The sleigh is being loaded at the North Pole'
        : state.phase === 'complete'
          ? `Every present delivered · ${countries} countries`
          : next?.home
            ? `All ${countries} countries delivered · flying home`
            : `Stop ${state.lastIndex! + 1} of ${totalStops} · ${visited} of ${countries} countries`;

    // ETA board: always about the next stop, in that stop's own local time.
    $.eta.dataset.phase = state.phase;
    if (state.phase === 'prelaunch') {
      const firstDrop = stops.find((x) => !x.origin)!;
      $.etaLabel.textContent = 'Santa will launch in';
      $.etaCity.textContent = 'From the North Pole';
      $.etaCountry.textContent = '';
      $.etaSub.textContent = `Take-off ${formatUtc(stops[0].depart)} UTC · first stop ${firstDrop.city}`;
    } else if (next?.home) {
      $.etaLabel.textContent = 'Heading home · estimated landing';
      $.etaCity.textContent = next.city;
      $.etaCountry.textContent = '';
      $.etaTime.textContent = formatUtc(next.utc).slice(-5);
      $.etaZone.textContent = 'UTC';
    } else if (next) {
      $.etaLabel.textContent = 'Estimated time of arrival';
      $.etaCity.textContent = next.city;
      $.etaCountry.textContent = next.city.includes(next.country) ? '' : next.country;
      $.etaTime.textContent = formatLocal(next.utc, next.timeZone).slice(-5);
      $.etaZone.textContent = 'local time';
    } else {
      $.etaLabel.textContent = 'Journey complete';
      $.etaCity.textContent = 'Back home at the North Pole';
      $.etaCountry.textContent = '';
      $.etaTime.textContent = 'Merry Christmas!';
      $.etaZone.textContent = '';
      $.etaSub.textContent = `Last delivery in ${lastDrop.city} · ${formatLocal(lastDrop.utc, lastDrop.timeZone).slice(-5)} local time`;
    }

    // Where Santa is now / was last.
    $.now.dataset.active = String(state.phase === 'delivering');
    $.presentsHere.textContent = state.phase === 'complete' ? 'Everyone on Earth 🎄' : '';
    if (!cur) {
      $.nowLabel.textContent = 'Santa is at';
      $.nowCity.textContent = stops[0].city;
      $.nowDetail.textContent = `Takes off ${formatUtc(stops[0].depart)} UTC`;
    } else if (state.phase === 'delivering') {
      $.nowLabel.textContent = 'Delivering now';
      $.nowCity.textContent = place(cur);
    } else if (cur.home) {
      $.nowLabel.textContent = 'Final stop';
      $.nowCity.textContent = place(lastDrop);
      $.nowDetail.textContent = `Landed home ${formatUtc(cur.utc)} UTC`;
    } else {
      $.nowLabel.textContent = cur.origin ? 'Took off from' : 'Last stop';
      $.nowCity.textContent = place(cur);
      $.nowDetail.textContent = cur.origin ? `${formatUtc(cur.depart)} UTC` : `Left at ${formatLocal(cur.depart, cur.timeZone).slice(-5)} local time`;
    }
  }
}

function place(s: Stop): string {
  return s.origin || s.city.includes(s.country) ? s.city : `${s.city}, ${s.country}`;
}

/** 3d 04:05:06, 4:05:06 or 05:06. Counts down, so partial seconds round up. */
function countdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  if (d) return `${d}d ${p(h)}:${p(m)}:${p(s)}`;
  if (h) return `${h}:${p(m)}:${p(s)}`;
  return `${p(m)}:${p(s)}`;
}
