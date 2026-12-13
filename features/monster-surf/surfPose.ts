import type { SurfActivePhase, SurfPhase } from './types';

/** Pose labels retain the order of the reference sheets for visual comparisons. */
export const SURF_POSE_INDEX = {
  straight: 0, left: 1, right: 2, celebrate: 3, hurt: 4, fall: 5,
} as const;
export type SurfPose = keyof typeof SURF_POSE_INDEX;

/** Smooth the rider’s heading without changing the board’s physical velocity. */
export function smoothSurfHeading(previous: number, velocity: number, deltaMs: number): number {
  if (!Number.isFinite(velocity)) return previous;
  if (!Number.isFinite(previous)) return velocity;
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) return previous;
  return previous + (velocity - previous) * (1 - Math.exp(-Math.min(deltaMs, 200) / 90));
}

/** Separate entry and exit thresholds keep the reported carve direction stable. */
export function chooseSurfPose(
  phase: SurfPhase | SurfActivePhase | null,
  heading: number,
  previous: SurfPose = 'straight',
): SurfPose {
  if (phase === 'sinking' || phase === 'over') return 'fall';
  if (phase === 'hurt') return 'hurt';
  if (phase === 'cleared') return 'celebrate';
  if (phase === 'ready' || phase === 'paused' || phase === null) return 'straight';
  if (heading < -38 || (previous === 'left' && heading < -16)) return 'left';
  if (heading > 38 || (previous === 'right' && heading > 16)) return 'right';
  return 'straight';
}
