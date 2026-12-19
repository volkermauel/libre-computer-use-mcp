import { describe, expect, test } from "bun:test";
import {
  renderCursorFrame,
  renderDisplayOverlayFrame,
  type CursorPose,
} from "../src/overlay/renderer.ts";
import {
  OverlayController,
  type OverlaySink,
} from "../src/overlay/state.ts";

function alphaCount(rgba: Uint8Array): number {
  let count = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 0) count++;
  }
  return count;
}

function pixelsEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function pixelAt(rgba: Uint8Array, width: number, x: number, y: number): number[] {
  const i = (y * width + x) * 4;
  return [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, rgba[i + 3]!];
}

const basePose: CursorPose = {
  x: 500,
  y: 400,
  rotationDeg: 0,
  scale: 1,
  pressed: false,
  opacity: 1,
};

describe("cursor frame renderer", () => {
  test("dimensions, hotspot, and nonzero alpha", () => {
    const frame = renderCursorFrame(basePose, 96);
    expect(frame.width).toBe(96);
    expect(frame.height).toBe(96);
    expect(frame.rgba.length).toBe(96 * 96 * 4);
    expect(frame.hotspotX).toBeGreaterThan(0);
    expect(frame.hotspotX).toBeLessThan(96);
    expect(frame.hotspotY).toBeGreaterThan(0);
    expect(frame.hotspotY).toBeLessThan(96);
    expect(alphaCount(frame.rgba)).toBeGreaterThan(500);
    // Arrow tip is at the hotspot and part of the arrow body is opaque.
    const tip = pixelAt(frame.rgba, 96, Math.floor(frame.hotspotX), Math.floor(frame.hotspotY));
    expect(tip[3]).toBeGreaterThan(0);
  });

  test("is deterministic and handles custom size", () => {
    const a = renderCursorFrame(basePose, 64);
    const b = renderCursorFrame(basePose, 64);
    expect(a.width).toBe(64);
    expect(a.rgba.length).toBe(64 * 64 * 4);
    expect(pixelsEqual(a.rgba, b.rgba)).toBe(true);
  });

  test("rotation and press change rendered pixels", () => {
    const neutral = renderCursorFrame(basePose, 96);
    const rotated = renderCursorFrame({ ...basePose, rotationDeg: 45 }, 96);
    const pressed = renderCursorFrame({ ...basePose, pressed: true }, 96);
    expect(pixelsEqual(neutral.rgba, rotated.rgba)).toBe(false);
    expect(pixelsEqual(neutral.rgba, pressed.rgba)).toBe(false);
    expect(alphaCount(pressed.rgba)).toBeGreaterThan(500);
  });

  test("opacity zero produces fully transparent output", () => {
    const frame = renderCursorFrame({ ...basePose, opacity: 0 }, 48);
    expect(alphaCount(frame.rgba)).toBe(0);
  });

  test("scale changes pixels and never yields NaN bytes", () => {
    const small = renderCursorFrame({ ...basePose, scale: 0.6 }, 96);
    const normal = renderCursorFrame(basePose, 96);
    expect(pixelsEqual(small.rgba, normal.rgba)).toBe(false);
    for (const byte of small.rgba) {
      expect(Number.isFinite(byte)).toBe(true);
    }
  });
});

describe("display overlay renderer", () => {
  test("dimensions, deterministic, nonzero alpha", () => {
    const a = renderDisplayOverlayFrame(320, 180);
    const b = renderDisplayOverlayFrame(320, 180);
    expect(a.width).toBe(320);
    expect(a.height).toBe(180);
    expect(a.rgba.length).toBe(320 * 180 * 4);
    expect(pixelsEqual(a.rgba, b.rgba)).toBe(true);
    expect(alphaCount(a.rgba)).toBeGreaterThan(100);
  });

  test("border corners have nonzero accent alpha", () => {
    const frame = renderDisplayOverlayFrame(320, 180);
    const corners = [
      pixelAt(frame.rgba, 320, 0, 0),
      pixelAt(frame.rgba, 320, 319, 0),
      pixelAt(frame.rgba, 320, 0, 179),
      pixelAt(frame.rgba, 320, 319, 179),
    ];
    for (const corner of corners) {
      expect(corner[3]).toBeGreaterThan(200);
      expect(corner[2]!).toBeGreaterThan(corner[0]!);
    }
    // Border is thin: the center of the frame stays transparent.
    const center = pixelAt(frame.rgba, 320, 160, 120);
    expect(center[3]).toBe(0);
  });

  test("top banner pill area is drawn", () => {
    const frame = renderDisplayOverlayFrame(320, 180);
    let bannerOpaque = 0;
    for (let y = 10; y < 44; y++) {
      for (let x = 20; x < 300; x++) {
        if (pixelAt(frame.rgba, 320, x, y)[3]! > 0) bannerOpaque++;
      }
    }
    expect(bannerOpaque).toBeGreaterThan(1000);
  });

  test("handles zero and tiny dimensions without throwing", () => {
    expect(renderDisplayOverlayFrame(0, 10).rgba.length).toBe(0);
    expect(renderDisplayOverlayFrame(10, 0).rgba.length).toBe(0);
    const tiny = renderDisplayOverlayFrame(2, 2);
    expect(tiny.rgba.length).toBe(16);
    expect(alphaCount(tiny.rgba)).toBeGreaterThan(0);
  });
});

