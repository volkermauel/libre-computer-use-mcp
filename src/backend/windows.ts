import { spawn } from "node:child_process";
import { defaultConfig, type ComputerUseConfig } from "../core/config.ts";
import { windowKey } from "../core/cache.ts";
import { SafetyPolicy } from "../core/policy.ts";
import type {
  AccessibilityState,
  ActivateWindowInput,
  AudioRecordingResult,
  BackendCapabilities,
  ClickElementInput,
  ClickInput,
  ComputerUseBackend,
  DragInput,
  GetWindowInput,
  GetWindowStateInput,
  LaunchAppInput,
  ListAppsApp,
  MoveInput,
  PasteInput,
  PerformSecondaryActionInput,
  PressKeyInput,
  ScrollInput,
  SelectTextInput,
  SetValueInput,
  StartAudioRecordingInput,
  TypeTextInput,
  WindowRef,
  WindowState,
  Screenshot,
} from "../core/types.ts";
import { ComputerUseError } from "../core/types.ts";
import {
  SW_RESTORE,
  SW_SHOW,
  enumWindows,
  getForegroundWindow,
  getVirtualScreen,
  getWindowRect,
  isDesktopLocked,
  isIconic,
  showWindow,
  bringWindowToTop,
  setForegroundWindow,
  type EnumeratedWindow,
} from "../windows/win32.ts";
import {
  mouseClick,
  mouseDrag,
  mouseMove,
  normalizeMouseButton,
  parseKeyChord,
  scroll as scrollInput,
  sendKeyChord,
  sendText,
  type MouseButtonNormalized,
} from "../windows/input.ts";
import {
  parseBridgeResponse,
  parseUiaTreeResult,
  runEncodedPowerShell,
  runUiaBridge,
  type UiaElementRecord,
} from "../windows/uia-bridge.ts";
import { captureWindow, mapScreenshotPoint } from "../windows/capture.ts";
import { OVERLAY_WINDOW_CLASS, WindowsOverlayManager } from "../windows/overlay.ts";
import { installGlobalEscapeMonitor } from "../windows/hooks.ts";
import { OverlayController, type OverlaySink } from "../overlay/state.ts";
import { renderCursorFrame, renderDisplayOverlayFrame, type CursorPose, type DisplayOverlayFrame } from "../overlay/renderer.ts";
import { buildCursorMotionPath, evaluateCursorPath, type CursorMotionPath } from "../motion/path.ts";

export function executableBasename(value: string): string {
  const cleaned = value.replace(/^process:/i, "").replace(/^["']|["']$/g, "");
  const normalized = cleaned.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  return (slash >= 0 ? normalized.slice(slash + 1) : normalized).toLowerCase();
}

export function shouldIncludeWindow(window: EnumeratedWindow): boolean {
  if (!window.visible) return false;
  if (window.bounds.w <= 0 || window.bounds.h <= 0) return false;
  if (window.title.trim().length === 0) return false;
  if (window.className === OVERLAY_WINDOW_CLASS) return false;
  return true;
}

export function filterWindows(windows: EnumeratedWindow[]): EnumeratedWindow[] {
  return windows.filter(shouldIncludeWindow);
}

export function windowToRef(window: EnumeratedWindow): WindowRef {
  return { app: window.app, id: window.id, title: window.title };
}

export function isLockedWindowApp(app: string, title?: string): boolean {
  const name = executableBasename(app);
  if (name === "lockapp.exe" || name === "logonui.exe") return true;
  const lowerTitle = (title ?? "").toLowerCase();
  if (lowerTitle.includes("windows security")) return true;
  return /\block\s*(screen|app)\b/.test(lowerTitle);
}

export function isLockedDesktopWindows(windows: EnumeratedWindow[]): boolean {
  return windows.some((window) => window.visible && isLockedWindowApp(window.app, window.title));
}

export function sameElementIdentity(
  expected: Pick<UiaElementRecord, "name" | "role">,
  fresh: Pick<UiaElementRecord, "name" | "role">,
): boolean {
  return expected.name === fresh.name && expected.role === fresh.role;
}

export function canUseElementInvokeFallback(
  button: MouseButtonNormalized,
  clickCount: number,
): boolean {
  return button === "left" && clickCount === 1;
}

export function elementCenterIsClickable(
  bounds: { x: number; y: number; width: number; height: number },
  windowRect: { x: number; y: number; w: number; h: number },
  virtualScreen: { x: number; y: number; width: number; height: number },
): boolean {
  if (bounds.width <= 0 || bounds.height <= 0) return false;
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const inWindow =
    cx >= windowRect.x &&
    cx <= windowRect.x + windowRect.w &&
    cy >= windowRect.y &&
    cy <= windowRect.y + windowRect.h;
  const inScreen =
    cx >= virtualScreen.x &&
    cx <= virtualScreen.x + virtualScreen.width &&
    cy >= virtualScreen.y &&
    cy <= virtualScreen.y + virtualScreen.height;
  return inWindow && inScreen;
}

export interface ObservationRect {
  width: number;
  height: number;
  originX: number;
  originY: number;
}

/** Converts window-relative coordinates into screen coordinates, rejecting out-of-bounds points. */
export function windowPointToScreen(
  rect: ObservationRect,
  x: number,
  y: number,
): { x: number; y: number } {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new ComputerUseError("invalid_params", "coordinates must be finite numbers");
  }
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
    throw new ComputerUseError(
      "bounds_changed",
      `point (${x}, ${y}) is outside the observed window bounds ${rect.width}x${rect.height}`,
    );
  }
  return { x: Math.round(rect.originX + x), y: Math.round(rect.originY + y) };
}

