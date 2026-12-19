import { describe, expect, test } from "bun:test";
import {
  buildCubicSegments,
  evaluateBezierAngleDeg,
  evaluateBezierDerivative,
  evaluateBezierPoint,
} from "../src/motion/bezier.ts";
import {
  buildCursorMotionPath,
  evaluateCursorPath,
} from "../src/motion/path.ts";
import {
  planResponse,
  simulateSpring,
  SPRING_MAX_DURATION,
  SPRING_MAX_RESPONSE,
  SPRING_MIN_RESPONSE,
  SPRING_ZETA,
} from "../src/motion/spring.ts";

const start = { x: 100, y: 200 };
const end = { x: 900, y: 700 };

describe("spring motion", () => {
  test("response is clamped from geometry", () => {
    const shortMove = planResponse({ x: 0, y: 0 }, { x: 1, y: 0 });
    const hugeMove = planResponse({ x: 0, y: 0 }, { x: 100_000, y: 0 });
    expect(shortMove).toBeGreaterThanOrEqual(SPRING_MIN_RESPONSE);
    expect(hugeMove).toBeLessThanOrEqual(SPRING_MAX_RESPONSE);
    expect(planResponse(start, end)).toBeGreaterThanOrEqual(SPRING_MIN_RESPONSE);
    expect(planResponse(start, end)).toBeLessThanOrEqual(SPRING_MAX_RESPONSE);
  });

  test("simulates 0 -> 1 with dt 1/60 and stops by 5 seconds", () => {
    const trajectory = simulateSpring(start, end);
    expect(trajectory.samples.length).toBeGreaterThan(2);
    expect(trajectory.samples[0]).toEqual({ t: 0, progress: 0, velocity: 0 });
    expect(trajectory.duration).toBeLessThanOrEqual(SPRING_MAX_DURATION + 1e-9);
    expect(trajectory.duration).toBeGreaterThan(0);
    const last = trajectory.samples[trajectory.samples.length - 1]!;
    expect(trajectory.stopped || trajectory.duration === SPRING_MAX_DURATION).toBe(true);
    if (trajectory.stopped) {
      expect(last.progress).toBeGreaterThanOrEqual(0.999);
      expect(Math.abs(last.velocity)).toBeLessThanOrEqual(0.01 + 1e-6);
    }
    // Samples sit on the 1/60s grid.
    for (let i = 1; i < trajectory.samples.length; i++) {
      const delta = trajectory.samples[i]!.t - trajectory.samples[i - 1]!.t;
      expect(delta).toBeCloseTo(1 / 60, 6);
    }
  });

  test("progress and velocity are finite and monotonic", () => {
    for (const target of [
      { x: 101, y: 200 },
      { x: 2000, y: 1500 },
      { x: 100, y: 200 },
    ]) {
      const trajectory = simulateSpring(start, target);
      let previous = -Infinity;
      for (const sample of trajectory.samples) {
        expect(Number.isFinite(sample.t)).toBe(true);
        expect(Number.isFinite(sample.progress)).toBe(true);
        expect(Number.isFinite(sample.velocity)).toBe(true);
        expect(sample.progress).toBeGreaterThanOrEqual(0);
        expect(sample.progress).toBeLessThanOrEqual(1);
        expect(sample.progress).toBeGreaterThanOrEqual(previous);
        previous = sample.progress;
      }
    }
  });

  test("zeta 0.9 is near critically damped and settles stably", () => {
    const trajectory = simulateSpring(start, end);
    expect(SPRING_ZETA).toBeCloseTo(0.9, 10);
    expect(trajectory.response).toBeLessThanOrEqual(SPRING_MAX_RESPONSE);
    // No explosion from explicit Euler even for a tiny response.
    const fast = simulateSpring(start, end, { response: 0.05 });
    expect(fast.response).toBeCloseTo(SPRING_MIN_RESPONSE, 10);
    for (const sample of fast.samples) {
      expect(Number.isFinite(sample.progress)).toBe(true);
      expect(sample.progress).toBeLessThanOrEqual(1);
    }
  });
});

