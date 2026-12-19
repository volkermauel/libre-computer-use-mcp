import type { Screenshot, WindowRef } from "./types.ts";
import { ComputerUseError } from "./types.ts";

export function windowKey(window: Pick<WindowRef, "app" | "id">): string {
  return `${window.app}\u0000${window.id}`;
}

interface CachedScreenshot {
  window: WindowRef;
  screenshot: Screenshot;
  createdAt: number;
}

export interface ScreenshotCacheOptions {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => number;
}

/**
 * Screenshot IDs are only valid for the observation that produced them and
 * only for the window they came from. The cache enforces both rules.
 */
export class ScreenshotCache {
  private readonly entries = new Map<string, CachedScreenshot>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: ScreenshotCacheOptions = {}) {
    this.maxEntries = options.maxEntries ?? 512;
    this.ttlMs = options.ttlMs ?? 300_000;
    this.now = options.now ?? Date.now;
  }

  put(window: WindowRef, screenshots: Screenshot[]): void {
    this.prune();
    // A new observation replaces all prior handles for this window.
    this.deleteWindow(window);
    for (const screenshot of screenshots) {
      const key = `${windowKey(window)}\u0000${screenshot.id}`;
      this.entries.delete(key);
      this.entries.set(key, { window: { ...window }, screenshot, createdAt: this.now() });
    }
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get(window: WindowRef, screenshotId: string): Screenshot {
    this.prune();
    const entry = this.entries.get(`${windowKey(window)}\u0000${screenshotId}`);
    if (!entry) {
      throw new ComputerUseError(
        "element_stale",
        `screenshot ${screenshotId} is not cached for this window; call get_window_state before using it`,
      );
    }
    if (entry.window.app !== window.app || entry.window.id !== window.id) {
      throw new ComputerUseError("element_stale", `screenshot ${screenshotId} belongs to another window`);
    }
    return entry.screenshot;
  }

  has(window: WindowRef, screenshotId: string): boolean {
    this.prune();
    return this.entries.has(`${windowKey(window)}\u0000${screenshotId}`);
  }

  deleteWindow(window: WindowRef): void {
    const prefix = `${windowKey(window)}\u0000`;
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    this.prune();
    return this.entries.size;
  }

  private prune(): void {
    const cutoff = this.now() - this.ttlMs;
    for (const [key, entry] of this.entries) {
      if (entry.createdAt < cutoff) this.entries.delete(key);
    }
  }
}

export interface ElementRecord {
  index: number;
  role: string;
  name: string;
  bounds?: { x: number; y: number; width: number; height: number };
  actions?: string[];
  value?: string;
  editable?: boolean;
  fingerprint?: string;
}

/**
 * Parses the formatted accessibility tree lines (`role "name" [index]`) into
 * observation-scoped element records. Unparseable lines are ignored.
 */
export function parseAccessibilityTree(tree: string): ElementRecord[] {
  const records: ElementRecord[] = [];
  for (const line of tree.split(/\r?\n/)) {
    const match = /^\s*(.+?)\s+"(.*)"\s+\[(\d+)\]\s*$/.exec(line);
    if (!match) continue;
    const index = Number.parseInt(match[3] ?? "", 10);
    if (!Number.isInteger(index) || index < 0) continue;
    const role = (match[1] ?? "").trim();
    const name = match[2] ?? "";
    records.push({
      index,
      role,
      name,
      fingerprint: `${role}\u0000${name}`,
    });
  }
  return records;
}

interface CachedTree {
  revision: number;
  elements: Map<number, ElementRecord>;
  createdAt: number;
}

export interface ElementCacheOptions {
  maxWindows?: number;
  now?: () => number;
}

/**
 * Maps element indexes to the exact tree revision that produced them.
 * An index from an older observation is rejected rather than applied to new UI.
 */
export class ElementCache {
  private readonly trees = new Map<string, CachedTree>();
  private revisionCounter = 0;
  private readonly maxWindows: number;
  private readonly now: () => number;

  constructor(options: ElementCacheOptions = {}) {
    this.maxWindows = options.maxWindows ?? 64;
    this.now = options.now ?? Date.now;
  }

  put(window: WindowRef, elements: ElementRecord[]): number {
    this.revisionCounter += 1;
    const map = new Map<number, ElementRecord>();
    for (const element of elements) map.set(element.index, { ...element });
    const key = windowKey(window);
    this.trees.delete(key);
    this.trees.set(key, { revision: this.revisionCounter, elements: map, createdAt: this.now() });
    while (this.trees.size > this.maxWindows) {
      const oldest = this.trees.keys().next().value;
      if (oldest === undefined) break;
      this.trees.delete(oldest);
    }
    return this.revisionCounter;
  }

  get(window: WindowRef, index: number, expectedRevision?: number): ElementRecord {
    const tree = this.trees.get(windowKey(window));
    if (!tree) {
      throw new ComputerUseError("element_stale", "no accessibility observation for this window; call get_window_state first");
    }
    if (expectedRevision !== undefined && tree.revision !== expectedRevision) {
      throw new ComputerUseError("element_stale", "accessibility observation is stale; call get_window_state first");
    }
    const element = tree.elements.get(index);
    if (!element) {
      throw new ComputerUseError("element_not_found", `element index ${index} was not found in the latest observation`);
    }
    return element;
  }

  revision(window: WindowRef): number | undefined {
    return this.trees.get(windowKey(window))?.revision;
  }

  invalidate(window: WindowRef): void {
    this.trees.delete(windowKey(window));
  }

  clear(): void {
    this.trees.clear();
  }

  get size(): number {
    return this.trees.size;
  }
}