export interface WindowsBackendOptions {
  config?: Partial<ComputerUseConfig>;
  onPhysicalEscape?: () => void;
}

interface CachedScreenshot {
  screenshot: Screenshot;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  originX: number;
  originY: number;
}

interface WindowObservation {
  revision: number;
  hasTree: boolean;
  elements: Map<number, UiaElementRecord>;
  screenshots: Map<string, CachedScreenshot>;
}

const CLIPBOARD_SCRIPT = String.raw`$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
  $text = [Console]::In.ReadToEnd()
  Set-Clipboard -Value $text
  $response = @{ ok = $true; result = @{} }
  [Console]::Out.WriteLine(($response | ConvertTo-Json -Compress))
} catch {
  $message = [string]$_.Exception.Message
  $response = @{ ok = $false; error = @{ code = "internal"; message = $message } }
  [Console]::Out.WriteLine(($response | ConvertTo-Json -Compress))
}`;

function requireWindowsPlatform(): void {
  if (process.platform !== "win32") {
    throw new ComputerUseError("unsupported", "WindowsBackend is only available on Windows");
  }
}

function clickCountOrDefault(value: number | undefined): number {
  const count = value ?? 1;
  if (!Number.isFinite(count) || count < 1) {
    throw new ComputerUseError("invalid_params", "click_count must be >= 1");
  }
  return Math.round(count);
}

export class WindowsBackend implements ComputerUseBackend {
  readonly name = "windows";
  private readonly config: ComputerUseConfig;
  private readonly policy: SafetyPolicy;
  private readonly observations = new Map<string, WindowObservation>();
  private readonly onPhysicalEscape: (() => void) | undefined;
  private readonly overlayManager: WindowsOverlayManager | undefined;
  private readonly overlayController: OverlayController | undefined;
  private revisionCounter = 0;
  private escapeMonitorStop: (() => void) | undefined;
  private motionTimer: ReturnType<typeof setInterval> | null = null;
  private overlayTickTimer: ReturnType<typeof setInterval> | null = null;
  private motionPath: CursorMotionPath | null = null;
  private motionStartedAt = 0;
  private cursorRenderPose: Required<CursorPose> = {
    x: 0,
    y: 0,
    rotationDeg: 0,
    scale: 1,
    pressed: false,
    opacity: 1,
  };
  private overlayBanner = "Computer Use is active - Esc to cancel";
  private displayFrameCache: {
    width: number;
    height: number;
    bannerWidth: number;
    frame: DisplayOverlayFrame;
  } | null = null;

