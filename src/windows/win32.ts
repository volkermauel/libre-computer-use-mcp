import { createRequire } from "node:module";
import type { Pointer } from "bun:ffi";
import { ComputerUseError } from "../core/types.ts";

export type FfiModule = typeof import("bun:ffi");

const requireModule = createRequire(import.meta.url);
let ffiModule: FfiModule | undefined;

/** Loads bun:ffi lazily. Never called at module import time or on non-Windows hosts. */
export function loadFfi(): FfiModule {
  if (!ffiModule) {
    if (process.platform !== "win32") {
      throw new ComputerUseError("unsupported", "Win32 FFI is only available on Windows");
    }
    ffiModule = requireModule("bun:ffi") as FfiModule;
  }
  return ffiModule;
}

export interface WindowBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EnumeratedWindow {
  id: number;
  app: string;
  title: string;
  bounds: WindowBounds;
  visible: boolean;
  minimized: boolean;
  className?: string;
  processId?: number;
}

export interface Point {
  x: number;
  y: number;
}

export const SW_HIDE = 0;
export const SW_SHOW = 5;
export const SW_SHOWNOACTIVATE = 4;
export const SW_RESTORE = 9;

export const WS_POPUP = 0x80000000;
export const WS_EX_TOPMOST = 0x00000008;
export const WS_EX_TRANSPARENT = 0x00000020;
export const WS_EX_TOOLWINDOW = 0x00000080;
export const WS_EX_LAYERED = 0x00080000;
export const WS_EX_NOACTIVATE = 0x08000000;

export const SWP_NOSIZE = 0x0001;
export const SWP_NOMOVE = 0x0002;
export const SWP_NOZORDER = 0x0004;
export const SWP_NOACTIVATE = 0x0010;
export const SWP_SHOWWINDOW = 0x0040;
export const HWND_TOPMOST = -1;
export const HWND_NOTOPMOST = -2;

export const SPI_GETWORKAREA = 0x0030;
export const SM_XVIRTUALSCREEN = 76;
export const SM_YVIRTUALSCREEN = 77;
export const SM_CXVIRTUALSCREEN = 78;
export const SM_CYVIRTUALSCREEN = 79;

export const LWA_ALPHA = 0x00000002;
export const ULW_ALPHA = 0x00000002;
export const WDA_EXCLUDEFROMCAPTURE = 0x00000011;

export const WH_KEYBOARD_LL = 13;
export const PM_REMOVE = 0x0001;

export const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
export const DESKTOP_SWITCHDESKTOP = 0x0100;

export const INPUT_STRUCT_SIZE = 40;
/** Covers the 64-bit LRESULT from CallNextHookEx. */