describe("bezier path", () => {
  test("builds one or two cubic segments with exact endpoints and continuity", () => {
    for (const target of [
      { x: 150, y: 210 },
      { x: 4000, y: 3000 },
    ]) {
      const path = buildCursorMotionPath(start, target);
      expect([1, 2]).toContain(path.segmentCount);
      expect(path.segments.length).toBe(path.segmentCount);
      expect(path.segmentCount === 2 || path.segmentCount === 1).toBe(true);

      const first = path.segments[0]!;
      const last = path.segments[path.segments.length - 1]!;
      expect(first.p0).toEqual(start);
      expect(last.p3).toEqual(target);

      if (path.segments.length === 2) {
        const left = path.segments[0]!;
        const right = path.segments[1]!;
        expect(right.p0.x).toBe(left.p3.x);
        expect(right.p0.y).toBe(left.p3.y);
        const tangentLeft = evaluateBezierDerivative(left, 1);
        const tangentRight = evaluateBezierDerivative(right, 0);
        expect(tangentRight.x).toBeCloseTo(tangentLeft.x, 6);
        expect(tangentRight.y).toBeCloseTo(tangentLeft.y, 6);
      }
    }
  });

  test("evaluates endpoints, finite rotation, scale dip, and segment switches", () => {
    const target = { x: 4000, y: 3000 };
    const path = buildCursorMotionPath(start, target);
    expect(path.segmentCount).toBe(2);

    const atStart = evaluateCursorPath(path, 0);
    const atEnd = evaluateCursorPath(path, 1);
    expect(atStart.x).toBe(start.x);
    expect(atStart.y).toBe(start.y);
    expect(atEnd.x).toBe(target.x);
    expect(atEnd.y).toBe(target.y);
    expect(atStart.segmentIndex).toBe(0);
    expect(atEnd.segmentIndex).toBe(1);
    expect(atStart.scale).toBeCloseTo(1, 6);
    expect(atEnd.scale).toBeCloseTo(1, 6);

    const mid = evaluateCursorPath(path, 0.5);
    expect(mid.scale).toBeLessThan(1);
    expect(mid.segmentIndex).toBe(1);

    let previousProjection = -Infinity;
    const dx = target.x - start.x;
    const dy = target.y - start.y;
    const length = Math.hypot(dx, dy);
    for (let i = 0; i <= 40; i++) {
      const progress = i / 40;
      const pose = evaluateCursorPath(path, progress);
      expect(Number.isFinite(pose.x)).toBe(true);
      expect(Number.isFinite(pose.y)).toBe(true);
      expect(Number.isFinite(pose.angleDeg)).toBe(true);
      expect(Number.isFinite(pose.scale)).toBe(true);
      expect(pose.segmentIndex === 0 || pose.segmentIndex === 1).toBe(true);
      expect(pose.scale).toBeGreaterThan(0.85);
      expect(pose.scale).toBeLessThanOrEqual(1 + 1e-9);
      const projection = ((pose.x - start.x) * dx + (pose.y - start.y) * dy) / length;
      expect(projection).toBeGreaterThanOrEqual(previousProjection - 1e-6);
      previousProjection = projection;
    }
  });

  test("handles zero-distance moves without NaN", () => {
    const path = buildCursorMotionPath(start, start);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const pose = evaluateCursorPath(path, t);
      expect(pose.x).toBe(start.x);
      expect(pose.y).toBe(start.y);
      expect(Number.isFinite(pose.angleDeg)).toBe(true);
      expect(Number.isFinite(pose.scale)).toBe(true);
    }
  });

  test("direct bezier utilities evaluate line segments accurately", () => {
    const segment = {
      p0: { x: 0, y: 0 },
      p1: { x: 10, y: 10 },
      p2: { x: 20, y: 10 },
      p3: { x: 30, y: 0 },
    };
    expect(evaluateBezierPoint(segment, 0)).toEqual({ x: 0, y: 0 });
    expect(evaluateBezierPoint(segment, 1)).toEqual({ x: 30, y: 0 });
    const mid = evaluateBezierPoint(segment, 0.5);
    expect(mid.x).toBeCloseTo(15, 6);
    expect(mid.y).toBeCloseTo(7.5, 6);
    const derivative = evaluateBezierDerivative(segment, 0.5);
    expect(derivative.x).toBeCloseTo(30, 6);
    expect(derivative.y).toBeCloseTo(0, 6);
    expect(Number.isFinite(evaluateBezierAngleDeg(segment, 0.5))).toBe(true);

    const degenerate = buildCubicSegments(start, start, [{ t: 0, progress: 0, velocity: 0 }]);
    expect(degenerate.length).toBe(1);
    expect(evaluateBezierPoint(degenerate[0]!, 0.5)).toEqual(start);
  });
});