  constructor(configOrOptions: Partial<ComputerUseConfig> | WindowsBackendOptions = {}) {
    requireWindowsPlatform();
    const base = defaultConfig();
    const overrides: Partial<ComputerUseConfig> =
      "config" in configOrOptions && configOrOptions.config !== undefined
        ? configOrOptions.config
        : (configOrOptions as Partial<ComputerUseConfig>);
    this.onPhysicalEscape =
      "onPhysicalEscape" in configOrOptions ? configOrOptions.onPhysicalEscape : undefined;
    this.config = {
      ...base,
      ...overrides,
      blockedExecutables: overrides.blockedExecutables ?? base.blockedExecutables,
    };
    this.policy = new SafetyPolicy({ blockedExecutables: this.config.blockedExecutables });
    if (this.config.overlayEnabled) {
      this.overlayManager = new WindowsOverlayManager({
        cursorSize: 96,
        renderer: ({ virtualScreen }) => {
          const width = Math.max(1, virtualScreen.width);
          const height = Math.max(1, virtualScreen.height);
          const bannerWidth = Math.max(200, Math.min(width, 60 + this.overlayBanner.length * 7));
          if (
            !this.displayFrameCache ||
            this.displayFrameCache.width !== width ||
            this.displayFrameCache.height !== height ||
            this.displayFrameCache.bannerWidth !== bannerWidth
          ) {
            this.displayFrameCache = {
              width,
              height,
              bannerWidth,
              frame: renderDisplayOverlayFrame(width, height, { bannerWidth }),
            };
          }
          return {
            cursor: renderCursorFrame(this.cursorRenderPose, 96),
            display: this.displayFrameCache.frame,
          };
        },
      });
      const sink: OverlaySink = {
        showCursor: () => this.overlayManager?.show(),
        updateCursor: (pose) => {
          this.cursorRenderPose = {
            x: pose.x,
            y: pose.y,
            rotationDeg: pose.rotationDeg,
            scale: pose.scale,
            pressed: pose.pressed ?? false,
            opacity: pose.opacity ?? 1,
          };
          this.overlayManager?.updateCursor(pose.x, pose.y);
        },
        hideCursor: () => this.overlayManager?.hide(),
        showDisplay: () => this.overlayManager?.show(),
        hideDisplay: () => this.overlayManager?.hide(),
        setBanner: (text) => {
          this.overlayBanner = text;
          this.overlayManager?.render();
        },
      };
      this.overlayController = new OverlayController(sink, {
        idleTimeoutMs: this.config.idleCleanupMs,
      });
      this.overlayTickTimer = setInterval(() => {
        this.overlayController?.tick();
      }, 1000);
      const tickTimer = this.overlayTickTimer as { unref?: () => void };
      tickTimer.unref?.();
    }
    if (this.config.globalEscapeEnabled) {
      this.escapeMonitorStop = installGlobalEscapeMonitor(() => this.handlePhysicalEscape());
    }
  }

  private handlePhysicalEscape(): void {
    this.cancelOverlayMotion();
    this.overlayController?.endTurn();
    this.observations.clear();
    this.onPhysicalEscape?.();
  }

  private cancelOverlayMotion(): void {
    if (this.motionTimer !== null) {
      clearInterval(this.motionTimer);
      this.motionTimer = null;
    }
    this.motionPath = null;
  }

