import type { CursorPose } from "./renderer.ts";

export interface OverlaySink {
  showCursor(): void;
  updateCursor(pose: CursorPose): void;
  hideCursor(): void;
  showDisplay(): void;
  hideDisplay(): void;
  setBanner(text: string): void;
}

export interface OverlayControllerOptions {
  /** Idle cleanup timeout in milliseconds (default 30s). */
  idleTimeoutMs?: number;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
  /** Banner text for the display overlay. */
  banner?: string;
  /** Whether the display overlay should be shown with the cursor. */
  showDisplay?: boolean;
}

export interface OverlayState {
  cursorVisible: boolean;
  displayVisible: boolean;
  visible: boolean;
  pose: Required<CursorPose>;
  pressed: boolean;
  banner: string;
  lastActivityAt: number;
  nextCleanupAt: number | null;
  turnActive: boolean;
  idleCleanupCount: number;
  disposed: boolean;
}

export interface MoveOptions {
  rotationDeg?: number;
  scale?: number;
  opacity?: number;
}

const DEFAULT_BANNER = "Computer Use is active - Esc to cancel";

/**
 * Models the overlay lifecycle: first action shows cursor/display,
 * moves retarget, press/release updates the cursor, idle holds for 30s then
 * cleans up, and endTurn hides immediately.
 */
export class OverlayController {
  private readonly sink: OverlaySink;
  private readonly now: () => number;
  private readonly idleTimeoutMs: number;
  private readonly displayEnabled: boolean;
  private banner: string;
  private pose: Required<CursorPose>;
  private cursorVisible = false;
  private displayVisible = false;
  private turnActive = false;
  private lastActivityAt: number;
  private idleCleanupCount = 0;
  private disposed = false;
  private singletonKey: string | null = null;

  constructor(sink: OverlaySink, options: OverlayControllerOptions = {}) {
    this.sink = sink;
    this.now = options.now ?? Date.now;
    this.idleTimeoutMs = Math.max(0, options.idleTimeoutMs ?? 30_000);
    this.displayEnabled = options.showDisplay ?? true;
    this.banner = options.banner ?? DEFAULT_BANNER;
    this.pose = {
      x: 0,
      y: 0,
      rotationDeg: 0,
      scale: 1,
      pressed: false,
      opacity: 1,
    };
    this.lastActivityAt = this.now();
  }

  private touch(): void {
    this.lastActivityAt = this.now();
  }

  private ensureVisible(): void {
    if (this.disposed) return;
    if (!this.cursorVisible) {
      this.sink.showCursor();
      this.cursorVisible = true;
    }
    if (this.displayEnabled && !this.displayVisible) {
      this.sink.showDisplay();
      this.sink.setBanner(this.banner);
      this.displayVisible = true;
    }
  }

  private pushPose(): void {
    this.sink.updateCursor({
      x: this.pose.x,
      y: this.pose.y,
      rotationDeg: this.pose.rotationDeg,
      scale: this.pose.scale,
      pressed: this.pose.pressed,
      opacity: this.pose.opacity,
    });
  }

