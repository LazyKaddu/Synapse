import {
  ANIMATION_META,
  DIRECTIONS_8,
  type AnimationState,
  type Direction8,
} from './characterTypes.ts';

export class CharacterAnimator {
  public direction: Direction8 = 'S';
  public state: AnimationState = 'idle';
  public frameIndex = 0;
  private elapsed = 0;

  /**
   * Maps a movement vector (dx, dy) to one of 8 directions.
   * Returns current direction if vector is near-zero.
   */
  public static vectorToDirection(
    dx: number,
    dy: number,
    fallback: Direction8 = 'S'
  ): Direction8 {
    if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
      return fallback;
    }
    // atan2(dy, dx): 0 = E, PI/2 = S, PI = W, -PI/2 = N
    const angle = Math.atan2(dy, dx);
    // Octant index 0..7 starting at E=0, SE=1, S=2, SW=3, W=4, NW=5, N=6, NE=7
    const octant = Math.round((angle / (Math.PI / 4))) & 7;
    const octantToDir: Direction8[] = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
    return octantToDir[octant];
  }

  public get directionRowIndex(): number {
    return DIRECTIONS_8.indexOf(this.direction);
  }

  /** Trigger a one-shot action animation (interact or wave) */
  public triggerAction(action: 'interact' | 'wave'): void {
    this.state = action;
    this.frameIndex = 0;
    this.elapsed = 0;
  }

  /**
   * Updates direction, animation state, and frame timer.
   * Movement interrupts one-shot animations; otherwise one-shot animations
   * play to completion and return to 'idle'.
   */
  public update(dt: number, vx: number, vy: number, isSprinting: boolean): void {
    const isMoving = Math.abs(vx) > 0.05 || Math.abs(vy) > 0.05;

    if (isMoving) {
      this.direction = CharacterAnimator.vectorToDirection(vx, vy, this.direction);
      const nextState: AnimationState = isSprinting ? 'sprint' : 'walk';
      if (this.state !== nextState) {
        this.state = nextState;
        this.frameIndex = 0;
        this.elapsed = 0;
      }
    } else if (this.state === 'walk' || this.state === 'sprint') {
      this.state = 'idle';
      this.frameIndex = 0;
      this.elapsed = 0;
    }

    const meta = ANIMATION_META[this.state];
    const frameDuration = 1 / meta.fps;
    this.elapsed += dt;

    while (this.elapsed >= frameDuration) {
      this.elapsed -= frameDuration;
      if (this.frameIndex + 1 < meta.frames) {
        this.frameIndex++;
      } else if (meta.loop) {
        this.frameIndex = 0;
      } else {
        // One-shot animation finished -> return to idle
        this.state = 'idle';
        this.frameIndex = 0;
        this.elapsed = 0;
        break;
      }
    }
  }
}

