/**
 * Simulation clock with two independent time sources:
 *  - live: always the real wall clock (`now()`), never modified.
 *  - preview: a separate cursor that only the dev controls move.
 * Switching modes never copies one into the other.
 *
 * Preview playback advances from a monotonic clock (rAF time or performance.now)
 * so it keeps moving even when some animation frames are skipped.
 */
export type ClockMode = 'live' | 'preview';
export const PREVIEW_SPEEDS = [1, 60, 600] as const;
export type PreviewSpeed = (typeof PREVIEW_SPEEDS)[number];

export class SimClock {
  mode: ClockMode = 'live';
  previewTime: number;
  playing = false;
  speed: PreviewSpeed = 60;
  /** When preview hits the end and Play is pressed, restart from this time (e.g. goodbye lift-off). */
  replayFrom: number | null = null;
  /** Inclusive preview window (Christmas delivery vs Dec 26 goodbye use different ranges). */
  min: number;
  max: number;
  private lastTick: number | null = null;

  constructor(min: number, max: number, private readonly now: () => number = Date.now) {
    this.min = min;
    this.max = max;
    this.previewTime = min;
  }

  /** Clamp preview to a season-run window (e.g. deliveries only through Dec 25 home). */
  setRange(min: number, max: number): void {
    this.min = min;
    this.max = max;
    this.previewTime = Math.min(max, Math.max(min, this.previewTime));
    this.lastTick = null;
  }

  /** Current simulated time for whichever mode is active. */
  time(): number {
    return this.mode === 'live' ? this.now() : this.previewTime;
  }

  isWithinLiveWindow(): boolean {
    const t = this.now();
    return t >= this.min && t <= this.max;
  }

  /** Enter preview and jump to a time (slider drag, stop click). */
  seek(t: number): void {
    this.mode = 'preview';
    this.previewTime = Math.min(this.max, Math.max(this.min, t));
    this.lastTick = null;
  }

  setPlaying(on: boolean): void {
    if (on) {
      if (this.mode === 'live') this.mode = 'preview';
      // Replay from the active run start when set (goodbye), else trip launch — never jump
      // from a finished goodbye lap back into the Christmas delivery segment by accident.
      if (this.previewTime >= this.max) this.previewTime = this.replayFrom ?? this.min;
    }
    this.playing = on;
    this.lastTick = null;
  }

  setSpeed(speed: PreviewSpeed): void {
    this.speed = speed;
  }

  goLive(): void {
    this.mode = 'live';
    this.playing = false;
    this.lastTick = null;
  }

  /**
   * Advance preview playback. Pass rAF timestamps from tests/frames, or omit to use
   * performance.now() (backup interval). Safe to call from both — no double-speed.
   */
  tick(frameMs?: number): void {
    if (this.mode !== 'preview' || !this.playing) {
      this.lastTick = null;
      return;
    }
    const t = frameMs ?? performance.now();
    if (this.lastTick !== null) {
      const dt = Math.min(t - this.lastTick, 250); // avoid huge jumps after a hidden tab
      this.previewTime += dt * this.speed;
      if (this.previewTime >= this.max) {
        this.previewTime = this.max;
        this.playing = false;
      }
    }
    this.lastTick = t;
  }
}
