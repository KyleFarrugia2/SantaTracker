/**
 * Custom illustrated icons, shared by the flight board, the 2D map and the lock screen.
 * The sleigh silhouette (two leaping reindeer, harness, sleigh with Santa, his sack and a
 * lantern on a pole) is the same shape the 3D model is built from: see src/globe/sleigh.ts.
 * Everything faces right (east); callers mirror it for westward flights.
 */

export const PALETTE = {
  ink900: '#08121f',
  ink800: '#0d1b2e',
  ink700: '#13263f',
  ink600: '#1b3352',
  ink500: '#27466b',
  frost: '#dce8f5',
  frostDim: '#8fa6c1',
  lantern: '#ffa53a',
  lanternSoft: '#ffcf8a',
  ember: '#e8583b',
} as const;

const reindeer = (x: number, y: number, legs: 'a' | 'b') => `
  <g transform="translate(${x} ${y})">
    <path d="M9 15c0-3.2 3.6-5.2 9-5.2 3.4 0 5.6.8 7 2.2l3.6-4.4c.5-.6 1-1 1.8-1.1l2.6-.4c.8-.1 1.2.7.7 1.3l-1.2 1.2c-.4.4-.9.5-1.4.5l-3.4 5.6c-.4 3.4-3.8 5.6-9.5 5.6-5.8 0-9.2-2-9.2-5.3z" fill="currentColor"/>
    <path d="M8.6 13.6l-2.4-1.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
    <path d="M30.6 6.6l-1.8-4M29.6 4.4l-2.2-.6M31.6 6.2l1.4-3.8M32.6 3.6l2-.8" stroke="currentColor" stroke-width="1" stroke-linecap="round" fill="none"/>
    ${
      legs === 'a'
        ? '<path d="M24 18.6l5.2 3.6M21.6 19.4l3.6 5M13.4 18.8l-6 2.6M15.6 19.4l-4.4 4.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'
        : '<path d="M24 18.6l6 1.4M21.6 19.4l5 3.4M13.4 18.8l-6.8.8M15.6 19.4l-5.8 3.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'
    }
  </g>`;

/** Santa, sleigh and reindeer, side view facing right. viewBox 0 0 132 36. */
export function sleighSvg(className = 'sleigh-svg'): string {
  return `<svg class="${className}" viewBox="0 0 132 36" aria-hidden="true" focusable="false">
  <defs>
    <radialGradient id="lantern-glow"><stop offset="0" stop-color="${PALETTE.lanternSoft}" stop-opacity=".95"/><stop offset=".45" stop-color="${PALETTE.lantern}" stop-opacity=".45"/><stop offset="1" stop-color="${PALETTE.lantern}" stop-opacity="0"/></radialGradient>
  </defs>
  <path class="harness" d="M47 21.5C56 20 62 20 70 20.4M70 20.4c10 .2 16-.6 33-1.6" stroke="${PALETTE.frostDim}" stroke-width="1" fill="none"/>
  <g class="deer deer-a">${reindeer(60, 4, 'a')}</g>
  <g class="deer deer-b">${reindeer(94, 1, 'b')}</g>
  <g class="sleigh">
    <ellipse cx="15" cy="15" rx="6" ry="7.2" fill="#b98a5a"/>
    <path d="M12 9.5c1.8-1.4 4.4-1.4 6 0" stroke="${PALETTE.frostDim}" stroke-width="1" fill="none"/>
    <circle cx="25" cy="15.5" r="5.4" fill="${PALETTE.ember}"/>
    <circle cx="26.6" cy="9.2" r="2.8" fill="#f3d7bf"/>
    <path d="M24.2 13.4c.8 1.8 4.2 1.8 5 0l-.6-2.6h-3.8z" fill="#fff"/>
    <path d="M23.8 8.4c.4-2.8 2.6-4.6 5.6-4l1.6 2.8-1.4.6z" fill="${PALETTE.ember}"/>
    <circle cx="31.2" cy="7.2" r="1.1" fill="#fff"/>
    <path d="M23.8 8.2h5.8" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/>
    <path d="M5 8.6c-1.6 0-2.4 1-2.2 2.6l1.2 9.4c.4 2.6 2.4 4 5 4h28.6c4.2 0 7-2.4 8-6.2l.4-1.6h-6.6c-.8 2-2.4 3-4.6 3H12.2c-2 0-3.2-1.2-3.4-3.2l-.6-6.2C8 9.2 6.8 8.6 5 8.6z" fill="currentColor"/>
    <path d="M3.4 30h37.4c5 0 7.6-2.2 7.6-5.6 0-1.6-1-2.6-2.4-2.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/>
    <path d="M10.4 24.6V30M23 24.6V30M35.6 24.6V30" stroke="currentColor" stroke-width="1.3"/>
    <path d="M44.6 18.4l4.6-6.6" stroke="${PALETTE.frostDim}" stroke-width="1"/>
    <circle class="lantern-glow" cx="50" cy="13.4" r="7.5" fill="url(#lantern-glow)"/>
    <rect x="48.4" y="11.4" width="3.2" height="4.4" rx=".8" fill="${PALETTE.lantern}"/>
  </g>
</svg>`;
}

/** A wrapped present (viewBox 0 0 16 16). */
export function giftSvg(className = 'gift-svg'): string {
  return `<svg class="${className}" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
  <rect x="2.2" y="6.4" width="11.6" height="8.4" rx="1" fill="${PALETTE.lantern}"/>
  <rect x="1.4" y="4.4" width="13.2" height="3" rx=".8" fill="${PALETTE.lanternSoft}"/>
  <rect x="7" y="4.4" width="2" height="10.4" fill="${PALETTE.ember}"/>
  <path d="M8 4.4C6.6 2 4.2 1.8 4.4 3.4 4.6 4.6 7 4.4 8 4.4zM8 4.4c1.4-2.4 3.8-2.6 3.6-1 0 1.2-2.6 1-3.6 1z" fill="${PALETTE.ember}"/>
</svg>`;
}

/** Small globe / flat-map glyphs for the view switch. */
export const ICON_2D = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 3.5l4-1.5 5 1.5 4-1.5v10.5l-4 1.5-5-1.5-4 1.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M5.5 2v10.5M10.5 3.5V14" stroke="currentColor" stroke-width="1.3"/></svg>`;
export const ICON_3D = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" stroke-width="1.3"/><ellipse cx="8" cy="8" rx="2.8" ry="6.3" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M1.9 8h12.2" stroke="currentColor" stroke-width="1.1"/></svg>`;
export const ICON_FOLLOW = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.4" fill="currentColor"/><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 .8v2.4M8 12.8v2.4M.8 8h2.4M12.8 8h2.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;
export const ICON_MUSIC = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 12.2V3.4l7-1.6v8.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><ellipse cx="4.4" cy="12.4" rx="1.9" ry="1.5" fill="currentColor"/><ellipse cx="11.4" cy="10.6" rx="1.9" ry="1.5" fill="currentColor"/></svg>`;
