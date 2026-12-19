import type { JSCallback } from "bun:ffi";
import { ComputerUseError } from "../core/types.ts";
import {
  HWND_TOPMOST,
  SWP_NOACTIVATE,
  SWP_NOMOVE,
  SWP_NOSIZE,
  SWP_NOZORDER,
  SWP_SHOWWINDOW,
  SW_HIDE,
  SW_SHOWNOACTIVATE,
  WDA_EXCLUDEFROMCAPTURE,
  WS_EX_LAYERED,
  WS_EX_NOACTIVATE,
  WS_EX_TOOLWINDOW,
  WS_EX_TOPMOST,
  WS_EX_TRANSPARENT,
  WS_POPUP,
  createWindowExW,
  defWindowProc,
  destroyWindow,
  getCursorPos,
  getLastError,
  getModuleHandle,
  getVirtualScreen,
  loadFfi,
  registerClassW,
  setWindowDisplayAffinity,
  setWindowPos,
  setWindowPosInsertAfter,
  showWindow,
  updateLayeredWindowBitmap,
} from "./win32.ts";

export interface OverlayFrame {
  width: number;
  height: number;
  rgba: Uint8Array;
  hotspotX?: number;
  hotspotY?: number;
}

export interface VirtualScreen {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const OVERLAY_WINDOW_CLASS = "LibreComputerUseOverlayWindow";
const WNDPROC_ARGS = ["i64", "u32", "i64", "i64"] as const;

export function validateOverlayFrame(frame: OverlayFrame): void {
  if (!Number.isFinite(frame.width) || !Number.isFinite(frame.height)) {
    throw new ComputerUseError("invalid_params", "overlay frame dimensions must be finite");
  }
  const width = Math.round(frame.width);
  const height = Math.round(frame.height);
  if (width <= 0 || height <= 0) {
    throw new ComputerUseError("invalid_params", "overlay frame dimensions must be positive");
  }
  const expected = width * height * 4;
  if (frame.rgba.byteLength < expected) {
    throw new ComputerUseError(
      "invalid_params",
      `overlay frame rgba buffer is too small: ${frame.rgba.byteLength} < ${expected}`,
    );
  }
}

/** Converts straight RGBA pixels to premultiplied-alpha BGRA for UpdateLayeredWindow. */
export function rgbaToPremultipliedBgra(rgba: Uint8Array, width: number, height: number): Uint8Array {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new ComputerUseError("invalid_params", "overlay dimensions must be positive");
  }
  const w = Math.round(width);
  const h = Math.round(height);
  const pixelCount = w * h;
  if (rgba.byteLength < pixelCount * 4) {
    throw new ComputerUseError(
      "invalid_params",
      `overlay rgba buffer is too small: ${rgba.byteLength} < ${pixelCount * 4}`,
    );
  }
  const out = new Uint8Array(pixelCount * 4);
  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * 4;
    const r = rgba[offset] ?? 0;
    const g = rgba[offset + 1] ?? 0;
    const b = rgba[offset + 2] ?? 0;
    const a = rgba[offset + 3] ?? 0;
    out[offset] = Math.floor((b * a + 127) / 255);
    out[offset + 1] = Math.floor((g * a + 127) / 255);
    out[offset + 2] = Math.floor((r * a + 127) / 255);
    out[offset + 3] = a;
  }
  return out;
}

export function blankFrame(width: number, height: number): OverlayFrame {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  return { width: w, height: h, rgba: new Uint8Array(w * h * 4) };
}

export function normalizeVirtualScreen(rect: VirtualScreen): VirtualScreen {
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.max(0, Math.round(rect.width)),
    height: Math.max(0, Math.round(rect.height)),
  };
}

