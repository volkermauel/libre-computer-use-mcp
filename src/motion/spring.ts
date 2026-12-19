export interface Point {
  x: number;
  y: number;
}

export interface SpringOptions {
  /** Response time in seconds (omega = 2*pi / response). */
  response?: number;
  /** Damping fraction zeta. */
  zeta?: number;
  /** Sampling/integration step in seconds. */
  dt?: number;
  /** Hard cap on simulation duration in seconds. */
  maxDuration?: number;
  minResponse?: number;
  maxResponse?: number;
  stopProgress?: number;
  stopVelocity?: number;
  /** Optional heading change in radians, folded into the response plan. */
  headingChangeRad?: number;
}

export interface SpringSample {
  t: number;
  progress: number;
  velocity: number;
}

export interface SpringTrajectory {
  samples: SpringSample[];
  response: number;
  duration: number;
  stopped: boolean;
}

export const SPRING_DT = 1 / 60;
export const SPRING_ZETA = 0.9;
export const SPRING_MAX_RESPONSE = 2.2;
export const SPRING_MIN_RESPONSE = 0.05;
export const SPRING_MAX_DURATION = 5.0;
const TAU = Math.PI * 2;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

/**
 * Derive a spring response time from the geometry between start and end.
 * Longer moves (and larger heading changes) settle more slowly; the result is
 * always clamped to [minResponse, maxResponse] with maxResponse <= 2.2s.
 */
export function planResponse(start: Point, end: Point, options: SpringOptions = {}): number {
  const maxResponse = clamp(
    Math.min(finiteOr(options.maxResponse, SPRING_MAX_RESPONSE), SPRING_MAX_RESPONSE),
    SPRING_MIN_RESPONSE,
    SPRING_MAX_RESPONSE,
  );
  const minResponse = clamp(
    finiteOr(options.minResponse, SPRING_MIN_RESPONSE),
    SPRING_MIN_RESPONSE,
    maxResponse,
  );

  if (options.response !== undefined && Number.isFinite(options.response)) {
    return clamp(options.response, minResponse, maxResponse);
  }

  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);
  const heading = Math.abs(finiteOr(options.headingChangeRad, 0));
  // Smoothly rising response: ~0.3s for short hops, asymptote near 2.2s.
  const distanceResponse = 0.3 + 1.9 * (1 - Math.exp(-distance / 1200));
  const headingResponse = Math.min(0.4, heading * 0.25);
  return clamp(distanceResponse + headingResponse, minResponse, maxResponse);
}

/**
 * Integrate a second-order damped spring for cursor progress 0 -> 1.
 * Uses explicit Euler with internal sub-stepping for numerical stability while
 * emitting samples on the 1/60s grid. Stops when progress >= 0.999 and
 * |velocity| <= 0.01, or at the 5s cap.
 */
export function simulateSpring(start: Point, end: Point, options: SpringOptions = {}): SpringTrajectory {
  const dt = Math.max(1e-4, finiteOr(options.dt, SPRING_DT));
  const zeta = Math.max(0, finiteOr(options.zeta, SPRING_ZETA));
  const maxDuration = Math.max(dt, finiteOr(options.maxDuration, SPRING_MAX_DURATION));
  const stopProgress = finiteOr(options.stopProgress, 0.999);
  const stopVelocity = finiteOr(options.stopVelocity, 0.01);
  const response = planResponse(start, end, options);
  const omega = TAU / response;

  // Keep omega * h small enough for stable explicit Euler updates.
  const substeps = Math.max(
    1,
    Math.min(128, Math.ceil((omega * dt) / 0.2)),
  );
  const h = dt / substeps;

  let progress = 0;
  let velocity = 0;
  let t = 0;
  let stopped = false;

  const samples: SpringSample[] = [{ t: 0, progress: 0, velocity: 0 }];
  const maxSteps = Math.max(1, Math.ceil(maxDuration / dt));

  for (let step = 0; step < maxSteps; step++) {
    for (let inner = 0; inner < substeps; inner++) {
      const acceleration = omega * omega * (1 - progress) - 2 * zeta * omega * velocity;
      velocity += acceleration * h;
      progress += velocity * h;
      if (progress > 1) progress = 1;
      if (progress < 0) progress = 0;
    }
    t = Math.min(maxDuration, (step + 1) * dt);
    samples.push({ t, progress, velocity });

    const settled = progress >= stopProgress && Math.abs(velocity) <= stopVelocity;
    if (settled || t >= maxDuration - 1e-9) {
      stopped = settled;
      break;
    }
  }

  const last = samples[samples.length - 1]!;
  return {
    samples,
    response,
    duration: last.t,
    stopped,
  };
}