  private showOverlayAt(x: number, y: number): void {
    if (!this.overlayController || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const state = this.overlayController.getState();
    if (!state.cursorVisible) {
      this.overlayController.moveTo(x, y);
      return;
    }
    const start = { x: state.pose.x, y: state.pose.y };
    if (Math.hypot(x - start.x, y - start.y) < 0.5) {
      this.overlayController.moveTo(x, y);
      return;
    }
    this.overlayController.moveTo(start.x, start.y);
    this.cancelOverlayMotion();
    const path = buildCursorMotionPath(start, { x, y });
    this.motionPath = path;
    this.motionStartedAt = Date.now();
    this.motionTimer = setInterval(() => {
      if (!this.motionPath || !this.overlayController) return;
      const durationMs = Math.max(1, this.motionPath.duration * 1000);
      const progress = Math.min(1, (Date.now() - this.motionStartedAt) / durationMs);
      const pose = evaluateCursorPath(this.motionPath, progress);
      this.overlayController.updatePose({
        x: pose.x,
        y: pose.y,
        rotationDeg: pose.angleDeg,
        scale: pose.scale,
      });
      if (progress >= 1) {
        this.cancelOverlayMotion();
        this.overlayController.moveTo(x, y, { rotationDeg: pose.angleDeg, scale: 1 });
      }
    }, 16);
    const timer = this.motionTimer as { unref?: () => void };
    timer.unref?.();
  }

  capabilities(): BackendCapabilities {
    return {
      screenshots: true,
      accessibility: true,
      overlay: this.config.overlayEnabled,
      globalEscape: this.config.globalEscapeEnabled,
      audio: false,
      backgroundInput: false,
      window3: true,
    };
  }

  private nextRevision(): number {
    this.revisionCounter += 1;
    return this.revisionCounter;
  }

  private observation(window: WindowRef): WindowObservation {
    const key = windowKey(window);
    let state = this.observations.get(key);
    if (!state) {
      state = {
        revision: 0,
        hasTree: false,
        elements: new Map<number, UiaElementRecord>(),
        screenshots: new Map<string, CachedScreenshot>(),
      };
      this.observations.set(key, state);
    }
    return state;
  }

  private invalidate(window: WindowRef): void {
    const state = this.observation(window);
    state.revision = this.nextRevision();
    state.hasTree = false;
    state.elements.clear();
    state.screenshots.clear();
  }

  private assertDesktopUnlocked(): void {
    if (isDesktopLocked()) {
      throw new ComputerUseError("locked_desktop", "The Windows desktop is locked");
    }
    if (isLockedDesktopWindows(enumWindows())) {
      throw new ComputerUseError("locked_desktop", "The Windows desktop is locked or showing security UI");
    }
  }

  private resolveWindow(ref: WindowRef): EnumeratedWindow {
    if (!ref || !Number.isFinite(ref.id) || ref.id === 0) {
      throw new ComputerUseError("invalid_params", "window id must be a non-zero number");
    }
    const raw = enumWindows();
    const found = raw.find((window) => window.id === ref.id);
    if (!found || !shouldIncludeWindow(found)) {
      throw new ComputerUseError("window_not_found", `window id ${ref.id} was not found`);
    }
    if (ref.app && found.app.toLowerCase() !== ref.app.toLowerCase()) {
      throw new ComputerUseError("window_not_found", `window id ${ref.id} belongs to another app`);
    }
    if (isLockedWindowApp(found.app, found.title)) {
      throw new ComputerUseError("locked_desktop", "The Windows desktop is locked or showing security UI");
    }
    const outRef = windowToRef(found);
    this.policy.checkWindow(outRef);
    return found;
  }

  private resolveInteractiveWindow(ref: WindowRef): EnumeratedWindow {
    const window = this.resolveWindow(ref);
    this.assertDesktopUnlocked();
    return window;
  }

  private async ensureForeground(window: EnumeratedWindow): Promise<void> {
    if (isIconic(window.id)) {
      showWindow(window.id, SW_RESTORE);
    } else {
      showWindow(window.id, SW_SHOW);
    }
    bringWindowToTop(window.id);
    if (!setForegroundWindow(window.id)) {
      try {
        await runUiaBridge("activate", { windowId: window.id });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new ComputerUseError(
          "window_changed",
          `failed to bring window ${window.id} to the foreground: ${message}`,
        );
      }
    }
    await this.verifyForeground(window.id);
  }

  private async verifyForeground(windowId: number): Promise<void> {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      if (getForegroundWindow() === windowId) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new ComputerUseError(
      "window_changed",
      `window ${windowId} did not become the foreground window; refusing global input`,
    );
  }

  private cachedScreenshot(state: WindowObservation, screenshotId: string): CachedScreenshot {
    const cached = state.screenshots.get(screenshotId);
    if (!cached) {
      throw new ComputerUseError(
        "element_stale",
        `screenshot ${screenshotId} is not cached for this window; call get_window_state before using it`,
      );
    }
    return cached;
  }

  private resolveScreenPoint(
    window: EnumeratedWindow,
    state: WindowObservation,
    x: number,
    y: number,
    screenshotId: string | undefined,
  ): { x: number; y: number } {
    if (screenshotId !== undefined) {
      const cached = this.cachedScreenshot(state, screenshotId);
      const current = getWindowRect(window.id);
      if (
        current.x !== cached.originX ||
        current.y !== cached.originY ||
        current.w !== cached.sourceWidth ||
        current.h !== cached.sourceHeight
      ) {
        throw new ComputerUseError(
          "window_changed",
          "window bounds changed since the observation; call get_window_state before using this screenshot",
        );
      }
      return mapScreenshotPoint(
        {
          width: cached.width,
          height: cached.height,
          sourceWidth: cached.sourceWidth,
          sourceHeight: cached.sourceHeight,
          originX: cached.originX,
          originY: cached.originY,
        },
        x,
        y,
      );
    }
    const rect = getWindowRect(window.id);
    if (rect.w <= 0 || rect.h <= 0) {
      throw new ComputerUseError("window_changed", `window ${window.id} has no usable bounds`);
    }
    return windowPointToScreen({ width: rect.w, height: rect.h, originX: rect.x, originY: rect.y }, x, y);
  }

  private requireElement(state: WindowObservation, index: number): UiaElementRecord {
    if (!Number.isInteger(index) || index < 0) {
      throw new ComputerUseError("invalid_params", "element_index must be a non-negative integer");
    }
    if (!state.hasTree) {
      throw new ComputerUseError(
        "element_stale",
        "no accessibility observation for this window; call get_window_state first",
      );
    }
    const element = state.elements.get(index);
    if (!element) {
      throw new ComputerUseError(
        "element_not_found",
        `element index ${index} was not found in the latest observation`,
      );
    }
    return element;
  }

  private async clickElementByIndex(
    window: EnumeratedWindow,
    state: WindowObservation,
    index: number,
    button: MouseButtonNormalized,
    clickCount: number,
  ): Promise<void> {
    const element = this.requireElement(state, index);
    await this.ensureForeground(window);
    const freshTree = parseUiaTreeResult(
      await runUiaBridge("get_tree", {
        windowId: window.id,
        maxNodes: this.config.maxTreeNodes,
        maxDepth: this.config.maxTreeDepth,
      }),
    );
    const fresh = freshTree.elements.find((candidate) => candidate.index === index);
    if (!fresh || !sameElementIdentity(element, fresh)) {
      throw new ComputerUseError(
        "element_stale",
        `element index ${index} changed since observation; call get_window_state before clicking`,
      );
    }
    const bounds = fresh.bounds;
    const windowRect = getWindowRect(window.id);
    if (
      !bounds ||
      !elementCenterIsClickable(bounds, windowRect, getVirtualScreen())
    ) {
      if (!canUseElementInvokeFallback(button, clickCount)) {
        throw new ComputerUseError(
          "bounds_changed",
          `element index ${index} is not clickable with ${button} click_count=${clickCount}; call get_window_state and target a visible element`,
        );
      }
      await runUiaBridge("invoke", {
        windowId: window.id,
        index,
        expectedName: element.name,
        expectedRole: element.role,
      });
      return;
    }
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    this.showOverlayAt(x, y);
    mouseClick(x, y, { button, clickCount });
  }

  async listApps(): Promise<ListAppsApp[]> {
    const windows = await this.listWindows();
    const byApp = new Map<string, ListAppsApp>();
    for (const ref of windows) {
      const existing = byApp.get(ref.app);
      if (existing) {
        existing.windows.push(ref);
        existing.isRunning = true;
      } else {
        const displayName = executableBasename(ref.app) || ref.app;
        byApp.set(ref.app, {
          id: ref.app,
          displayName,
          isRunning: true,
          windows: [ref],
        });
      }
    }
    return [...byApp.values()];
  }

  async listWindows(): Promise<WindowRef[]> {
    return filterWindows(enumWindows()).map(windowToRef);
  }

  async getWindow(input: GetWindowInput): Promise<WindowRef> {
    const window = this.resolveWindow({ app: input.app ?? "", id: input.id });
    return windowToRef(window);
  }

  async launchApp(input: LaunchAppInput): Promise<void> {
    if (!input.app || input.app.trim().length === 0) {
      throw new ComputerUseError("invalid_params", "app must not be empty");
    }
    this.policy.checkLaunch(input.app);
    this.assertDesktopUnlocked();
    try {
      const proc = spawn(input.app, [], {
        stdio: "ignore",
        detached: true,
      });
      proc.unref();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ComputerUseError("internal", `failed to launch ${input.app}: ${message}`);
    }
  }

  async getWindowState(input: GetWindowStateInput): Promise<WindowState> {
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    const state = this.observation(ref);
    state.revision = this.nextRevision();
    state.hasTree = false;
    state.elements = new Map<number, UiaElementRecord>();
    state.screenshots = new Map<string, CachedScreenshot>();

    const rawTree = await runUiaBridge("get_tree", {
      windowId: window.id,
      maxNodes: this.config.maxTreeNodes,
      maxDepth: this.config.maxTreeDepth,
    });
    const parsed = parseUiaTreeResult(rawTree);
    state.hasTree = true;
    for (const element of parsed.elements) {
      state.elements.set(element.index, element);
    }

    const screenshots: Screenshot[] = [];
    if (input.include_screenshot !== false) {
      const capture = await captureWindow(window.id, { maxEdge: this.config.screenshotMaxEdge });
      const screenshot: Screenshot = {
        id: `shot-${window.id}-${state.revision}`,
        url: `data:image/png;base64,${capture.pngBase64}`,
        width: capture.width,
        height: capture.height,
        originX: capture.originX,
        originY: capture.originY,
        zIndex: capture.zIndex,
      };
      state.screenshots.set(screenshot.id, {
        screenshot,
        width: capture.width,
        height: capture.height,
        sourceWidth: capture.sourceWidth,
        sourceHeight: capture.sourceHeight,
        originX: capture.originX,
        originY: capture.originY,
      });
      screenshots.push(screenshot);
    }

    let accessibility: AccessibilityState | null = null;
    if (input.include_text === true) {
      accessibility = { tree: parsed.tree };
      if (parsed.focused_element !== undefined) accessibility.focused_element = parsed.focused_element;
      if (parsed.selected_text !== undefined) accessibility.selected_text = parsed.selected_text;
      if (parsed.document_text !== undefined) accessibility.document_text = parsed.document_text;
    }
    return { window: ref, screenshots, accessibility };
  }

  async click(input: ClickInput): Promise<void> {
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    const state = this.observation(ref);
    if (input.screenshotId !== undefined) this.cachedScreenshot(state, input.screenshotId);
    const count = clickCountOrDefault(input.click_count);
    if (input.element_index === undefined) {
      if (input.x === undefined || input.y === undefined) {
        throw new ComputerUseError("invalid_params", "click requires either element_index or x and y");
      }
      const point = this.resolveScreenPoint(window, state, input.x, input.y, input.screenshotId);
      await this.ensureForeground(window);
      this.showOverlayAt(point.x, point.y);
      mouseClick(point.x, point.y, { button: input.mouse_button, clickCount: count });
    } else {
      const button = normalizeMouseButton(input.mouse_button);
      await this.clickElementByIndex(window, state, input.element_index, button, count);
    }
    this.invalidate(ref);
  }

  async clickElement(input: ClickElementInput): Promise<void> {
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    const state = this.observation(ref);
    const button = normalizeMouseButton(input.mouse_button);
    const count = clickCountOrDefault(input.click_count);
    await this.clickElementByIndex(window, state, input.element_index, button, count);
    this.invalidate(ref);
  }

  async pressKey(input: PressKeyInput): Promise<void> {
    this.policy.checkKeyChord(input.key);
    parseKeyChord(input.key);
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    await this.ensureForeground(window);
    sendKeyChord(input.key);
    this.invalidate(ref);
  }

  async typeText(input: TypeTextInput): Promise<void> {
    if (typeof input.text !== "string") {
      throw new ComputerUseError("invalid_params", "text must be a string");
    }
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    await this.ensureForeground(window);
    sendText(input.text);
    this.invalidate(ref);
  }

  async scroll(input: ScrollInput): Promise<void> {
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    const state = this.observation(ref);
    const point = this.resolveScreenPoint(window, state, input.x, input.y, input.screenshotId);
    await this.ensureForeground(window);
    const wheelX = Math.abs(input.scrollX) >= 1 ? Math.round(input.scrollX / 100) * 120 : 0;
    const wheelY = Math.abs(input.scrollY) >= 1 ? -Math.round(input.scrollY / 100) * 120 : 0;
    this.showOverlayAt(point.x, point.y);
    scrollInput(point.x, point.y, wheelX, wheelY);
    this.invalidate(ref);
  }

  async drag(input: DragInput): Promise<void> {
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    const state = this.observation(ref);
    const from = this.resolveScreenPoint(window, state, input.from_x, input.from_y, input.screenshotId);
    const to = this.resolveScreenPoint(window, state, input.to_x, input.to_y, input.screenshotId);
    await this.ensureForeground(window);
    this.showOverlayAt(to.x, to.y);
    mouseDrag(from.x, from.y, to.x, to.y, { button: "left" });
    this.invalidate(ref);
  }

  async setValue(input: SetValueInput): Promise<void> {
    if (typeof input.value !== "string") {
      throw new ComputerUseError("invalid_params", "value must be a string");
    }
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    const state = this.observation(ref);
    const element = this.requireElement(state, input.element_index);
    await runUiaBridge("set_value", {
      windowId: window.id,
      index: input.element_index,
      value: input.value,
      expectedName: element.name,
      expectedRole: element.role,
    });
    this.invalidate(ref);
  }

  async performSecondaryAction(input: PerformSecondaryActionInput): Promise<void> {
    if (!input.action || input.action.trim().length === 0) {
      throw new ComputerUseError("invalid_params", "action must not be empty");
    }
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    const state = this.observation(ref);
    const element = this.requireElement(state, input.element_index);
    await runUiaBridge("perform_secondary_action", {
      windowId: window.id,
      index: input.element_index,
      action: input.action,
      expectedName: element.name,
      expectedRole: element.role,
    });
    this.invalidate(ref);
  }

  async activateWindow(input: ActivateWindowInput): Promise<void> {
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    await this.ensureForeground(window);
    this.invalidate(ref);
  }

  async move(input: MoveInput): Promise<void> {
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    const state = this.observation(ref);
    const point = this.resolveScreenPoint(window, state, input.x, input.y, input.screenshotId);
    this.showOverlayAt(point.x, point.y);
    mouseMove(point.x, point.y);
  }

  async paste(input: PasteInput): Promise<void> {
    if (typeof input.text !== "string") {
      throw new ComputerUseError("invalid_params", "text must be a string");
    }
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    await this.ensureForeground(window);
    const { stdout, stderr, exitCode } = await runEncodedPowerShell(CLIPBOARD_SCRIPT, input.text, {
      sta: true,
      timeoutMs: Math.max(this.config.requestTimeoutMs, 5_000),
    });
    try {
      parseBridgeResponse(stdout);
    } catch (error) {
      if (exitCode !== 0 && !stdout.trim()) {
        const detail = stderr.trim().slice(0, 2000);
        throw new ComputerUseError("internal", `clipboard bridge exited with ${exitCode}: ${detail}`);
      }
      throw error;
    }
    sendKeyChord("Control_L+v");
    this.invalidate(ref);
  }

  async selectText(input: SelectTextInput): Promise<void> {
    const window = this.resolveInteractiveWindow(input.window);
    const ref = windowToRef(window);
    const state = this.observation(ref);
    const from = this.resolveScreenPoint(window, state, input.x, input.y, input.screenshotId);
    const to = this.resolveScreenPoint(window, state, input.to_x, input.to_y, input.screenshotId);
    await this.ensureForeground(window);
    this.showOverlayAt(to.x, to.y);
    mouseDrag(from.x, from.y, to.x, to.y, { button: "left" });
    this.invalidate(ref);
  }

  async endTurn(): Promise<void> {
    this.cancelOverlayMotion();
    this.overlayController?.endTurn();
    this.observations.clear();
  }

  async startAudioRecording(_input: StartAudioRecordingInput): Promise<void> {
    throw new ComputerUseError("unsupported", "audio recording is not implemented on the Windows backend");
  }

  async stopAudioRecording(): Promise<AudioRecordingResult> {
    throw new ComputerUseError("unsupported", "audio recording is not implemented on the Windows backend");
  }

  async close(): Promise<void> {
    this.escapeMonitorStop?.();
    this.escapeMonitorStop = undefined;
    if (this.overlayTickTimer !== null) {
      clearInterval(this.overlayTickTimer);
      this.overlayTickTimer = null;
    }
    this.cancelOverlayMotion();
    this.overlayController?.dispose();
    this.overlayManager?.destroy();
    this.observations.clear();
  }
}