const USER32_SYMBOLS = {
  EnumWindows: { args: ["function", "i64"], returns: "i32" },
  GetWindowTextW: { args: ["i64", "ptr", "i32"], returns: "i32" },
  GetClassNameW: { args: ["i64", "ptr", "i32"], returns: "i32" },
  GetWindowThreadProcessId: { args: ["i64", "ptr"], returns: "u32" },
  IsWindowVisible: { args: ["i64"], returns: "i32" },
  IsWindow: { args: ["i64"], returns: "i32" },
  IsIconic: { args: ["i64"], returns: "i32" },
  GetWindowRect: { args: ["i64", "ptr"], returns: "i32" },
  GetClientRect: { args: ["i64", "ptr"], returns: "i32" },
  GetWindowLongPtrW: { args: ["i64", "i32"], returns: "i64" },
  GetForegroundWindow: { args: [], returns: "i64" },
  SetForegroundWindow: { args: ["i64"], returns: "i32" },
  ShowWindow: { args: ["i64", "i32"], returns: "i32" },
  BringWindowToTop: { args: ["i64"], returns: "i32" },
  GetCursorPos: { args: ["ptr"], returns: "i32" },
  SetCursorPos: { args: ["i32", "i32"], returns: "i32" },
  SetWindowPos: { args: ["i64", "i64", "i32", "i32", "i32", "i32", "u32"], returns: "i32" },
  SystemParametersInfoW: { args: ["u32", "u32", "ptr", "u32"], returns: "i32" },
  SendInput: { args: ["u32", "ptr", "i32"], returns: "u32" },
  PostMessageW: { args: ["i64", "u32", "i64", "i64"], returns: "i32" },
  GetAsyncKeyState: { args: ["i32"], returns: "i16" },
  SetWindowsHookExW: { args: ["i32", "ptr", "i64", "u32"], returns: "i64" },
  UnhookWindowsHookEx: { args: ["i64"], returns: "i32" },
  CallNextHookEx: { args: ["i64", "i32", "i64", "i64"], returns: "i64" },
  CreateWindowExW: {
    args: ["u32", "ptr", "ptr", "u32", "i32", "i32", "i32", "i32", "i64", "i64", "i64", "ptr"],
    returns: "i64",
  },
  RegisterClassW: { args: ["ptr"], returns: "u16" },
  DestroyWindow: { args: ["i64"], returns: "i32" },
  DefWindowProcW: { args: ["i64", "u32", "i64", "i64"], returns: "i64" },
  SetLayeredWindowAttributes: { args: ["i64", "u32", "u8", "u32"], returns: "i32" },
  UpdateLayeredWindow: {
    args: ["i64", "i64", "ptr", "ptr", "i64", "ptr", "u32", "ptr", "u32"],
    returns: "i32",
  },
  GetDC: { args: ["i64"], returns: "i64" },
  ReleaseDC: { args: ["i64", "i64"], returns: "i32" },
  GetSystemMetrics: { args: ["i32"], returns: "i32" },
  SetWindowDisplayAffinity: { args: ["i64", "u32"], returns: "i32" },
  OpenInputDesktop: { args: ["u32", "i32", "u32"], returns: "i64" },
  CloseDesktop: { args: ["i64"], returns: "i32" },
  PeekMessageW: { args: ["ptr", "i64", "u32", "u32", "u32"], returns: "i32" },
  TranslateMessage: { args: ["ptr"], returns: "i32" },
  DispatchMessageW: { args: ["ptr"], returns: "i64" },
} as const;

const GDI32_SYMBOLS = {
  CreateCompatibleDC: { args: ["i64"], returns: "i64" },
  DeleteDC: { args: ["i64"], returns: "i32" },
  CreateDIBSection: { args: ["i64", "ptr", "u32", "ptr", "i64", "u32"], returns: "i64" },
  SelectObject: { args: ["i64", "i64"], returns: "i64" },
  DeleteObject: { args: ["i64"], returns: "i32" },
  SetDIBits: { args: ["i64", "i64", "u32", "i32", "ptr", "ptr", "u32"], returns: "i32" },
} as const;

const KERNEL32_SYMBOLS = {
  OpenProcess: { args: ["u32", "i32", "u32"], returns: "i64" },
  CloseHandle: { args: ["i64"], returns: "i32" },
  QueryFullProcessImageNameW: { args: ["i64", "u32", "ptr", "ptr"], returns: "i32" },
  GetModuleHandleW: { args: ["ptr"], returns: "i64" },
  GetLastError: { args: [], returns: "u32" },
  Sleep: { args: ["u32"], returns: "void" },
} as const;

function openLibraries() {
  const ffi = loadFfi();
  const user32 = ffi.dlopen("user32.dll", USER32_SYMBOLS);
  const gdi32 = ffi.dlopen("gdi32.dll", GDI32_SYMBOLS);
  const kernel32 = ffi.dlopen("kernel32.dll", KERNEL32_SYMBOLS);
  return { ffi, user32, gdi32, kernel32 };
}

type Win32Libraries = ReturnType<typeof openLibraries>;
let libraries: Win32Libraries | undefined;

function libs(): Win32Libraries {
  if (!libraries) libraries = openLibraries();
  return libraries;
}

function decodeUtf16(buffer: Uint16Array, length: number): string {
  const limit = Math.min(Math.max(length, 0), buffer.length);
  let out = "";
  for (let i = 0; i < limit; i += 1) out += String.fromCharCode(buffer[i] ?? 0);
  return out;
}

