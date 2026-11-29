/**
 * Simulation clock with two independent time sources:
 *  - live: always the real wall clock (`now()`), never modified.
 *  - preview: a separate cursor that only the dev controls move.
 * Switching modes never copies one into the other.
 */
export type ClockMode = 'live' | 'preview';
export const PREVIEW_SPEEDS = [1, 60, 600] as const;
export type PreviewSpeed = (typeof PREVIEW_SPEEDS)[number];

export class SimClock {
  mode: ClockMode = 'live';
  previewTime: number;
  playing = false;
  speed: PreviewSpeed = 60;
  private lastTick: number | null = null;

  constructor(
    private readonly min: number,
    private readonly max: number,
    private readonly now: () => number = Date.now,
  ) {
    this.previewTime = min;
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
  }

  setPlaying(on: boolean): void {
    if (on) {
      if (this.mode === 'live') this.mode = 'preview';
      if (this.previewTime >= this.max) this.previewTime = this.min; // replay from launch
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

  /** Advance preview playback; call once per animation frame with a monotonic timestamp. */
  tick(frameMs: number): void {
    if (this.mode !== 'preview' || !this.playing) {
      this.lastTick = null;
      return;
    }
    if (this.lastTick !== null) {
      const dt = Math.min(frameMs - this.lastTick, 250); // avoid huge jumps after a hidden tab
      this.previewTime += dt * this.speed;
      if (this.previewTime >= this.max) {
        this.previewTime = this.max;
        this.playing = false;
      }
    }
    this.lastTick = frameMs;
  }
}
