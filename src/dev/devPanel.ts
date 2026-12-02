/**
 * Developer timeline controls. Loaded only after an admin logs in (src/ui/admin.ts). Delete this folder to remove them entirely.
 */
import './devPanel.css';
import { PREVIEW_SPEEDS, type SimClock } from '../clock';
import type { SantaState } from '../route/position';
import type { Schedule } from '../route/schedule';
import { formatDuration, formatOffset, formatUtc } from '../route/time';

const NUM = new Intl.NumberFormat('en-US');

export interface DevPanelHooks {
  /** Called after a jump (stop click) so the map can recentre on Santa. */
  onJump: () => void;
  /** Log out of admin (removes the panel). */
  onLogout: () => void;
  /** Hide the dev tools and watch the site exactly as visitors see it. */
  onVisitorView: () => void;
}

export class DevPanel {
  private readonly root: HTMLElement;
  private readonly slider: HTMLInputElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly liveBtn: HTMLButtonElement;
  private readonly speedBtns: HTMLButtonElement[];
  private readonly simTime: HTMLElement;
  private readonly legInfo: HTMLElement;
  private readonly list: HTMLElement;
  private readonly rows: HTMLElement[] = [];
  private dragging = false;
  private lastLeg = '';

  constructor(parent: HTMLElement, private readonly schedule: Schedule, private readonly clock: SimClock, hooks: DevPanelHooks) {
    const s = schedule;
    const r = s.report;
    this.root = document.createElement('aside');
    this.root.className = 'dev-panel';
    this.root.innerHTML = `
      <div class="dev-head">
                <span class="dev-tag">DEV</span>
        <span class="dev-title">Timeline</span>
        <button type="button" class="dev-visitor" title="See the site exactly as visitors do">👁 Visitor view</button>
        <button type="button" class="dev-logout" title="Log out of admin">Log out</button>
        <button type="button" class="dev-collapse" aria-expanded="true" title="Collapse panel">▾</button>
      </div>
      <div class="dev-body">
        <div class="dev-controls">
          <button type="button" class="dev-btn dev-play" aria-label="Play">▶</button>
          <div class="dev-speeds" role="group" aria-label="Preview speed">
            ${PREVIEW_SPEEDS.map((v) => `<button type="button" class="dev-btn dev-speed" data-speed="${v}">${v}×</button>`).join('')}
          </div>
          <button type="button" class="dev-btn dev-live">Go Live</button>
        </div>
        <input class="dev-slider" type="range" min="${s.start}" max="${s.end}" step="1000" value="${s.start}" aria-label="Trip timeline" />
        <div class="dev-range"><span>${formatUtc(s.start)} UTC</span><span>${formatDuration(s.end - s.start)}</span><span>${formatUtc(s.end)} UTC</span></div>
        <dl class="dev-readout">
          <div><dt>Simulated</dt><dd class="dev-simtime"></dd></div>
          <div><dt>Leg</dt><dd class="dev-leg"></dd></div>
          <div><dt>Coverage</dt><dd><strong>${s.coveredCountries}/${s.totalCountries} countries</strong> · ${s.deliveryStops} stops · ${s.territories} territories · ${s.dropped.length} optional dropped</dd></div>
          <div><dt>Window</dt><dd>${r.inWindow}/${r.stops} in 22:45–00:00 · <strong>${r.withinNearTarget}</strong> within ±${r.nearTargetMinutes} min of 23:10 · <span class="${r.misses.length ? 'dev-bad' : 'dev-ok'}">${r.misses.length} missed</span></dd></div>
          <div><dt>Checks</dt><dd class="${s.errors.length ? 'dev-bad' : 'dev-ok'}">${
            s.errors.length ? `${s.errors.length} problem${s.errors.length === 1 ? '' : 's'} (see console)` : 'Coverage · order · flight times · windows ✓'
          }</dd></div>
          <div><dt>Flight</dt><dd>${NUM.format(s.cruiseKmh)} km/h cruise · ${NUM.format(Math.round(r.totalFlightKm))} km total</dd></div>
          <div><dt>Presents</dt><dd>${NUM.format(s.totalPresents)} (= sum of national figures)</dd></div>
        </dl>
        ${s.errors.length ? `<ul class="dev-errors">${s.errors.slice(0, 20).map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>` : ''}
        ${r.misses.length ? `<ul class="dev-errors">${r.misses.map((m) => `<li>${escapeHtml(`${m.city}, ${m.country}: ${m.localArrival} local, ${m.reason}`)}</li>`).join('')}</ul>` : ''}
        <div class="dev-list-head" aria-hidden="true"><span>#</span><span>Stop</span><span>Local</span><span>Flight</span><span>Deliv.</span><span>UTC</span></div>
        <ol class="dev-list"></ol>
      </div>`;
    parent.appendChild(this.root);

    this.slider = this.root.querySelector('.dev-slider')!;
    this.playBtn = this.root.querySelector('.dev-play')!;
    this.liveBtn = this.root.querySelector('.dev-live')!;
    this.speedBtns = [...this.root.querySelectorAll<HTMLButtonElement>('.dev-speed')];
    this.simTime = this.root.querySelector('.dev-simtime')!;
    this.legInfo = this.root.querySelector('.dev-leg')!;
    this.list = this.root.querySelector('.dev-list')!;

    const frag = document.createDocumentFragment();
    for (const st of s.stops) {
      const li = document.createElement('li');
      const edge = st.role === 'origin' || st.role === 'home';
      li.className = 'dev-row' + (st.role === 'regional' ? ' is-regional' : '') + (edge ? ' is-origin' : '');
      li.tabIndex = 0;
      li.dataset.index = String(st.index);
      const tag = st.role === 'origin' ? 'launch' : st.role === 'home' ? 'home' : st.role === 'regional' ? 'regional' : st.role === 'territory' ? 'territory' : '';
      const near = !edge && Math.abs(st.minutesFromTarget) <= r.nearTargetMinutes;
      li.innerHTML = `
        <span class="c-num">${st.index}</span>
        <span class="c-stop"><span class="c-city">${escapeHtml(st.city)}</span><span class="c-country">${escapeHtml(st.country)}${tag ? ` <em>${tag}</em>` : ''}</span></span>
        <span class="c-local${near ? ' is-near' : ''}" title="${edge ? '' : `${st.minutesFromTarget >= 0 ? '+' : ''}${st.minutesFromTarget} min from 23:10 · ${formatOffset(st.utcOffset)}`}">${edge ? '—' : st.localArrival.slice(0, 5)}</span>
        <span class="c-off">${st.index ? formatDuration(st.flightMs) : '—'}</span>
        <span class="c-del">${edge ? '—' : st.deliverySeconds + 's'}</span>
        <span class="c-utc">${formatUtc(st.utc)}</span>`;
      this.rows.push(li);
      frag.appendChild(li);
    }
    this.list.appendChild(frag);

    // Slider: any drag switches to preview and updates immediately.
    this.slider.addEventListener('pointerdown', () => (this.dragging = true));
    window.addEventListener('pointerup', () => (this.dragging = false));
    this.slider.addEventListener('input', () => {
      this.clock.setPlaying(false);
      this.clock.seek(Number(this.slider.value));
    });
    this.slider.addEventListener('change', () => (this.dragging = false));

    this.playBtn.addEventListener('click', () => this.clock.setPlaying(!this.clock.playing));
    this.speedBtns.forEach((b) => b.addEventListener('click', () => this.clock.setSpeed(Number(b.dataset.speed) as 1 | 60 | 600)));
    this.liveBtn.addEventListener('click', () => {
      this.clock.goLive();
      hooks.onJump();
    });

    const jump = (el: Element | null) => {
      const row = el?.closest<HTMLElement>('.dev-row');
      if (!row) return;
      const st = s.stops[Number(row.dataset.index)];
      this.clock.setPlaying(false);
      this.clock.seek(st.utc);
      hooks.onJump();
    };
    this.list.addEventListener('click', (e) => jump(e.target as Element));
    this.list.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        jump(e.target as Element);
      }
    });

    const collapse = this.root.querySelector<HTMLButtonElement>('.dev-collapse')!;
    collapse.addEventListener('click', () => {
      const collapsed = this.root.classList.toggle('is-collapsed');
      collapse.setAttribute('aria-expanded', String(!collapsed));
      collapse.textContent = collapsed ? '▸' : '▾';
    });
    this.root.querySelector('.dev-logout')!.addEventListener('click', hooks.onLogout);
    this.root.querySelector('.dev-visitor')!.addEventListener('click', hooks.onVisitorView);
  }

  update(state: SantaState): void {
    const c = this.clock;
    if (!this.dragging) this.slider.value = String(Math.min(this.schedule.end, Math.max(this.schedule.start, state.time)));
    this.playBtn.textContent = c.playing ? '❚❚' : '▶';
    this.playBtn.setAttribute('aria-label', c.playing ? 'Pause' : 'Play');
    this.speedBtns.forEach((b) => b.classList.toggle('is-active', Number(b.dataset.speed) === c.speed));
    this.liveBtn.classList.toggle('is-active', c.mode === 'live');
    this.liveBtn.textContent = c.mode === 'live' ? '● Live' : 'Go Live';
    this.root.dataset.mode = c.mode;
    this.simTime.textContent = `${formatUtc(state.time, true)} UTC · ${c.mode === 'live' ? 'live clock' : 'preview'}`;

    const legKey = `${state.phase}|${state.lastIndex}|${state.nextIndex}`;
    if (legKey === this.lastLeg) return;
    this.lastLeg = legKey;
    const stops = this.schedule.stops;
    this.legInfo.textContent =
      state.phase === 'prelaunch'
        ? `Before launch · at the ${stops[0].city}`
        : state.phase === 'complete'
          ? `Finished · landed at the ${stops[stops.length - 1].city}`
          : state.phase === 'flying'
            ? `#${state.lastIndex} ${stops[state.lastIndex!].city} → #${state.nextIndex} ${stops[state.nextIndex!].city} (${state.stage})`
            : `${state.phase === 'delivering' ? 'Delivering' : 'Waiting'} at #${state.lastIndex} ${stops[state.lastIndex!].city} → next #${state.nextIndex} ${stops[state.nextIndex!].city}`;

    this.rows.forEach((r, i) => {
      r.classList.toggle('is-visited', state.lastIndex !== null && i <= state.lastIndex);
      r.classList.toggle('is-leg-from', i === state.lastIndex);
      r.classList.toggle('is-leg-to', i === state.nextIndex);
    });
    const focus = this.rows[state.nextIndex ?? state.lastIndex ?? 0];
    const top = focus.offsetTop - this.list.clientHeight / 2 + focus.offsetHeight / 2;
    this.list.scrollTo({ top, behavior: c.playing && c.speed >= 600 ? 'auto' : 'smooth' });
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