export function encodeUtf16z(text: string): Uint16Array {
  const buffer = new Uint16Array(text.length + 1);
  for (let i = 0; i < text.length; i += 1) buffer[i] = text.charCodeAt(i);
  return buffer;
}

export function readRectBuffer(buffer: Uint8Array): { left: number; top: number; right: number; bottom: number } {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  return {
    left: view.getInt32(0, true),
    top: view.getInt32(4, true),
    right: view.getInt32(8, true),
    bottom: view.getInt32(12, true),
  };
}

export function getWindowText(hwnd: number): string {
  const l = libs();
  const buffer = new Uint16Array(1024);
  const length = l.user32.symbols.GetWindowTextW(hwnd, l.ffi.ptr(buffer), buffer.length);
  return decodeUtf16(buffer, Number(length));
}

export function getClassName(hwnd: number): string {
  const l = libs();
  const buffer = new Uint16Array(256);
  const length = l.user32.symbols.GetClassNameW(hwnd, l.ffi.ptr(buffer), buffer.length);
  return decodeUtf16(buffer, Number(length));
}

export function isWindow(hwnd: number): boolean {
  const l = libs();
  return l.user32.symbols.IsWindow(hwnd) !== 0;
}

export function isWindowVisible(hwnd: number): boolean {
  const l = libs();
  return l.user32.symbols.IsWindowVisible(hwnd) !== 0;
}

export function isIconic(hwnd: number): boolean {
  const l = libs();
  return l.user32.symbols.IsIconic(hwnd) !== 0;
}

export function getWindowRect(hwnd: number): WindowBounds {
  const l = libs();
  const buffer = new Uint8Array(16);
  const ok = l.user32.symbols.GetWindowRect(hwnd, l.ffi.ptr(buffer));
  if (ok === 0) return { x: 0, y: 0, w: 0, h: 0 };
  const rect = readRectBuffer(buffer);
  return { x: rect.left, y: rect.top, w: rect.right - rect.left, h: rect.bottom - rect.top };
}

export function getClientRect(hwnd: number): WindowBounds {
  const l = libs();
  const buffer = new Uint8Array(16);
  const ok = l.user32.symbols.GetClientRect(hwnd, l.ffi.ptr(buffer));
  if (ok === 0) return { x: 0, y: 0, w: 0, h: 0 };
  const rect = readRectBuffer(buffer);
  return { x: rect.left, y: rect.top, w: rect.right - rect.left, h: rect.bottom - rect.top };
}

export function getWindowLongPtr(hwnd: number, index: number): number {
  const l = libs();
  return Number(l.user32.symbols.GetWindowLongPtrW(hwnd, index));
}

export function getForegroundWindow(): number {
  const l = libs();
  return Number(l.user32.symbols.GetForegroundWindow());
}

export function setForegroundWindow(hwnd: number): boolean {
  const l = libs();
  return l.user32.symbols.SetForegroundWindow(hwnd) !== 0;
}

export function showWindow(hwnd: number, command: number): boolean {
  const l = libs();
  return l.user32.symbols.ShowWindow(hwnd, command) !== 0;
}

export function bringWindowToTop(hwnd: number): boolean {
  const l = libs();
  return l.user32.symbols.BringWindowToTop(hwnd) !== 0;
}

export function getCursorPos(): Point {
  const l = libs();
  const buffer = new Int32Array(2);
  if (l.user32.symbols.GetCursorPos(l.ffi.ptr(buffer)) === 0) {
    throw new ComputerUseError("internal", "GetCursorPos failed");
  }
  return { x: buffer[0] ?? 0, y: buffer[1] ?? 0 };
}

export function setCursorPos(x: number, y: number): boolean {
  const l = libs();
  return l.user32.symbols.SetCursorPos(Math.round(x), Math.round(y)) !== 0;
}

export function setWindowPos(
  hwnd: number,
  x: number,
  y: number,
  w: number,
  h: number,
  flags: number,
): boolean {
  return setWindowPosInsertAfter(hwnd, 0, x, y, w, h, flags);
}

