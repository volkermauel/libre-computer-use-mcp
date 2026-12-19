import type {
  AccessibilityState,
  AudioRecordingResult,
  BackendCapabilities,
  ComputerUseBackend,
  GetWindowInput,
  GetWindowStateInput,
  ListAppsApp,
  Screenshot,
  WindowRef,
  WindowState,
} from "../core/types.ts";
import { ComputerUseError } from "../core/types.ts";

export interface MockWindow extends WindowRef {
  bounds: { x: number; y: number; width: number; height: number };
  tree?: AccessibilityState;
  screenshot?: Omit<Screenshot, "id" | "url">;
}

/**
 * Deterministic in-memory backend used by MCP/integration tests and by Linux
 * development runs. It models the window2 semantics without touching a
 * real desktop.
 */
export class MockBackend implements ComputerUseBackend {
  readonly name = "mock";
  private windows = new Map<number, MockWindow>();
  private revision = 0;
  private audioActive = false;
  private turnEnded = false;

  constructor(seed?: MockWindow[]) {
    const defaults: MockWindow[] = seed ?? [
      {
        id: 1001,
        app: "C:\\Windows\\System32\\notepad.exe",
        title: "Untitled - Notepad",
        bounds: { x: 100, y: 100, width: 900, height: 600 },
        tree: {
          tree: "window \"Untitled - Notepad\"\n  edit \"Text editor\" [0]",
          focused_element: "edit \"Text editor\" [0]",
        },
        screenshot: { width: 900, height: 600, originX: 100, originY: 100, zIndex: 0 },
      },
    ];
    for (const window of defaults) this.windows.set(window.id, window);
  }

  capabilities(): BackendCapabilities {
    return {
      screenshots: true,
      accessibility: true,
      overlay: false,
      globalEscape: false,
      audio: true,
      backgroundInput: false,
      window3: true,
    };
  }

  private getWindowOrThrow(input: { id: number; app?: string }): MockWindow {
    const window = this.windows.get(input.id);
    if (!window) {
      throw new ComputerUseError("window_not_found", `window id ${input.id} was not found`);
    }
    if (input.app !== undefined && window.app !== input.app) {
      throw new ComputerUseError("window_not_found", `window id ${input.id} belongs to another app`);
    }
    return window;
  }

  async listApps(): Promise<ListAppsApp[]> {
    const byApp = new Map<string, ListAppsApp>();
    for (const window of this.windows.values()) {
      const existing = byApp.get(window.app);
      const ref: WindowRef = { app: window.app, id: window.id, title: window.title };
      if (existing) {
        existing.windows.push(ref);
        existing.isRunning = true;
      } else {
        byApp.set(window.app, {
          id: window.app,
          displayName: window.app.split("\\").pop() ?? window.app,
          isRunning: true,
          windows: [ref],
        });
      }
    }
    return [...byApp.values()];
  }

  async listWindows(): Promise<WindowRef[]> {
    return [...this.windows.values()].map((window) => ({
      app: window.app,
      id: window.id,
      title: window.title,
    }));
  }

  async getWindow(input: GetWindowInput): Promise<WindowRef> {
    const window = this.getWindowOrThrow(input);
    if (input.app !== undefined && window.app !== input.app) {
      throw new ComputerUseError("window_not_found", `window id ${input.id} belongs to another app`);
    }
    return { app: window.app, id: window.id, title: window.title };
  }

  async launchApp(): Promise<void> {
    this.revision += 1;
  }

  async getWindowState(input: GetWindowStateInput): Promise<WindowState> {
    const window = this.getWindowOrThrow(input.window);
    this.revision += 1;
    const includeScreenshot = input.include_screenshot ?? true;
    const includeText = input.include_text ?? false;
    const screenshots: Screenshot[] = [];
    if (includeScreenshot) {
      const spec = window.screenshot ?? { width: 1, height: 1, originX: 0, originY: 0, zIndex: 0 };
      const png = transparentPng(spec.width ?? 1, spec.height ?? 1);
      screenshots.push({
        id: `shot-${window.id}-${this.revision}`,
        url: `data:image/png;base64,${png}`,
        width: spec.width,
        height: spec.height,
        originX: spec.originX,
        originY: spec.originY,
        zIndex: spec.zIndex,
      });
    }
    return {
      window: { app: window.app, id: window.id, title: window.title },
      screenshots,
      accessibility: includeText ? (window.tree ?? null) : null,
    };
  }

  async click(input: { window: WindowRef; x?: number; y?: number; element_index?: number }): Promise<void> {
    this.getWindowOrThrow(input.window);
    if (input.element_index === undefined && (input.x === undefined || input.y === undefined)) {
      throw new ComputerUseError("invalid_params", "click requires either element_index or x/y");
    }
    this.revision += 1;
  }

  async clickElement(input: { window: WindowRef; element_index: number }): Promise<void> {
    this.getWindowOrThrow(input.window);
    this.revision += 1;
  }

  async pressKey(input: { window: WindowRef }): Promise<void> {
    this.getWindowOrThrow(input.window);
    this.revision += 1;
  }

  async typeText(input: { window: WindowRef }): Promise<void> {
    this.getWindowOrThrow(input.window);
    this.revision += 1;
  }

  async scroll(input: { window: WindowRef }): Promise<void> {
    this.getWindowOrThrow(input.window);
    this.revision += 1;
  }

  async drag(input: { window: WindowRef }): Promise<void> {
    this.getWindowOrThrow(input.window);
    this.revision += 1;
  }

  async setValue(input: { window: WindowRef }): Promise<void> {
    this.getWindowOrThrow(input.window);
    this.revision += 1;
  }

  async performSecondaryAction(input: { window: WindowRef }): Promise<void> {
    this.getWindowOrThrow(input.window);
    this.revision += 1;
  }

  async activateWindow(input: { window: WindowRef }): Promise<void> {
    this.getWindowOrThrow(input.window);
    this.revision += 1;
  }

  async move(input: { window: WindowRef }): Promise<void> {
    this.getWindowOrThrow(input.window);
    this.revision += 1;
  }

  async paste(input: { window: WindowRef }): Promise<void> {
    this.getWindowOrThrow(input.window);
    this.revision += 1;
  }

  async selectText(input: { window: WindowRef }): Promise<void> {
    this.getWindowOrThrow(input.window);
    this.revision += 1;
  }

  async endTurn(): Promise<void> {
    this.turnEnded = true;
  }

  async startAudioRecording(): Promise<void> {
    if (this.turnEnded) throw new ComputerUseError("turn_ended", "Computer Use turn has ended");
    this.audioActive = true;
  }

  async stopAudioRecording(): Promise<AudioRecordingResult> {
    if (!this.audioActive) throw new ComputerUseError("invalid_params", "no audio recording is active");
    this.audioActive = false;
    return { data_url: "data:audio/wav;base64,UklGRg==", mime_type: "audio/wav", duration_ms: 0 };
  }

  async close(): Promise<void> {}
}

/** Minimal valid 1x1/transparent PNG used when a mock window has no fixture screenshot. */
function transparentPng(width: number, height: number): string {
  // Only dimensions are asserted by tests; emit a tiny valid 1x1 PNG.
  const dims = width > 0 && height > 0 ? "mock" : "empty";
  void dims;
  return "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
}
