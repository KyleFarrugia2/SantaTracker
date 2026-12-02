import type { ClockMode } from '../clock';
import type { SantaState } from '../route/position';
import type { Schedule, Stop } from '../route/schedule';
import { formatDuration, formatUtc } from '../route/time';
import { ICON_2D, ICON_3D, ICON_FOLLOW, ICON_MUSIC, sleighSvg } from './icons';
import { esc, localHM, NUM } from './stopInfo';

export type ViewKind = '2d' | '3d';

export interface BoardHooks {
  onFollow(on: boolean): void;
  onView(kind: ViewKind): void;
}

/**
 * The flight board: where Santa is, where he is going next and when he gets there (in that
 * place's local time), presents delivered, and the country summary. Desktop: a panel on the
 * left. Phones: a bottom sheet that expands for details.
 */
export class Overlay {
  readonly el: HTMLElement;
  private readonly $: Record<string, HTMLElement> = {};
  private readonly followBtn: HTMLButtonElement;
  private readonly viewBtns: HTMLButtonElement[];
  /** Countries reached (any stop) after stop k's delivery. */
  private readonly countriesAt: number[] = [];
  private readonly stopsAt: number[] = [];
  private legKey = '';
  private tickKey = '';
  private lastPresents = -1;
  private lastCountry = '';

  constructor(parent: HTMLElement, private readonly schedule: Schedule, hooks: BoardHooks) {
    const seen = new Set<string>();
    let n = 0;
    for (const s of schedule.stops) {
      if (s.role !== 'origin' && s.role !== 'home') {
        n++;
        if (s.role !== 'territory') seen.add(s.country);
      }
      this.stopsAt.push(n);
      this.countriesAt.push(seen.size);
    }

    this.el = document.createElement('section');
    this.el.className = 'board';
    this.el.setAttribute('aria-label', "Santa's flight");
    this.el.innerHTML = `
      <button type="button" class="board-grip" aria-expanded="false" aria-label="Show flight details"><span></span></button>
      <header class="board-head">
        ${sleighSvg('board-mark')}
        <h1>Santa Tracker</h1>
        <span class="board-mode" data-el="mode" hidden>Preview</span>
      </header>

      <div class="board-next" data-el="next">
        <p class="kicker" data-el="nextLabel">Next stop</p>
        <div class="next-row">
          <div class="next-place"><h2 data-el="nextCity"></h2><p data-el="nextCountry"></p></div>
          <div class="next-eta"><span class="eta-time" data-el="eta"></span><span class="eta-zone" data-el="etaZone"></span></div>
        </div>
        <div class="countdown" data-el="countdown" role="timer" aria-live="off">
          <span><b data-el="cdD">0</b><small>days</small></span>
          <span><b data-el="cdH">00</b><small>hrs</small></span>
          <span><b data-el="cdM">00</b><small>min</small></span>
          <span><b data-el="cdS">00</b><small>sec</small></span>
        </div>
        <div class="leg-bar" aria-hidden="true"><span data-el="legFill"></span></div>
        <p class="leg-meta" data-el="legMeta"></p>
      </div>

      <div class="board-now">
        <p class="kicker">Now</p>
        <p class="now-line" data-el="nowLine"></p>
        <p class="now-sub" data-el="nowSub"></p>
      </div>

      <dl class="board-stats">
        <div class="stat-presents"><dt>Presents delivered</dt><dd data-el="presents">0</dd></div>
        <div><dt>Stops</dt><dd><span data-el="stops">0</span><small> / ${n}</small></dd></div>
        <div><dt>Countries</dt><dd><span data-el="countries">0</span><small> / ${schedule.totalCountries}</small></dd></div>
      </dl>

      <div class="board-country" data-el="country"></div>

      <div class="board-controls">
        <div class="seg" role="group" aria-label="Map view">
          <button type="button" data-view="2d" aria-pressed="true">${ICON_2D}<span>2D</span></button>
          <button type="button" data-view="3d" aria-pressed="false">${ICON_3D}<span>3D</span></button>
        </div>
        <button type="button" class="ctl follow-btn" aria-pressed="true" title="Keep Santa in view">${ICON_FOLLOW}<span>Follow</span></button>
        <button type="button" class="ctl music-btn" aria-pressed="false" title="Music">${ICON_MUSIC}<span>Music on</span></button>
      </div>`;
    parent.appendChild(this.el);
    this.el.querySelectorAll<HTMLElement>('[data-el]').forEach((e) => (this.$[e.dataset.el!] = e));

    this.followBtn = this.el.querySelector('.follow-btn')!;
    this.followBtn.addEventListener('click', () => {
      const on = this.followBtn.getAttribute('aria-pressed') !== 'true';
      this.setFollow(on);
      hooks.onFollow(on);
    });
    this.viewBtns = [...this.el.querySelectorAll<HTMLButtonElement>('[data-view]')];
    this.viewBtns.forEach((b) => b.addEventListener('click', () => hooks.onView(b.dataset.view as ViewKind)));

    const grip = this.el.querySelector<HTMLButtonElement>('.board-grip')!;
    grip.addEventListener('click', () => {
      const open = this.el.classList.toggle('is-open');
      grip.setAttribute('aria-expanded', String(open));
      grip.setAttribute('aria-label', open ? 'Hide flight details' : 'Show flight details');
    });
  }

