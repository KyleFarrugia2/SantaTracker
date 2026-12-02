import type { Stop } from '../route/schedule';
import { formatDuration, formatLocal, formatOffset } from '../route/time';

export const NUM = new Intl.NumberFormat('en-US');

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** "Kiritimati, Kiribati" (no repeat for "Singapore, Singapore" or the North Pole). */
export function placeName(s: Stop): string {
  if (s.role === 'origin' || s.role === 'home' || s.city === s.country || s.city.includes(s.country)) return s.city;
  return `${s.city}, ${s.country}`;
}

/** Local clock time at a stop, e.g. "23:10". */
export function localHM(utc: number, s: Stop): string {
  return formatLocal(utc, s.timeZone).slice(-5);
}

function shortSource(src: string): string {
  if (/World Bank/i.test(src)) return 'World Bank WDI';
  if (/World Population Prospects/i.test(src)) return 'UN WPP';
  if (/citypopulation/i.test(src)) return 'census via citypopulation.de';
  if (/Wikipedia/i.test(src)) return 'census via Wikipedia';
  return src.split(/[;,(]/)[0];
}

/** Details card for a stop: used by map popups and the 3D view's stop picker. */
export function stopDetailsHtml(s: Stop, prev: Stop | undefined): string {
  if (s.role === 'origin' || s.role === 'home') {
    return `<div class="stop-card"><h3>North Pole</h3><p class="stop-sub">${s.role === 'origin' ? 'Take-off' : 'Landing'} · ${formatLocal(s.utc, 'UTC').slice(-5)} UTC</p></div>`;
  }
  const rows: string[] = [];
  rows.push(row('Arrives', `${localHM(s.utc, s)} local <span class="muted">${formatOffset(s.utcOffset)}</span>`));
  if (prev) rows.push(row('Flight', `${NUM.format(Math.round(s.flightKm))} km · ${s.flightMs ? formatDuration(s.flightMs) : 'under 1s'} from ${esc(prev.role === 'origin' ? 'North Pole' : prev.city)}`));
  rows.push(row('Delivery', `${s.deliverySeconds} s · ${NUM.format(s.served)} people`));
  if (s.local) rows.push(row(esc(s.local.area), `${NUM.format(s.local.population)} <span class="muted">(${s.local.year}, ${src(s.local.source, s.local.url)})</span>`));
  if (s.national)
    rows.push(
      row(
        esc(s.country),
        `${NUM.format(s.national.population)} <span class="muted">(${s.national.year}, ${src(s.national.source, s.national.url)})</span>`,
      ),
    );
  const role = s.role === 'main' ? 'Main stop' : s.role === 'territory' ? `Territory${s.sovereign ? ` of ${s.sovereign}` : ''}` : `Regional stop${s.area ? ` · ${s.area}` : ''}`;
  return `<div class="stop-card"><h3>${esc(s.city)}</h3><p class="stop-sub">${esc(s.city === s.country ? role : `${s.country} · ${role}`)}</p><dl>${rows.join('')}</dl></div>`;
}

function row(k: string, v: string): string {
  return `<div><dt>${k}</dt><dd>${v}</dd></div>`;
}

function src(source: string, url: string): string {
  return `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(shortSource(source))}</a>`;
}
