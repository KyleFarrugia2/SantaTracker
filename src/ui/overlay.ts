import type { ClockMode } from '../clock';
import { isGoodbyePhase } from '../route/goodbye';
import type { SantaState } from '../route/position';
import type { Schedule, Stop } from '../route/schedule';
import { formatUtc } from '../route/time';
import { esc, localHM, NUM } from './stopInfo';

export type ViewKind = '2d' | '3d';

export interface BoardHooks {
  onFollow(on: boolean): void;
  onView(kind: ViewKind): void;
}

export interface OverlayOptions {
  /** Christmas Eve take-off — shown during practice so visitors still see the real countdown. */
  realLiftOffAt?: number | null;
}

/**
 * Santa's dashboard: Estimated Time of Arrival board (next stop, in that stop's local
 * time), presents counter, where Santa is now with the country summary, and the
 * Follow / 2D-3D / Music controls.
 */
export class Overlay {
  readonly el: HTMLElement;
  private readonly $: Record<string, HTMLElement> = {};
  private readonly follow: HTMLInputElement;
  private readonly viewBtns: HTMLButtonElement[];
  /** Delivery stops finished / countries reached after stop k's delivery. */
  private readonly stopsAt: number[] = [];
  private readonly countriesAt: number[] = [];
  private readonly totalStops: number;
  private legKey = '';
  private tickKey = '';
  private lastPresents = -1;
  private lastRealLift = -1;

  private readonly lastDelivery: Stop;
  private readonly goodbye: boolean;
  private readonly realLiftOffAt: number | null;

  constructor(parent: HTMLElement, private readonly schedule: Schedule, hooks: BoardHooks, opts: OverlayOptions = {}) {
    this.goodbye = schedule.goodbyeFromIndex != null;
    this.realLiftOffAt = opts.realLiftOffAt ?? null;
    const deliveryEnd = schedule.goodbyeFromIndex ?? schedule.stops.length;
    const seen = new Set<string>();
    let n = 0;
    for (let i = 0; i < schedule.stops.length; i++) {
      const s = schedule.stops[i];
      const counting = i < deliveryEnd && s.role !== 'origin' && s.role !== 'home' && s.id !== 'north-pole-rest';
      if (counting) {
        n++;
        if (s.role !== 'territory') seen.add(s.country);
      }
      this.stopsAt.push(n);
      this.countriesAt.push(seen.size);
    }
    this.totalStops = n;
    this.lastDelivery = schedule.stops[deliveryEnd - 2] ?? schedule.stops[schedule.stops.length - 2];

    this.el = document.createElement('section');
    this.el.className = 'overlay';
    this.el.innerHTML = `
      <div class="ribbon" aria-hidden="true"></div>
      <header class="overlay-head">
        <h1>Santa Tracker</h1>
        <span class="mode-badge" data-mode="live">Live</span>
      </header>
      <p class="overlay-status" data-el="status"></p>
      <div class="real-lift" data-el="realLift" hidden>
        <span class="real-lift-label">Real lift-off in</span>
        <span class="real-lift-time" data-el="realLiftTime">—</span>
      </div>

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

      <div class="presents" data-el="presentsBlock">
        <span class="presents-label" data-el="presentsLabel">Presents delivered</span>
        <span class="presents-value" data-el="presents">0</span>
        <span class="presents-here" data-el="presentsHere"></span>
      </div>

      <div class="now" data-el="now" data-active="false">
        <span class="now-label" data-el="nowLabel"></span>
        <span class="now-city" data-el="nowCity"></span>
        <span class="now-detail" data-el="nowDetail"></span>
        <span class="now-country" data-el="nowCountry"></span>
      </div>

      <div class="overlay-toggles">
        <label class="toggle">
          <input type="checkbox" checked />
          <span class="toggle-track" aria-hidden="true"><span class="toggle-thumb"></span></span>
          <span>Follow Santa</span>
        </label>
        <div class="view-switch" role="group" aria-label="Map view">
          <button type="button" data-view="2d" aria-pressed="true">2D</button>
          <button type="button" data-view="3d" aria-pressed="false">3D</button>
        </div>
        <button type="button" class="music-btn" aria-pressed="false" title="Toggle music">♪ <span>Music off</span></button>
      </div>`;
    parent.appendChild(this.el);
    this.el.querySelectorAll<HTMLElement>('[data-el]').forEach((e) => (this.$[e.dataset.el!] = e));
    this.$.mode = this.el.querySelector('.mode-badge')!;
    this.follow = this.el.querySelector('.toggle input')!;
    this.follow.addEventListener('change', () => hooks.onFollow(this.follow.checked));
    this.viewBtns = [...this.el.querySelectorAll<HTMLButtonElement>('[data-view]')];
    this.viewBtns.forEach((b) => b.addEventListener('click', () => hooks.onView(b.dataset.view as ViewKind)));
  }

