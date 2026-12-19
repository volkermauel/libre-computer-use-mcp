import type { Point, SpringSample } from "./spring.ts";

export type { Point };

export interface CubicBezier {
  p0: Point;
  p1: Point;
  p2: Point;
  p3: Point;
}

export interface BuildBezierOptions {
  /** Cap the number of segments (1 or 2). Long trajectories use two. */
  maxSegments?: 1 | 2;
  /** Split the two segments at this fraction of the trajectory duration. */
  splitTimeFraction?: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** Evaluate a cubic Bezier segment at t in [0, 1]. */
export function evaluateBezierPoint(segment: CubicBezier, t: number): Point {
  const u = clamp01(t);
  const v = 1 - u;
  const b0 = v * v * v;
  const b1 = 3 * v * v * u;
  const b2 = 3 * v * u * u;
  const b3 = u * u * u;
  return {
    x: b0 * segment.p0.x + b1 * segment.p1.x + b2 * segment.p2.x + b3 * segment.p3.x,
    y: b0 * segment.p0.y + b1 * segment.p1.y + b2 * segment.p2.y + b3 * segment.p3.y,
  };
}

/** Derivative (tangent vector, unnormalized) of a cubic Bezier at t. */
export function evaluateBezierDerivative(segment: CubicBezier, t: number): Point {
  const u = clamp01(t);
  const v = 1 - u;
  const c0 = 3 * v * v;
  const c1 = 6 * v * u;
  const c2 = 3 * u * u;
  return {
    x:
      c0 * (segment.p1.x - segment.p0.x) +
      c1 * (segment.p2.x - segment.p1.x) +
      c2 * (segment.p3.x - segment.p2.x),
    y:
      c0 * (segment.p1.y - segment.p0.y) +
      c1 * (segment.p2.y - segment.p1.y) +
      c2 * (segment.p3.y - segment.p2.y),
  };
}

/** Tangent angle in degrees; falls back to the chord when the derivative is zero. */
export function evaluateBezierAngleDeg(
  segment: CubicBezier,
  t: number,
  fallbackAngleDeg = 0,
): number {
  const d = evaluateBezierDerivative(segment, t);
  let dx = d.x;
  let dy = d.y;
  if (Math.hypot(dx, dy) < 1e-9) {
    dx = segment.p3.x - segment.p0.x;
    dy = segment.p3.y - segment.p0.y;
  }
  if (Math.hypot(dx, dy) < 1e-9) return fallbackAngleDeg;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  return Number.isFinite(angle) ? angle : fallbackAngleDeg;
}

interface NormalizedSample {
  t: number;
  progress: number;
  velocity: number;
}

function normalizeSamples(samples: readonly SpringSample[]): NormalizedSample[] {
  if (samples.length === 0) {
    return [
      { t: 0, progress: 0, velocity: 0 },
      { t: 1, progress: 1, velocity: 0 },
    ];
  }
  const finalProgress = samples[samples.length - 1]!.progress;
  const scale = finalProgress > 1e-6 ? finalProgress : 1;
  return samples.map((sample, index) => {
    const last = index === samples.length - 1;
    const progress = last ? 1 : clamp01(sample.progress / scale);
    const velocity = (sample.velocity ?? 0) / scale;
    return { t: sample.t, progress, velocity };
  });
}

function hermiteSegment(
  start: Point,
  end: Point,
  samples: readonly NormalizedSample[],
  a: number,
  b: number,
  startSpan?: number,
  endSpan?: number,
): CubicBezier {
  const s0 = samples[a]!;
  const s1 = samples[b]!;
  const span = Math.max(1e-6, s1.t - s0.t);
  const span0 = startSpan ?? span;
  const span1 = endSpan ?? span;
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;

  const at = (progress: number): Point => lerpPoint(start, end, clamp01(progress));
  const p0 = a === 0 ? { x: start.x, y: start.y } : at(s0.progress);
  const p3 = b === samples.length - 1 ? { x: end.x, y: end.y } : at(s1.progress);

  const handle = (velocity: number, spanSeconds: number): Point => ({
    x: (deltaX * velocity * spanSeconds) / 3,
    y: (deltaY * velocity * spanSeconds) / 3,
  });
  const h0 = handle(s0.velocity, span0);
  const h1 = handle(s1.velocity, span1);

  return {
    p0,
    p1: { x: p0.x + h0.x, y: p0.y + h0.y },
    p2: { x: p3.x - h1.x, y: p3.y - h1.y },
    p3,
  };
}

/**
 * Build one or two cubic Bezier segments from a sampled spring trajectory.
 * Control handles come from endpoint velocities (Hermite -> Bezier), so
 * adjacent segments share the exact split point and a C1 tangent.
 */
export function buildCubicSegments(
  start: Point,
  end: Point,
  samples: readonly SpringSample[],
  options: BuildBezierOptions = {},
): CubicBezier[] {
  const normalized = normalizeSamples(samples);
  if (normalized.length === 1) {
    normalized.push({ t: normalized[0]!.t + 1, progress: 1, velocity: 0 });
  }

  const duration = normalized[normalized.length - 1]!.t - normalized[0]!.t;
  const allowTwo = options.maxSegments !== 1 && duration >= 0.45 && normalized.length >= 16;

  if (!allowTwo) {
    return [hermiteSegment(start, end, normalized, 0, normalized.length - 1)];
  }

  const t0 = normalized[0]!.t;
  const t1 = normalized[normalized.length - 1]!.t;
  const splitTime = t0 + (t1 - t0) * clamp01(options.splitTimeFraction ?? 0.5);
  let splitIndex = 1;
  let bestDelta = Infinity;
  for (let i = 1; i < normalized.length - 1; i++) {
    const delta = Math.abs(normalized[i]!.t - splitTime);
    if (delta < bestDelta) {
      bestDelta = delta;
      splitIndex = i;
    }
  }

  const boundarySpan = Math.max(1e-6, duration / 2);
  const first = hermiteSegment(
    start,
    end,
    normalized,
    0,
    splitIndex,
    undefined,
    boundarySpan,
  );
  const second = hermiteSegment(
    start,
    end,
    normalized,
    splitIndex,
    normalized.length - 1,
    boundarySpan,
    undefined,
  );
  const splitPoint = first.p3;
  second.p0 = { x: splitPoint.x, y: splitPoint.y };
  return [first, second];
}