  setFollow(on: boolean): void {
    this.followBtn.setAttribute('aria-pressed', String(on));
    this.followBtn.classList.toggle('is-on', on);
  }

  setView(kind: ViewKind, busy = false): void {
    this.viewBtns.forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.view === kind));
      b.classList.toggle('is-busy', busy && b.dataset.view === kind);
    });
  }

  update(state: SantaState, mode: ClockMode): void {
    const stops = this.schedule.stops;
    const $ = this.$;
    const cur = state.lastIndex === null ? null : stops[state.lastIndex];
    const next = state.nextIndex === null ? null : stops[state.nextIndex];

    if (state.presentsDelivered !== this.lastPresents) {
      this.lastPresents = state.presentsDelivered;
      $.presents.textContent = NUM.format(state.presentsDelivered);
    }

    // Per-second parts.
    const untilNext = state.nextArrival === null ? '' : countdown(state.nextArrival - state.time);
    const untilTakeoff = state.departsAt === null ? '' : countdown(state.departsAt - state.time);
    const bar = state.phase === 'flying' ? state.legProgress : state.phase === 'complete' ? 1 : 0;
    const tick = `${untilNext}|${untilTakeoff}|${Math.round(bar * 400)}|${state.phase}`;
    if (tick !== this.tickKey) {
      this.tickKey = tick;
      $.legFill.style.transform = `scaleX(${Math.min(1, Math.max(0, bar))})`;
      if (state.phase === 'prelaunch') {
        const total = Math.max(0, Math.ceil((state.departsAt! - state.time) / 1000));
        const p = (v: number) => String(v).padStart(2, '0');
        $.cdD.textContent = String(Math.floor(total / 86400));
        $.cdH.textContent = p(Math.floor((total % 86400) / 3600));
        $.cdM.textContent = p(Math.floor((total % 3600) / 60));
        $.cdS.textContent = p(total % 60);
      } else if (next) {
        const eta = `in ${untilNext}`;
        $.etaZone.textContent = next.role === 'home' ? `UTC · ${eta}` : `local · ${eta}`;
        if (state.phase === 'delivering') $.legMeta.textContent = `Takes off in ${untilTakeoff}`;
        else if (state.phase === 'waiting') $.legMeta.textContent = `Takes off at ${localHM(state.departsAt!, cur!)} local · in ${untilTakeoff}`;
      }
      if (state.phase === 'delivering' && cur) $.nowSub.textContent = `${NUM.format(cur.served)} people · ${Math.ceil((cur.depart - state.time) / 1000)} s left`;
    }

    const key = `${state.phase}|${state.lastIndex}|${state.nextIndex}|${mode}`;
    if (key === this.legKey) return;
    this.legKey = key;
    this.el.dataset.phase = state.phase;
    $.mode.hidden = mode === 'live';

    const done = state.lastIndex === null ? 0 : state.phase === 'delivering' ? state.lastIndex - 1 : state.lastIndex;
    $.stops.textContent = String(this.stopsAt[Math.max(0, done)] ?? 0);
    $.countries.textContent = String(this.countriesAt[Math.max(0, done)] ?? 0);

    // Next stop.
    if (state.phase === 'prelaunch') {
      const first = stops[1];
      $.nextLabel.textContent = 'Take-off in';
      $.nextCity.textContent = 'North Pole';
      $.nextCountry.textContent = '';
      $.eta.textContent = '';
      $.etaZone.textContent = '';
      $.legMeta.textContent = `First stop ${placeShort(first)} at ${localHM(first.utc, first)} local`;
    } else if (state.phase === 'complete') {
      $.nextLabel.textContent = 'Journey complete';
      $.nextCity.textContent = 'Back at the North Pole';
      $.nextCountry.textContent = '';
      $.eta.textContent = '';
      $.etaZone.textContent = '';
      $.legMeta.textContent = 'Every present delivered. Merry Christmas!';
    } else if (next) {
      const home = next.role === 'home';
      $.nextLabel.textContent = home ? 'Heading home' : 'Next stop';
      $.nextCity.textContent = next.city;
      $.nextCountry.textContent = home || next.city === next.country ? '' : next.country;
      $.eta.textContent = home ? formatUtc(next.utc).slice(-5) : localHM(next.utc, next);
      if (state.phase === 'flying') $.legMeta.textContent = `${NUM.format(Math.round(next.flightKm))} km · ${formatDuration(next.flightMs)} flight`;
    }

    // Now.
    if (state.phase === 'prelaunch') {
      $.nowLine.textContent = 'Loading the sleigh at the North Pole';
      $.nowSub.textContent = `Take-off ${formatUtc(state.departsAt!)} UTC`;
    } else if (state.phase === 'complete') {
      $.nowLine.textContent = 'Landed at the North Pole';
      $.nowSub.textContent = `${formatUtc(stops[stops.length - 1].utc)} UTC`;
    } else if (state.phase === 'flying') {
      $.nowLine.textContent = cur!.role === 'origin' ? 'Flying south from the North Pole' : `Flying from ${cur!.city}`;
      $.nowSub.textContent = cur!.role === 'origin' ? `Left ${formatUtc(cur!.depart)} UTC` : `Left at ${localHM(cur!.depart, cur!)} local`;
    } else if (state.phase === 'delivering') {
      $.nowLine.textContent = `Delivering in ${placeShort(cur!)}`;
    } else {
      $.nowLine.textContent = `Waiting in ${placeShort(cur!)}`;
      $.nowSub.textContent = 'Until it is nearly midnight in the next time zone';
    }

    // Country summary: the place Santa is at, or flying to.
    const focus = state.phase === 'flying' || state.phase === 'prelaunch' ? next : cur;
    const ck = focus ? String(focus.index) : '';
    if (ck !== this.lastCountry) {
      this.lastCountry = ck;
      $.country.innerHTML = focus ? countrySummary(focus) : '';
    }
  }
}