export function setWindowPosInsertAfter(
  hwnd: number,
  insertAfter: number,
  x: number,
  y: number,
  w: number,
  h: number,
  flags: number,
): boolean {
  const l = libs();
  return (
    l.user32.symbols.SetWindowPos(
      hwnd,
      insertAfter,
      Math.round(x),
      Math.round(y),
      Math.round(w),
      Math.round(h),
      flags,
    ) !== 0
  );
}

export function getSystemMetrics(index: number): number {
  const l = libs();
  return Number(l.user32.symbols.GetSystemMetrics(index));
}

export function getVirtualScreen(): { x: number; y: number; width: number; height: number } {
  return {
    x: getSystemMetrics(SM_XVIRTUALSCREEN),
    y: getSystemMetrics(SM_YVIRTUALSCREEN),
    width: getSystemMetrics(SM_CXVIRTUALSCREEN),
    height: getSystemMetrics(SM_CYVIRTUALSCREEN),
  };
}

export function getWorkArea(): WindowBounds | null {
  const l = libs();
  const buffer = new Uint8Array(16);
  const ok = l.user32.symbols.SystemParametersInfoW(SPI_GETWORKAREA, 0, l.ffi.ptr(buffer), 0);
  if (ok === 0) return null;
  const rect = readRectBuffer(buffer);
  return { x: rect.left, y: rect.top, w: rect.right - rect.left, h: rect.bottom - rect.top };
}

export function postMessage(hwnd: number, message: number, wParam: number | bigint, lParam: number | bigint): boolean {
  const l = libs();
  return l.user32.symbols.PostMessageW(hwnd, message, wParam, lParam) !== 0;
}

export function getAsyncKeyState(vk: number): number {
  const l = libs();
  return Number(l.user32.symbols.GetAsyncKeyState(vk));
}

export function sendInputRaw(buffer: Uint8Array, count: number): number {
  const l = libs();
  if (buffer.byteLength < count * INPUT_STRUCT_SIZE) {
    throw new ComputerUseError("internal", "SendInput buffer is smaller than the event count");
  }
  const inserted = l.user32.symbols.SendInput(count, l.ffi.ptr(buffer), INPUT_STRUCT_SIZE);
  return Number(inserted);
}

export function getModuleHandle(name?: string): number {
  const l = libs();
  if (name === undefined) return Number(l.kernel32.symbols.GetModuleHandleW(null));
  const buffer = encodeUtf16z(name);
  const handle = l.kernel32.symbols.GetModuleHandleW(l.ffi.ptr(buffer));
  return Number(handle);
}

export function getLastError(): number {
  const l = libs();
  return Number(l.kernel32.symbols.GetLastError());
}

export function sleepMs(ms: number): void {
  const l = libs();
  l.kernel32.symbols.Sleep(Math.max(0, Math.round(ms)));
}

const processPathCache = new Map<number, string>();

export function getProcessPath(processId: number): string {
  if (processId <= 0) return `process:${processId}`;
  const cached = processPathCache.get(processId);
  if (cached !== undefined) return cached;
  const l = libs();
  const handle = l.kernel32.symbols.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, processId);
  if (Number(handle) === 0) return `process:${processId}`;
  try {
    const buffer = new Uint16Array(1024);
    const sizeBuffer = new Uint32Array(1);
    sizeBuffer[0] = buffer.length;
    const ok = l.kernel32.symbols.QueryFullProcessImageNameW(
      handle,
      0,
      l.ffi.ptr(buffer),
      l.ffi.ptr(sizeBuffer),
    );
    if (ok === 0) return `process:${processId}`;
    const path = decodeUtf16(buffer, sizeBuffer[0] ?? 0);
    if (!path) return `process:${processId}`;
    processPathCache.set(processId, path);
    return path;
  } finally {
    l.kernel32.symbols.CloseHandle(handle);
  }
}

