import type { SantaState } from '../route/position';

/** Screen area covered by panels; views keep Santa centred in what is left. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * A view of the journey (the 2D map or the 3D globe). Views hold no clock of their own:
 * main.ts computes one SantaState per frame from the shared clock and hands it to the
 * active view, so switching views keeps the time and everything stays in sync.
 */
export interface TrackerView {
  readonly kind: '2d' | '3d';
  update(state: SantaState): void;
  setFollow(on: boolean): void;
  isFollowing(): boolean;
  /** Called when the user breaks follow mode by dragging. */
  onFollow(cb: (on: boolean) => void): void;
  /** Bring Santa into view once (after a jump on the timeline). */
  recenter(state: SantaState): void;
  setInsets(insets: Insets): void;
  setVisible(on: boolean): void;
  /** Santa's screen position and delivery state, for automated checks. */
  debug(): ViewDebug;
}

export interface ViewDebug {
  x: number;
  y: number;
  /** Presents shown on delivered stops. */
  gifts: number;
  /** A delivery animation is showing. */
  delivering: boolean;
  /** 3D only: camera distance from what it looks at (globe radii). */
  camDist?: number;
}