/** Union of monitor/work-area rectangles in virtual-screen coordinates. */
export function virtualScreenBounds(rects: VirtualScreen[]): VirtualScreen {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const raw of rects) {
    const rect = normalizeVirtualScreen(raw);
    if (rect.width <= 0 || rect.height <= 0) continue;
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function displayWindowBounds(screen: VirtualScreen): VirtualScreen {
  return normalizeVirtualScreen(screen);
}

export function clampPointToVirtualScreen(
  point: { x: number; y: number },
  screen: VirtualScreen,
): { x: number; y: number } {
  if (screen.width <= 0 || screen.height <= 0) return { x: Math.round(screen.x), y: Math.round(screen.y) };
  const minX = screen.x;
  const maxX = screen.x + screen.width - 1;
  const minY = screen.y;
  const maxY = screen.y + screen.height - 1;
  return {
    x: Math.min(maxX, Math.max(minX, point.x)),
    y: Math.min(maxY, Math.max(minY, point.y)),
  };
}

export function positionForHotspot(
  cursor: { x: number; y: number },
  width: number,
  height: number,
  hotspotX = 0,
  hotspotY = 0,
): { x: number; y: number; width: number; height: number } {
  return {
    x: Math.round(cursor.x - hotspotX),
    y: Math.round(cursor.y - hotspotY),
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  };
}

export interface OverlayWindowOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  clickThrough?: boolean;
  topmost?: boolean;
  excludeFromCapture?: boolean;
  title?: string;
}

let overlayClassRegistered = false;
let _overlayWndProc: JSCallback | undefined;

function requireWindows(): void {
  if (process.platform !== "win32") {
    throw new ComputerUseError("unsupported", "Windows overlay is only available on Windows");
  }
}

function ensureOverlayClass(): void {
  if (overlayClassRegistered) return;
  requireWindows();
  const ffi = loadFfi();
  const callback = new ffi.JSCallback(
    (hwnd: number | bigint, msg: number, wParam: number | bigint, lParam: number | bigint) => {
      return BigInt(defWindowProc(Number(hwnd), msg, wParam, lParam));
    },
    { args: [...WNDPROC_ARGS], returns: "i64" },
  );
  if (callback.ptr === null) {
    callback.close();
    throw new ComputerUseError("internal", "failed to allocate overlay window procedure");
  }
  const hInstance = getModuleHandle();
  const atom = registerClassW(OVERLAY_WINDOW_CLASS, callback.ptr, hInstance);
  if (atom === 0) {
    const error = getLastError();
    if (error !== 1410) {
      callback.close();
      throw new ComputerUseError("internal", `RegisterClassW failed with error ${error}`);
    }
  }
  _overlayWndProc = callback;
  overlayClassRegistered = true;
}

/** Layered, topmost, click-through overlay window updated via UpdateLayeredWindow. */
export class WindowsOverlayWindow {
  private hwnd = 0;
  private x: number;
  private y: number;
  private width: number;
  private height: number;
  private readonly clickThrough: boolean;
  private readonly topmost: boolean;
  private readonly excludeFromCapture: boolean;
  private readonly title: string;
  private frame: OverlayFrame | null = null;
  private bgraCache: {
    rgba: Uint8Array;
    width: number;
    height: number;
    bgra: Uint8Array;
  } | null = null;

  constructor(options: OverlayWindowOptions = {}) {
    this.x = Math.round(options.x ?? 0);
    this.y = Math.round(options.y ?? 0);
    this.width = Math.max(1, Math.round(options.width ?? 1));
    this.height = Math.max(1, Math.round(options.height ?? 1));
    this.clickThrough = options.clickThrough ?? true;
    this.topmost = options.topmost ?? true;
    this.excludeFromCapture = options.excludeFromCapture ?? false;
    this.title = options.title ?? "Libre Computer Use Overlay";
  }

  get handle(): number {
    return this.hwnd;
  }