export function enumWindows(): EnumeratedWindow[] {
  const l = libs();
  const handles: number[] = [];
  const callback = new l.ffi.JSCallback(
    (hwnd: number | bigint) => {
      handles.push(Number(hwnd));
      return 1;
    },
    { args: ["i64", "i64"], returns: "i32" },
  );
  try {
    if (callback.ptr === null) throw new ComputerUseError("internal", "EnumWindows callback allocation failed");
    l.user32.symbols.EnumWindows(callback.ptr, 0);
  } finally {
    callback.close();
  }

  const windows: EnumeratedWindow[] = [];
  for (const hwnd of handles) {
    if (hwnd === 0) continue;
    const title = getWindowText(hwnd);
    const visible = isWindowVisible(hwnd);
    if (!title && !visible) continue;
    const bounds = getWindowRect(hwnd);
    const pidBuffer = new Uint32Array(1);
    l.user32.symbols.GetWindowThreadProcessId(hwnd, l.ffi.ptr(pidBuffer));
    const processId = pidBuffer[0] ?? 0;
    windows.push({
      id: hwnd,
      app: getProcessPath(processId),
      title,
      bounds,
      visible,
      minimized: isIconic(hwnd),
      className: getClassName(hwnd),
      processId,
    });
  }
  return windows;
}

export function setWindowsHookEx(
  idHook: number,
  procPtr: Pointer,
  hModule: number,
  threadId = 0,
): number {
  const l = libs();
  return Number(l.user32.symbols.SetWindowsHookExW(idHook, procPtr, hModule, threadId));
}

export function unhookWindowsHookEx(hook: number): boolean {
  const l = libs();
  return l.user32.symbols.UnhookWindowsHookEx(hook) !== 0;
}

export function callNextHookEx(
  hook: number,
  nCode: number,
  wParam: number | bigint,
  lParam: number | bigint,
): bigint {
  const l = libs();
  return l.user32.symbols.CallNextHookEx(hook, nCode, wParam, lParam);
}

export function readMemoryU32(pointer: Pointer | number | bigint, offset: number): number {
  return loadFfi().read.u32(pointer, offset);
}

const classBuffers: Uint16Array[] = [];

export function registerClassW(className: string, wndProcPtr: Pointer, hInstance: number): number {
  const l = libs();
  const nameBuffer = encodeUtf16z(className);
  classBuffers.push(nameBuffer);
  const buffer = new ArrayBuffer(72);
  const view = new DataView(buffer);
  view.setUint32(0, 0, true);
  view.setBigUint64(8, BigInt(Number(wndProcPtr)), true);
  view.setInt32(16, 0, true);
  view.setInt32(20, 0, true);
  view.setBigUint64(24, BigInt(hInstance), true);
  view.setBigUint64(32, 0n, true);
  view.setBigUint64(40, 0n, true);
  view.setBigUint64(48, 0n, true);
  view.setBigUint64(56, 0n, true);
  view.setBigUint64(64, BigInt(Number(l.ffi.ptr(nameBuffer))), true);
  return Number(l.user32.symbols.RegisterClassW(l.ffi.ptr(buffer)));
}

export function createWindowExW(
  exStyle: number,
  className: string,
  title: string,
  style: number,
  x: number,
  y: number,
  w: number,
  h: number,
  hInstance: number,
): number {
  const l = libs();
  const classBuffer = encodeUtf16z(className);
  const titleBuffer = encodeUtf16z(title);
  classBuffers.push(classBuffer);
  const hwnd = l.user32.symbols.CreateWindowExW(
    exStyle,
    l.ffi.ptr(classBuffer),
    l.ffi.ptr(titleBuffer),
    style,
    Math.round(x),
    Math.round(y),
    Math.round(w),
    Math.round(h),
    0,
    0,
    hInstance,
    null,
  );
  return Number(hwnd);
}

export function destroyWindow(hwnd: number): boolean {
  const l = libs();
  return l.user32.symbols.DestroyWindow(hwnd) !== 0;
}

export function defWindowProc(hwnd: number, message: number, wParam: number | bigint, lParam: number | bigint): number {
  const l = libs();
  return Number(l.user32.symbols.DefWindowProcW(hwnd, message, wParam, lParam));
}

export function setLayeredWindowAttributes(hwnd: number, colorKey: number, alpha: number, flags: number): boolean {
  const l = libs();
  return l.user32.symbols.SetLayeredWindowAttributes(hwnd, colorKey, alpha & 0xff, flags) !== 0;
}