function placeShort(s: Stop): string {
  return s.city === s.country || s.role === 'origin' ? s.city : `${s.city}, ${s.country}`;
}

function countrySummary(s: Stop): string {
  if (!s.national) return '';
  const n = s.national;
  const src = /World Bank/.test(n.source) ? 'World Bank' : /Population Prospects/.test(n.source) ? 'UN WPP' : 'source';
  const label = s.role === 'territory' ? `${esc(s.country)}${s.sovereign ? ` <small>territory of ${esc(s.sovereign)}</small>` : ''}` : esc(s.country);
  const rows = [
    `<div><dt>Population</dt><dd>${NUM.format(n.population)} <a href="${esc(n.url)}" target="_blank" rel="noopener">${src} ${n.year}</a></dd></div>`,
  ];
  if (s.local)
    rows.push(
      `<div><dt>${esc(s.local.area)}</dt><dd>${NUM.format(s.local.population)} <a href="${esc(s.local.url)}" target="_blank" rel="noopener">census ${s.local.year}</a></dd></div>`,
    );
  rows.push(`<div><dt>Presents at ${esc(s.city)}</dt><dd>${NUM.format(s.served)}</dd></div>`);
  return `<h3>${label}</h3><dl>${rows.join('')}</dl>`;
}

/** 3d 04:05:06, 4:05:06 or 05:06. Partial seconds round up. */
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