  setFollow(on: boolean): void {
    this.follow.checked = on;
  }

  setView(kind: ViewKind, busy = false): void {
    this.viewBtns.forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.view === kind));
      b.classList.toggle('is-busy', busy && b.dataset.view === kind);
    });
  }

  update(state: SantaState, mode: ClockMode): void {
    const stops = this.schedule.stops;
    const practice = this.schedule.mode === 'practice';
    const goodbye = isGoodbyePhase(this.schedule, state.lastIndex);
    const $ = this.$;
    const cur = state.lastIndex === null ? null : stops[state.lastIndex];
    const next = state.nextIndex === null ? null : stops[state.nextIndex];
    const lastDrop = this.lastDelivery;

    if (state.presentsDelivered !== this.lastPresents) {
      this.lastPresents = state.presentsDelivered;
      $.presents.textContent = NUM.format(state.presentsDelivered);
    }

    // During practice nights, keep the Christmas Eve countdown visible.
    if (practice && this.realLiftOffAt != null) {
      $.realLift.hidden = false;
      const secs = Math.max(0, Math.ceil((this.realLiftOffAt - state.time) / 1000));
      if (secs !== this.lastRealLift) {
        this.lastRealLift = secs;
        $.realLiftTime.textContent = countdown(secs * 1000);
      }
    } else {
      $.realLift.hidden = true;
    }

    // Per-second parts: countdowns and progress bar.
    const untilNext = state.nextArrival === null ? '' : countdown(state.nextArrival - state.time);
    const untilTakeoff = state.departsAt === null ? '' : countdown(state.departsAt - state.time);
    const barFrac =
      state.phase === 'flying' ? state.legProgress : state.phase === 'delivering' ? state.deliveryProgress : state.phase === 'complete' ? 1 : 0;
    const destName = next ? (next.role === 'home' ? 'North Pole' : place(next)) : '';
    /** Waiting on the pole before a test run, Christmas lift-off, or the goodbye lap — never an "arrives in" timer. */
    const atPoleWaiting =
      state.phase === 'prelaunch' ||
      cur?.id === 'north-pole-rest' ||
      (state.phase === 'waiting' && !!cur && (cur.role === 'origin' || cur.lat >= 89.5));
    const tick = `${untilNext}|${untilTakeoff}|${Math.round(barFrac * 300)}|${state.phase}|${practice}|${goodbye}|${destName}|${atPoleWaiting}`;
    if (tick !== this.tickKey) {
      this.tickKey = tick;
      if (state.phase === 'prelaunch' || atPoleWaiting) {
        const target = state.departsAt ?? state.nextArrival;
        const total = Math.max(0, Math.ceil(((target ?? state.time) - state.time) / 1000));
        const p = (v: number) => String(v).padStart(2, '0');
        $.launchD.textContent = String(Math.floor(total / 86400));
        $.launchH.textContent = p(Math.floor((total % 86400) / 3600));
        $.launchM.textContent = p(Math.floor((total % 3600) / 60));
        $.launchS.textContent = p(total % 60);
      }
      if (state.phase === 'prelaunch' || atPoleWaiting) {
        $.etaSub.textContent = practice
          ? `First stop ${destName || 'the north'} · ${formatUtc(state.departsAt!)} UTC`
          : cur?.id === 'north-pole-rest'
            ? `Goodbye run ${formatUtc(state.departsAt!)} UTC`
            : `Take-off ${formatUtc(state.departsAt!)} UTC · first stop ${destName}`;
      } else if (practice && next) {
        $.etaSub.textContent =
          state.phase === 'flying'
            ? `Arrives in ${untilNext}`
            : state.phase === 'delivering' || state.phase === 'waiting'
              ? `Next: ${destName} · leaves in ${untilTakeoff}`
              : next.role === 'home'
                ? `Landing in ${untilNext}`
                : `${formatUtc(next.utc)} UTC · in ${untilNext}`;
      } else if (next?.role === 'home') $.etaSub.textContent = `Landing in ${untilNext}`;
      else if (next) $.etaSub.textContent = `${formatUtc(next.utc)} UTC · in ${untilNext}`;
      if (state.phase === 'delivering') {
        $.nowDetail.textContent = practice || goodbye
          ? `${goodbye ? 'Waving goodbye' : 'Sleigh check'} · then ${destName || 'home'} · leaves in ${untilTakeoff}`
          : `${NUM.format(cur!.served)} people · leaves in ${untilTakeoff}`;
      } else if (state.phase === 'waiting' && !atPoleWaiting) {
        $.nowDetail.textContent = practice
          ? `Next: ${destName} · takes off in ${untilTakeoff}`
          : `Takes off at ${localHM(state.departsAt!, cur!)} local time · in ${untilTakeoff}`;
      } else if (atPoleWaiting) {
        $.nowDetail.textContent = practice
          ? `Test run lift-off in ${untilTakeoff}`
          : `Lift-off in ${untilTakeoff}`;
      }
      $.etaBar.style.transform = `scaleX(${Math.min(1, Math.max(0, barFrac))})`;
      $.eta.dataset.bar = practice && state.phase === 'delivering' ? 'waiting' : state.phase;
    }

    const key = `${state.phase}|${state.lastIndex}|${state.nextIndex}|${mode}|${practice}|${goodbye}|${atPoleWaiting}`;
    if (key === this.legKey) return;
    this.legKey = key;

    $.mode.dataset.mode = mode;
    $.mode.textContent = mode === 'live' ? 'Live' : 'Preview';

    const countries = this.schedule.totalCountries;
    const done = state.lastIndex === null ? 0 : state.phase === 'delivering' ? state.lastIndex - 1 : state.lastIndex;
    const visited = this.countriesAt[Math.max(0, Math.min(done, this.countriesAt.length - 1))] ?? 0;
    const label = this.schedule.practiceLabel ?? 'Practice run';
    $.status.textContent = practice
      ? state.phase === 'complete'
        ? `${label} · back at the North Pole · no presents delivered`
        : atPoleWaiting
          ? `${label} · at the North Pole · waiting for test-run lift-off`
          : next?.role === 'home'
            ? `${label} · flying home · no deliveries`
            : `${label} · heading to ${destName}`
      : goodbye
        ? state.phase === 'complete'
          ? 'Goodbye run complete · Merry Christmas · see you next year'
          : next?.role === 'home'
            ? 'Goodbye run · flying home to the North Pole'
            : cur?.id === 'north-pole-rest'
              ? 'Presents done · resting before the goodbye run'
              : next?.area === 'Merry Christmas' || cur?.area === 'Merry Christmas'
                ? 'Goodbye run · writing Merry Christmas with the trail'
                : 'Goodbye run · once around the world'
        : state.phase === 'prelaunch' || atPoleWaiting
          ? 'The sleigh is being loaded at the North Pole'
          : state.phase === 'complete'
            ? `Every present delivered · ${countries} countries`
            : next?.role === 'home' && !this.goodbye
              ? `All ${countries} countries delivered · flying home`
              : next?.id === 'north-pole-rest'
                ? `All ${countries} countries delivered · flying home`
                : `Stop ${this.stopsAt[Math.max(0, done)]} of ${this.totalStops} · ${visited} of ${countries} countries`;

    $.presentsBlock.hidden = practice;
    $.presentsLabel.textContent = 'Presents delivered';

    // ETA board: at the pole show lift-off / test-run countdown — never "arrives in".
    $.eta.dataset.phase = atPoleWaiting ? 'prelaunch' : state.phase;
    if (atPoleWaiting) {
      const practiceWhere = this.schedule.practiceLabel ?? 'northern test flight';
      $.etaLabel.textContent = practice ? 'Practice lift-off in' : cur?.id === 'north-pole-rest' ? 'Goodbye run lift-off in' : 'Lift-off in';
      $.etaCity.textContent = practice ? practiceWhere : 'North Pole';
      $.etaCountry.textContent = '';
      $.etaSub.textContent = destName
        ? practice
          ? `Heading to ${destName}`
          : cur?.id === 'north-pole-rest'
            ? `Then around the world`
            : `First stop ${destName}`
        : practice
          ? 'Sleigh test from the North Pole'
          : '';
    } else if (practice) {
      if (state.phase === 'complete' || !next) {
        $.etaLabel.textContent = 'Practice complete';
        $.etaCity.textContent = 'Back home at the North Pole';
        $.etaCountry.textContent = '';
        $.etaTime.textContent = 'Sleigh checked out';
        $.etaZone.textContent = '';
        $.etaSub.textContent = 'Test run finished · no presents delivered';
      } else if (next.role === 'home') {
        $.etaLabel.textContent = 'Test run · heading home';
        $.etaCity.textContent = 'North Pole';
        $.etaCountry.textContent = '';
        $.etaTime.textContent = formatUtc(next.utc).slice(-5);
        $.etaZone.textContent = 'UTC';
      } else {
        $.etaLabel.textContent =
          state.phase === 'flying' ? 'Test run · heading to' : state.phase === 'delivering' ? 'Sleigh check · next up' : 'Test run · next stop';
        $.etaCity.textContent = next.city;
        $.etaCountry.textContent = next.city === next.country ? '' : next.country;
        $.etaTime.textContent = localHM(next.utc, next);
        $.etaZone.textContent = 'local time';
      }
    } else if (next && goodbye) {
      const writing = next.area === 'Merry Christmas';
      const homebound = next.role === 'home';
      $.etaLabel.textContent = writing ? 'Skywriting' : homebound ? 'Heading home' : 'Goodbye run';
      $.etaCity.textContent = writing ? 'Merry Christmas' : homebound ? 'North Pole' : 'Around the world';
      $.etaCountry.textContent = '';
      $.etaTime.textContent = formatUtc(next.utc).slice(-5);
      $.etaZone.textContent = 'UTC';
      $.etaSub.textContent = writing
        ? 'No stops · writing with the trail'
        : homebound
          ? 'Landing after the message'
          : 'No country stops · one full lap';
    } else if (next?.role === 'home') {
      $.etaLabel.textContent = 'Heading home · estimated landing';
      $.etaCity.textContent = next.city;
      $.etaCountry.textContent = '';
      $.etaTime.textContent = formatUtc(next.utc).slice(-5);
      $.etaZone.textContent = 'UTC';
    } else if (next) {
      $.etaLabel.textContent = 'Estimated time of arrival';
      $.etaCity.textContent = next.city;
      $.etaCountry.textContent = next.city === next.country ? '' : next.country;
      $.etaTime.textContent = localHM(next.utc, next);
      $.etaZone.textContent = 'local time';
    } else {
      $.etaLabel.textContent = goodbye ? 'Goodbye complete' : 'Journey complete';
      $.etaCity.textContent = 'Back home at the North Pole';
      $.etaCountry.textContent = '';
      $.etaTime.textContent = 'Merry Christmas!';
      $.etaZone.textContent = '';
      $.etaSub.textContent = `Last delivery in ${lastDrop.city} · ${localHM(lastDrop.utc, lastDrop)} local time`;
    }

    // Where Santa is now / was last.
    $.now.dataset.active = String(state.phase === 'delivering' && !practice && !goodbye);
    $.presentsHere.textContent =
      practice
        ? ''
        : state.phase === 'complete' || (goodbye && state.presentsDelivered >= this.schedule.totalPresents)
          ? 'Everyone on Earth 🎄'
          : '';
    if (atPoleWaiting) {
      $.nowLabel.textContent = practice ? 'Waiting for test run at' : cur?.id === 'north-pole-rest' ? 'Resting at' : 'Santa is at';
      $.nowCity.textContent = 'North Pole';
      $.nowDetail.textContent = practice
        ? `Test run lift-off ${formatUtc(state.departsAt!)} UTC · first ${destName}`
        : `Lift-off ${formatUtc(state.departsAt!)} UTC`;
    } else if (!cur) {
      $.nowLabel.textContent = 'Santa is at';
      $.nowCity.textContent = stops[0].city;
      $.nowDetail.textContent = `Takes off ${formatUtc(state.departsAt!)} UTC`;
    } else if (state.phase === 'delivering') {
      $.nowLabel.textContent = practice ? 'Sleigh check at' : 'Delivering now';
      $.nowCity.textContent = place(cur);
    } else if (state.phase === 'waiting') {
      $.nowLabel.textContent = practice ? 'Holding · next test stop' : 'Waiting for midnight to move west';
      $.nowCity.textContent = practice && next ? destName : place(cur);
    } else if (cur.role === 'home') {
      $.nowLabel.textContent = 'Final stop';
      $.nowCity.textContent = place(lastDrop);
      $.nowDetail.textContent = `Landed home ${formatUtc(cur.utc)} UTC`;
    } else if (state.phase === 'flying' && goodbye) {
      $.nowLabel.textContent =
        cur.area === 'Merry Christmas' || next?.area === 'Merry Christmas'
          ? 'Skywriting'
          : cur.id === 'north-pole-rest'
            ? 'Leaving the North Pole'
            : 'Goodbye run';
      $.nowCity.textContent =
        cur.area === 'Merry Christmas' || next?.area === 'Merry Christmas'
          ? 'Merry Christmas'
          : 'Around the world';
      $.nowDetail.textContent = 'No stops · trail only';
    } else if (state.phase === 'flying' && practice && next) {
      $.nowLabel.textContent = 'Flying the test run to';
      $.nowCity.textContent = destName;
      $.nowDetail.textContent = `Left ${place(cur)}`;
    } else {
      $.nowLabel.textContent = cur.role === 'origin' ? 'Took off from' : cur.id === 'north-pole-rest' ? 'Home after deliveries' : 'Last stop';
      $.nowCity.textContent = place(cur);
      $.nowDetail.textContent = cur.role === 'origin' ? `${formatUtc(cur.depart)} UTC` : `Left at ${localHM(cur.depart, cur)} local time`;
    }

    // Country summary: the place Santa is at, or flying to.
    const focus = state.phase === 'flying' || state.phase === 'prelaunch' ? next : cur;
    $.nowCountry.innerHTML = focus && focus.national ? countrySummary(focus) : '';
  }
}

function place(s: Stop): string {
  return s.role === 'origin' || s.role === 'home' || s.city === s.country ? s.city : `${s.city}, ${s.country}`;
}

function countrySummary(s: Stop): string {
  const n = s.national!;
  const src = /World Bank/.test(n.source) ? 'World Bank' : /Population Prospects/.test(n.source) ? 'UN WPP' : 'source';
  let html = `${esc(s.country)}: ${NUM.format(n.population)} people <a href="${esc(n.url)}" target="_blank" rel="noopener">${src} ${n.year}</a>`;
  if (s.local)
    html += `<br>${esc(s.local.area)}: ${NUM.format(s.local.population)} <a href="${esc(s.local.url)}" target="_blank" rel="noopener">census ${s.local.year}</a>`;
  return html;
}

/** 3d 04:05:06, 4:05:06 or 05:06. Counts down, so partial seconds round up. */
function countdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const p = (v: number) => String(v).padStart(2, '0');
  if (d) return `${d}d ${p(h)}:${p(m)}:${p(s)}`;
  if (h) return `${h}:${p(m)}:${p(s)}`;
  return `${p(m)}:${p(s)}`;
}