export function updateLayeredWindowBitmap(
  hwnd: number,
  dstX: number,
  dstY: number,
  width: number,
  height: number,
  bgraPixels: Uint8Array,
): boolean {
  const l = libs();
  const expected = width * height * 4;
  if (width <= 0 || height <= 0 || bgraPixels.byteLength < expected) return false;

  const bmi = new ArrayBuffer(44);
  const bmiView = new DataView(bmi);
  bmiView.setUint32(0, 40, true);
  bmiView.setInt32(4, width, true);
  bmiView.setInt32(8, -height, true);
  bmiView.setUint16(12, 1, true);
  bmiView.setUint16(14, 32, true);
  bmiView.setUint32(16, 0, true);
  bmiView.setUint32(20, width * height * 4, true);

  const hdcScreen = Number(l.user32.symbols.GetDC(0));
  if (hdcScreen === 0) return false;
  const hdcMem = Number(l.gdi32.symbols.CreateCompatibleDC(hdcScreen));
  if (hdcMem === 0) {
    l.user32.symbols.ReleaseDC(0, hdcScreen);
    return false;
  }
  const bitsOut = new BigUint64Array(1);
  const hBitmap = Number(
    l.gdi32.symbols.CreateDIBSection(
      hdcScreen,
      l.ffi.ptr(bmi),
      0,
      l.ffi.ptr(bitsOut),
      0,
      0,
    ),
  );
  if (hBitmap === 0) {
    l.gdi32.symbols.DeleteDC(hdcMem);
    l.user32.symbols.ReleaseDC(0, hdcScreen);
    return false;
  }
  try {
    // SetDIBits requires the bitmap not be selected into a DC yet.
    l.gdi32.symbols.SetDIBits(hdcScreen, hBitmap, 0, height, l.ffi.ptr(bgraPixels), l.ffi.ptr(bmi), 0);
    const previous = Number(l.gdi32.symbols.SelectObject(hdcMem, hBitmap));

    const dstPoint = new Int32Array([Math.round(dstX), Math.round(dstY)]);
    const size = new Int32Array([width, height]);
    const srcPoint = new Int32Array([0, 0]);
    const blend = new Uint8Array([0, 0, 255, 1]);
    const ok = l.user32.symbols.UpdateLayeredWindow(
      hwnd,
      hdcScreen,
      l.ffi.ptr(dstPoint),
      l.ffi.ptr(size),
      hdcMem,
      l.ffi.ptr(srcPoint),
      0,
      l.ffi.ptr(blend),
      ULW_ALPHA,
    );
    if (previous !== 0) l.gdi32.symbols.SelectObject(hdcMem, previous);
    return ok !== 0;
  } finally {
    l.gdi32.symbols.DeleteObject(hBitmap);
    l.gdi32.symbols.DeleteDC(hdcMem);
    l.user32.symbols.ReleaseDC(0, hdcScreen);
  }
}

export function setWindowDisplayAffinity(hwnd: number, affinity: number): boolean {
  const l = libs();
  return l.user32.symbols.SetWindowDisplayAffinity(hwnd, affinity) !== 0;
}

export function isDesktopLocked(): boolean {
  const l = libs();
  const desktop = Number(l.user32.symbols.OpenInputDesktop(0, 0, DESKTOP_SWITCHDESKTOP));
  if (desktop === 0) return true;
  l.user32.symbols.CloseDesktop(desktop);
  return false;
}

export function pumpThreadMessages(maxMessages = 64): number {
  const l = libs();
  const msg = new Uint8Array(64);
  let processed = 0;
  while (processed < maxMessages) {
    const hasMessage = Number(l.user32.symbols.PeekMessageW(l.ffi.ptr(msg), 0, 0, 0, PM_REMOVE));
    if (hasMessage === 0) break;
    l.user32.symbols.TranslateMessage(l.ffi.ptr(msg));
    l.user32.symbols.DispatchMessageW(l.ffi.ptr(msg));
    processed += 1;
  }
  return processed;
}

export function getCurrentProcessIdSafe(): number {
  return typeof process !== "undefined" ? process.pid : 0;
}
