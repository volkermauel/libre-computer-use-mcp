import {
  buildCubicSegments,
  evaluateBezierAngleDeg,
  evaluateBezierPoint,
  type CubicBezier,
  type Point,
} from "./bezier.ts";
import {
  simulateSpring,
  type SpringOptions,
  type SpringTrajectory,
} from "./spring.ts";

export interface CursorMotionPathOptions extends SpringOptions {
  maxSegments?: 1 | 2;
  /** Maximum scale reduction at the middle of the move. */
  scaleDip?: number;
}

export interface CursorPathEvaluation {
  x: number;
  y: number;
  angleDeg: number;
  scale: number;
  segmentIndex: number;
}

export interface CursorMotionPath {
  start: Point;
  end: Point;
  segments: CubicBezier[];
  segmentCount: 1 | 2;
  duration: number;
  response: number;
  trajectory: SpringTrajectory;
  scaleDip: number;
  fallbackAngleDeg: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Build the cursor motion path (spring trajectory -> up to two cubics). */
export function buildCursorMotionPath(
  start: Point,
  end: Point,
  options: CursorMotionPathOptions = {},
): CursorMotionPath {
  const trajectory = simulateSpring(start, end, options);
  const segments = buildCubicSegments(start, end, trajectory.samples, {
    maxSegments: options.maxSegments,
  });
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const fallbackAngleDeg =
    Math.hypot(dx, dy) > 1e-9 ? (Math.atan2(dy, dx) * 180) / Math.PI : 0;
  const first = segments[0]!;
  const last = segments[segments.length - 1]!;
  // Guarantee exact endpoints even if the sampler stopped just shy of 1.
  first.p0 = { x: start.x, y: start.y };
  last.p3 = { x: end.x, y: end.y };

  return {
    start: { x: start.x, y: start.y },
    end: { x: end.x, y: end.y },
    segments,
    segmentCount: segments.length === 2 ? 2 : 1,
    duration: trajectory.duration,
    response: trajectory.response,
    trajectory,
    scaleDip: Math.max(0, options.scaleDip ?? 0.08),
    fallbackAngleDeg,
  };
}

/** Evaluate cursor pose at global progress in [0, 1]. */
export function evaluateCursorPath(path: CursorMotionPath, progress: number): CursorPathEvaluation {
  const t = clamp01(progress);
  let segmentIndex = 0;
  let localU = t;
  if (path.segments.length === 2) {
    if (t < 0.5) {
      segmentIndex = 0;
      localU = t * 2;
    } else {
      segmentIndex = 1;
      localU = (t - 0.5) * 2;
    }
  }
  const segment = path.segments[segmentIndex] ?? path.segments[0]!;
  const point = evaluateBezierPoint(segment, localU);
  const angleDeg = evaluateBezierAngleDeg(segment, localU, path.fallbackAngleDeg);
  const dip = path.scaleDip * Math.sin(Math.PI * t);
  const scale = Math.max(0.01, 1 - dip);

  return {
    x: point.x,
    y: point.y,
    angleDeg: Number.isFinite(angleDeg) ? angleDeg : path.fallbackAngleDeg,
    scale: Number.isFinite(scale) ? scale : 1,
    segmentIndex,
  };
}