  /** Move/retarget the cursor; also the first action that shows the overlay. */
  moveTo(x: number, y: number, options: MoveOptions = {}): void {
    if (this.disposed) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new RangeError("cursor coordinates must be finite");
    }
    this.ensureVisible();
    this.turnActive = true;
    this.pose = {
      ...this.pose,
      x,
      y,
      rotationDeg: Number.isFinite(options.rotationDeg) ? options.rotationDeg! : 0,
      scale: Number.isFinite(options.scale) && options.scale! > 0 ? options.scale! : 1,
      opacity: Number.isFinite(options.opacity) ? options.opacity! : 1,
    };
    this.pushPose();
    this.touch();
  }

  /** Update pose fields without extending the idle timer (animation frames). */
  updatePose(partial: Partial<CursorPose>): void {
    if (this.disposed) return;
    if (!this.cursorVisible) return;
    this.pose = {
      ...this.pose,
      ...partial,
      x: Number.isFinite(partial.x) ? partial.x! : this.pose.x,
      y: Number.isFinite(partial.y) ? partial.y! : this.pose.y,
      rotationDeg: Number.isFinite(partial.rotationDeg)
        ? partial.rotationDeg!
        : this.pose.rotationDeg,
      scale: Number.isFinite(partial.scale) && partial.scale! > 0
        ? partial.scale!
        : this.pose.scale,
      opacity: Number.isFinite(partial.opacity) ? partial.opacity! : this.pose.opacity,
      pressed: partial.pressed ?? this.pose.pressed,
    };
    this.pushPose();
  }

  press(): void {
    if (this.disposed) return;
    this.ensureVisible();
    this.turnActive = true;
    this.pose = { ...this.pose, pressed: true };
    this.pushPose();
    this.touch();
  }

  release(): void {
    if (this.disposed) return;
    if (!this.pose.pressed) return;
    this.pose = { ...this.pose, pressed: false };
    if (this.cursorVisible) this.pushPose();
    this.touch();
  }

  setPressed(pressed: boolean): void {
    if (pressed) {
      this.press();
    } else {
      this.release();
    }
  }

  setBanner(text: string): void {
    if (this.disposed) return;
    this.banner = text;
    if (this.displayVisible) this.sink.setBanner(text);
  }

  /** Idle cleanup: hide after 30s without activity (while not pressed). */
  tick(now = this.now()): boolean {
    if (this.disposed) return false;
    const visible = this.cursorVisible || this.displayVisible;
    if (!visible || this.pose.pressed) return false;
    if (now - this.lastActivityAt < this.idleTimeoutMs) return false;
    this.hideOverlays(false);
    this.turnActive = false;
    this.idleCleanupCount += 1;
    return true;
  }

  private hideOverlays(clearBanner: boolean): void {
    if (this.cursorVisible) {
      this.sink.hideCursor();
      this.cursorVisible = false;
    }
    if (this.displayVisible) {
      if (clearBanner) this.sink.setBanner("");
      this.sink.hideDisplay();
      this.displayVisible = false;
    }
    if (this.pose.pressed) {
      this.pose = { ...this.pose, pressed: false };
      if (this.cursorVisible) this.pushPose();
    }
  }

  /** Immediate teardown of the current turn's overlay. */
  endTurn(): void {
    if (this.disposed) return;
    const wasVisible = this.cursorVisible || this.displayVisible;
    this.hideOverlays(true);
    if (wasVisible) {
      this.pose = { ...this.pose, pressed: false, rotationDeg: 0, scale: 1 };
    }
    this.turnActive = false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.endTurn();
    this.disposed = true;
    if (this.singletonKey && singletonOwners.get(this.singletonKey) === this) {
      singletonOwners.delete(this.singletonKey);
    }
    this.singletonKey = null;
  }

  getState(): OverlayState {
    const cursorVisible = this.cursorVisible;
    const displayVisible = this.displayVisible;
    const visible = cursorVisible || displayVisible;
    const nextCleanupAt =
      visible && !this.pose.pressed ? this.lastActivityAt + this.idleTimeoutMs : null;
    return {
      cursorVisible,
      displayVisible,
      visible,
      pose: { ...this.pose },
      pressed: this.pose.pressed,
      banner: this.banner,
      lastActivityAt: this.lastActivityAt,
      nextCleanupAt,
      turnActive: this.turnActive,
      idleCleanupCount: this.idleCleanupCount,
      disposed: this.disposed,
    };
  }

  /** Optional process-wide singleton ownership, keyed like the Win32 mutex. */
  static acquireSingleton(
    sink: OverlaySink,
    options: OverlayControllerOptions & { key?: string } = {},
  ): OverlayController | null {
    const key = options.key ?? "default";
    if (singletonOwners.has(key)) return null;
    const controller = new OverlayController(sink, options);
    controller.singletonKey = key;
    singletonOwners.set(key, controller);
    return controller;
  }

  static releaseSingleton(controller: OverlayController, key = "default"): boolean {
    if (singletonOwners.get(key) !== controller) return false;
    singletonOwners.delete(key);
    controller.singletonKey = null;
    return true;
  }
}

const singletonOwners = new Map<string, OverlayController>();