  get bounds(): { x: number; y: number; width: number; height: number } {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  private ensureWindow(): void {
    if (this.hwnd !== 0) return;
    requireWindows();
    ensureOverlayClass();
    let exStyle = WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
    if (this.clickThrough) exStyle |= WS_EX_TRANSPARENT;
    if (this.topmost) exStyle |= WS_EX_TOPMOST;
    const hInstance = getModuleHandle();
    const hwnd = createWindowExW(
      exStyle,
      OVERLAY_WINDOW_CLASS,
      this.title,
      WS_POPUP,
      this.x,
      this.y,
      this.width,
      this.height,
      hInstance,
    );
    if (hwnd === 0) {
      throw new ComputerUseError("internal", "CreateWindowExW failed for overlay window");
    }
    this.hwnd = hwnd;
    if (this.excludeFromCapture) {
      setWindowDisplayAffinity(this.hwnd, WDA_EXCLUDEFROMCAPTURE);
    }
  }

  private applyFrame(frame: OverlayFrame): void {
    const width = Math.round(frame.width);
    const height = Math.round(frame.height);
    let bgra: Uint8Array;
    if (
      this.bgraCache &&
      this.bgraCache.rgba === frame.rgba &&
      this.bgraCache.width === width &&
      this.bgraCache.height === height
    ) {
      bgra = this.bgraCache.bgra;
    } else {
      bgra = rgbaToPremultipliedBgra(frame.rgba, width, height);
      this.bgraCache = { rgba: frame.rgba, width, height, bgra };
    }
    const ok = updateLayeredWindowBitmap(
      this.hwnd,
      this.x,
      this.y,
      width,
      height,
      bgra,
    );
    if (!ok) {
      throw new ComputerUseError("internal", "UpdateLayeredWindow failed");
    }
  }

  show(): void {
    this.ensureWindow();
    if (this.frame) {
      this.applyFrame(this.frame);
    } else {
      this.applyFrame(blankFrame(this.width, this.height));
    }
    if (this.excludeFromCapture) {
      setWindowDisplayAffinity(this.hwnd, WDA_EXCLUDEFROMCAPTURE);
    }
    showWindow(this.hwnd, SW_SHOWNOACTIVATE);
  }

  updateFrame(frame: OverlayFrame): void {
    validateOverlayFrame(frame);
    const normalized: OverlayFrame = {
      width: Math.round(frame.width),
      height: Math.round(frame.height),
      rgba: frame.rgba,
    };
    if (frame.hotspotX !== undefined) normalized.hotspotX = frame.hotspotX;
    if (frame.hotspotY !== undefined) normalized.hotspotY = frame.hotspotY;
    const unchanged =
      this.frame !== null &&
      this.frame.width === normalized.width &&
      this.frame.height === normalized.height &&
      this.frame.rgba === normalized.rgba;
    this.frame = normalized;
    this.width = normalized.width;
    this.height = normalized.height;
    if (this.hwnd !== 0 && !unchanged) {
      this.applyFrame(normalized);
    }
  }

  move(x: number, y: number): void {
    this.x = Math.round(x);
    this.y = Math.round(y);
    if (this.hwnd !== 0) {
      setWindowPos(this.hwnd, this.x, this.y, this.width, this.height, SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOSIZE);
    }
  }

  raise(): void {
    if (this.hwnd === 0) return;
    showWindow(this.hwnd, SW_SHOWNOACTIVATE);
    setWindowPosInsertAfter(
      this.hwnd,
      this.topmost ? HWND_TOPMOST : 0,
      this.x,
      this.y,
      this.width,
      this.height,
      SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
    );
  }

  hide(): void {
    if (this.hwnd !== 0) showWindow(this.hwnd, SW_HIDE);
  }

  destroy(): void {
    if (this.hwnd !== 0) {
      destroyWindow(this.hwnd);
      this.hwnd = 0;
    }
    this.frame = null;
    this.bgraCache = null;
  }
}

export interface OverlayRenderRequest {
  virtualScreen: VirtualScreen;
  cursor: { x: number; y: number };
}

export interface OverlayRenderResult {
  display?: OverlayFrame | null;
  cursor?: OverlayFrame | null;
}

export type OverlayRenderer = (request: OverlayRenderRequest) => OverlayRenderResult | null;

export interface OverlayManagerOptions {
  renderer?: OverlayRenderer;
  cursorSize?: number;
  includeDisplay?: boolean;
  hotspotX?: number;
  hotspotY?: number;
}

/** Owns the fullscreen display overlay and the cursor overlay. */
export class WindowsOverlayManager {
  private displayWindow: WindowsOverlayWindow | null = null;
  private cursorWindow: WindowsOverlayWindow | null = null;
  private cursor = { x: 0, y: 0 };
  private screen: VirtualScreen = { x: 0, y: 0, width: 0, height: 0 };
  private shown = false;
  private renderer: OverlayRenderer | undefined;

