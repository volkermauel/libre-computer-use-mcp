import {
  WH_KEYBOARD_LL,
  callNextHookEx,
  getAsyncKeyState,
  getModuleHandle,
  loadFfi,
  pumpThreadMessages,
  readMemoryU32,
  setWindowsHookEx,
  unhookWindowsHookEx,
} from "./win32.ts";

export const WM_KEYDOWN = 0x0100;
export const WM_KEYUP = 0x0101;
export const WM_SYSKEYDOWN = 0x0104;
export const WM_SYSKEYUP = 0x0105;
export const VK_ESCAPE = 0x1b;
export const LLKHF_INJECTED = 0x10;

export interface EscapeActivityEvent {
  type: "keydown" | "keyup";
  vkCode: number;
  scanCode: number;
  flags: number;
  injected: boolean;
}

export interface EscapeMonitorOptions {
  /** Polling fallback interval; defaults to 25ms. */
  pollIntervalMs?: number;
  /** Skip the low-level hook and poll GetAsyncKeyState instead. */
  preferPolling?: boolean;
}

/**
 * Physical Escape rule: keydown/system-keydown for VK_ESCAPE that was
 * not injected (LLKHF_INJECTED flag clear).
 */
export function isPhysicalEscapeEvent(message: number, vkCode: number, flags: number): boolean {
  return (
    (message === WM_KEYDOWN || message === WM_SYSKEYDOWN) &&
    vkCode === VK_ESCAPE &&
    (flags & LLKHF_INJECTED) === 0
  );
}

function reportHandlerError(context: string, error: unknown): void {
  console.error(`[hooks] ${context} handler failed:`, error);
}

function unrefTimer(timer: ReturnType<typeof setInterval>): void {
  const unref = (timer as { unref?: () => void }).unref;
  if (typeof unref === "function") unref.call(timer);
}

function installPolling(
  onEscape: () => void,
  onActivity: ((event: EscapeActivityEvent) => void) | undefined,
  intervalMs: number,
): () => void {
  let wasDown = (getAsyncKeyState(VK_ESCAPE) & 0x8000) !== 0;
  const timer = setInterval(() => {
    const down = (getAsyncKeyState(VK_ESCAPE) & 0x8000) !== 0;
    if (down === wasDown) return;
    wasDown = down;
    const event: EscapeActivityEvent = {
      type: down ? "keydown" : "keyup",
      vkCode: VK_ESCAPE,
      scanCode: 0x01,
      flags: 0,
      injected: false,
    };
    if (onActivity) {
      try {
        onActivity(event);
      } catch (error) {
        reportHandlerError("activity", error);
      }
    }
    if (down) {
      try {
        onEscape();
      } catch (error) {
        reportHandlerError("escape", error);
      }
    }
  }, intervalMs);
  unrefTimer(timer);
  return () => {
    clearInterval(timer);
  };
}

function installHook(
  onEscape: () => void,
  onActivity: ((event: EscapeActivityEvent) => void) | undefined,
): (() => void) | null {
  const ffi = loadFfi();
  let hook = 0;
  let stopped = false;
  const callback = new ffi.JSCallback(
    (nCode: number, wParam: number | bigint, lParam: number | bigint): bigint => {
      if (nCode < 0) {
        return callNextHookEx(hook, nCode, wParam, lParam);
      }
      try {
        const message = Number(wParam);
        const vkCode = readMemoryU32(lParam, 0);
        const scanCode = readMemoryU32(lParam, 4);
        const flags = readMemoryU32(lParam, 8);
        const injected = (flags & LLKHF_INJECTED) !== 0;
        const type: "keydown" | "keyup" =
          message === WM_KEYUP || message === WM_SYSKEYUP ? "keyup" : "keydown";
        if (onActivity) {
          try {
            onActivity({ type, vkCode, scanCode, flags, injected });
          } catch (error) {
            reportHandlerError("activity", error);
          }
        }
        if (isPhysicalEscapeEvent(message, vkCode, flags)) {
          try {
            onEscape();
          } catch (error) {
            reportHandlerError("escape", error);
          }
          return BigInt(1);
        }
      } catch (error) {
        reportHandlerError("keyboard hook", error);
      }
      return callNextHookEx(hook, nCode, wParam, lParam);
    },
    { args: ["i32", "u64", "i64"], returns: "i64" },
  );
  if (callback.ptr === null) {
    callback.close();
    return null;
  }
  const hModule = getModuleHandle();
  const handle = setWindowsHookEx(WH_KEYBOARD_LL, callback.ptr, hModule, 0);
  if (handle === 0) {
    callback.close();
    return null;
  }
  hook = handle;
  const timer = setInterval(() => {
    if (stopped) return;
    try {
      pumpThreadMessages();
    } catch (error) {
      reportHandlerError("message pump", error);
    }
  }, 10);
  unrefTimer(timer);
  return () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    unhookWindowsHookEx(hook);
    callback.close();
    hook = 0;
  };
}

/**
 * Installs the global physical Escape monitor. Prefers the low-level keyboard
 * hook (ignoring injected keys) and falls back to GetAsyncKeyState polling.
 * On non-Windows hosts returns a no-op stop function.
 */
export function installGlobalEscapeMonitor(
  onEscape: () => void,
  onActivity?: (event: EscapeActivityEvent) => void,
  options: EscapeMonitorOptions = {},
): () => void {
  if (process.platform !== "win32") {
    return () => {};
  }
  const pollIntervalMs = Math.max(5, Math.round(options.pollIntervalMs ?? 25));
  if (!options.preferPolling) {
    const stop = installHook(onEscape, onActivity);
    if (stop) return stop;
  }
  return installPolling(onEscape, onActivity, pollIntervalMs);
}

export function isGlobalEscapeMonitorSupported(): boolean {
  return process.platform === "win32";
}