class RecordingSink implements OverlaySink {
  events: string[] = [];
  poses: CursorPose[] = [];
  banners: string[] = [];
  showCursor(): void {
    this.events.push("showCursor");
  }
  updateCursor(pose: CursorPose): void {
    this.events.push("updateCursor");
    this.poses.push({ ...pose });
  }
  hideCursor(): void {
    this.events.push("hideCursor");
  }
  showDisplay(): void {
    this.events.push("showDisplay");
  }
  hideDisplay(): void {
    this.events.push("hideDisplay");
  }
  setBanner(text: string): void {
    this.events.push("setBanner");
    this.banners.push(text);
  }
}

describe("overlay controller lifecycle", () => {
  test("first move shows cursor/display and retarget moves reuse it", () => {
    const sink = new RecordingSink();
    let now = 1000;
    const controller = new OverlayController(sink, { now: () => now });

    expect(controller.getState().visible).toBe(false);
    controller.moveTo(10, 20);
    expect(sink.events).toEqual(["showCursor", "showDisplay", "setBanner", "updateCursor"]);
    expect(controller.getState().visible).toBe(true);
    expect(controller.getState().pose.x).toBe(10);
    expect(controller.getState().pose.y).toBe(20);
    expect(sink.banners[0]).toContain("Computer Use");

    now = 1100;
    controller.moveTo(50, 60);
    expect(sink.events.filter((e) => e === "showCursor").length).toBe(1);
    expect(sink.events.filter((e) => e === "showDisplay").length).toBe(1);
    expect(controller.getState().pose.x).toBe(50);
    expect(controller.getState().pose.y).toBe(60);
  });

  test("press, release, and pose updates drive the sink", () => {
    const sink = new RecordingSink();
    let now = 0;
    const controller = new OverlayController(sink, { now: () => now });
    controller.moveTo(5, 6);
    controller.press();
    expect(controller.getState().pressed).toBe(true);
    expect(sink.poses[sink.poses.length - 1]!.pressed).toBe(true);

    controller.updatePose({ rotationDeg: 15, scale: 1.05 });
    expect(controller.getState().pose.rotationDeg).toBe(15);
    expect(controller.getState().pose.scale).toBeCloseTo(1.05, 6);

    controller.release();
    expect(controller.getState().pressed).toBe(false);
    expect(sink.poses[sink.poses.length - 1]!.pressed).toBe(false);
  });

  test("idle holds then cleans up after 30 seconds; next move re-shows", () => {
    const sink = new RecordingSink();
    let now = 0;
    const controller = new OverlayController(sink, { now: () => now });
    controller.moveTo(100, 100);
    now = 29_999;
    expect(controller.tick()).toBe(false);
    expect(controller.getState().visible).toBe(true);

    now = 30_000;
    expect(controller.tick()).toBe(true);
    expect(controller.getState().visible).toBe(false);
    expect(controller.getState().idleCleanupCount).toBe(1);
    expect(sink.events).toContain("hideCursor");
    expect(sink.events).toContain("hideDisplay");

    now = 45_000;
    controller.moveTo(200, 200);
    expect(controller.getState().visible).toBe(true);
    expect(sink.events.filter((e) => e === "showCursor").length).toBe(2);
  });

  test("activity resets the idle timer and pressed holds cleanup", () => {
    const sink = new RecordingSink();
    let now = 0;
    const controller = new OverlayController(sink, { now: () => now });
    controller.moveTo(1, 2);
    now = 20_000;
    controller.press();
    now = 60_000;
    expect(controller.tick()).toBe(false);
    expect(controller.getState().visible).toBe(true);
    controller.release();
    now = 89_999;
    expect(controller.tick()).toBe(false);
    now = 90_000;
    expect(controller.tick()).toBe(true);
  });

  test("endTurn hides immediately", () => {
    const sink = new RecordingSink();
    let now = 0;
    const controller = new OverlayController(sink, { now: () => now });
    controller.moveTo(10, 10);
    controller.press();
    controller.endTurn();
    expect(controller.getState().visible).toBe(false);
    expect(controller.getState().pressed).toBe(false);
    expect(sink.events.slice(-3)).toEqual(["hideCursor", "setBanner", "hideDisplay"]);
    // Already hidden: repeated endTurn is a no-op on the sink.
    const before = sink.events.length;
    controller.endTurn();
    expect(sink.events.length).toBe(before);
  });

  test("singleton ownership is optional and keyed", () => {
    const sink = new RecordingSink();
    const first = OverlayController.acquireSingleton(sink, { key: "test-singleton" });
    expect(first).not.toBeNull();
    const second = OverlayController.acquireSingleton(sink, { key: "test-singleton" });
    expect(second).toBeNull();
    expect(OverlayController.releaseSingleton(first!, "test-singleton")).toBe(true);
    const third = OverlayController.acquireSingleton(sink, { key: "test-singleton" });
    expect(third).not.toBeNull();
    third!.dispose();
    // dispose releases ownership so a new controller can acquire.
    const fourth = OverlayController.acquireSingleton(sink, { key: "test-singleton" });
    expect(fourth).not.toBeNull();
    fourth!.dispose();
  });

  test("banner update while visible reaches the sink", () => {
    const sink = new RecordingSink();
    const controller = new OverlayController(sink, { now: () => 0 });
    controller.setBanner("before show");
    controller.moveTo(1, 1);
    expect(sink.banners[0]).toBe("before show");
    controller.setBanner("Computer Use is active - Esc to cancel");
    expect(sink.banners[sink.banners.length - 1]).toContain("Esc to cancel");
  });
});