  constructor(private readonly options: OverlayManagerOptions = {}) {
    this.renderer = options.renderer;
  }

  setRenderer(renderer?: OverlayRenderer): void {
    this.renderer = renderer;
  }

  get cursorPosition(): { x: number; y: number } {
    return { x: this.cursor.x, y: this.cursor.y };
  }

  get virtualScreen(): VirtualScreen {
    return { ...this.screen };
  }

  private currentVirtualScreen(): VirtualScreen {
    requireWindows();
    const screen = getVirtualScreen();
    return {
      x: screen.x,
      y: screen.y,
      width: Math.max(1, screen.width),
      height: Math.max(1, screen.height),
    };
  }

  show(): void {
    requireWindows();
    if (this.shown) {
      this.raise();
      return;
    }
    this.screen = this.currentVirtualScreen();
    this.cursor = clampPointToVirtualScreen(getCursorPos(), this.screen);

    if (this.options.includeDisplay !== false) {
      const bounds = displayWindowBounds(this.screen);
      this.displayWindow = new WindowsOverlayWindow({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        clickThrough: true,
        topmost: true,
        excludeFromCapture: true,
        title: "Libre Computer Use Display Overlay",
      });
      this.displayWindow.show();
    }

    const size = Math.max(1, Math.round(this.options.cursorSize ?? 32));
    this.cursorWindow = new WindowsOverlayWindow({
      x: this.cursor.x,
      y: this.cursor.y,
      width: size,
      height: size,
      clickThrough: true,
      topmost: true,
      title: "Libre Computer Use Cursor Overlay",
    });
    this.cursorWindow.show();
    this.shown = true;
    this.render();
  }

  updateCursor(x: number, y: number): void {
    this.cursor = clampPointToVirtualScreen({ x, y }, this.screen);
    if (this.shown) this.render();
  }

  refreshCursorFromSystem(): void {
    requireWindows();
    const position = getCursorPos();
    this.updateCursor(position.x, position.y);
  }

  render(): void {
    if (!this.shown) return;
    const request: OverlayRenderRequest = {
      virtualScreen: { ...this.screen },
      cursor: { ...this.cursor },
    };
    const rendered = this.renderer ? this.renderer(request) : null;

    if (this.displayWindow) {
      const displayFrame = rendered?.display ?? blankFrame(this.screen.width, this.screen.height);
      this.displayWindow.updateFrame(displayFrame);
    }

    if (this.cursorWindow) {
      const defaultSize = Math.max(1, Math.round(this.options.cursorSize ?? 32));
      const cursorFrame = rendered?.cursor ?? blankFrame(defaultSize, defaultSize);
      const hotspotX =
        cursorFrame.hotspotX ?? this.options.hotspotX ?? Math.floor(cursorFrame.width / 2);
      const hotspotY =
        cursorFrame.hotspotY ?? this.options.hotspotY ?? Math.floor(cursorFrame.height / 2);
      const position = positionForHotspot(
        this.cursor,
        cursorFrame.width,
        cursorFrame.height,
        hotspotX,
        hotspotY,
      );
      this.cursorWindow.move(position.x, position.y);
      this.cursorWindow.updateFrame(cursorFrame);
    }
  }

  raise(): void {
    if (!this.shown) return;
    this.displayWindow?.raise();
    this.cursorWindow?.raise();
  }

  hide(): void {
    this.displayWindow?.hide();
    this.cursorWindow?.hide();
  }

  destroy(): void {
    this.displayWindow?.destroy();
    this.cursorWindow?.destroy();
    this.displayWindow = null;
    this.cursorWindow = null;
    this.shown = false;
  }
}
