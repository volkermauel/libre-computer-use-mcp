import { describe, expect, test } from "bun:test";
import { ComputerUseError, type ErrorCode } from "../src/core/types.ts";
import {
  KEYEVENTF_EXTENDEDKEY,
  KEYEVENTF_KEYUP,
  KEYEVENTF_UNICODE,
  MOUSEEVENTF_ABSOLUTE,
  MOUSEEVENTF_VIRTUALDESK,
  buildAbsoluteMouseMoveEvent,
  buildKeyChordInputEvents,
  buildUnicodeInputEvents,
  encodeInputEvents,
  keyChordToVirtualKeys,
  keyChordTransitions,
  mouseClick,
  normalizeMouseButton,
  parseKeyChord,
  sendKeyChord,
  sendText,
} from "../src/windows/input.ts";
import {
  UIA_BRIDGE_SCRIPT,
  buildEncodedPowerShell,
  buildUiaBridgeRequestJson,
  decodeEncodedPowerShell,
  parseBridgeResponse,
  parseUiaBridgeOutput,
  parseUiaTreeResult,
  parseUiaWindowsResult,
  runUiaBridge,
} from "../src/windows/uia-bridge.ts";
import {
  CAPTURE_SCRIPT,
  clampCropRect,
  fitWithinMaxEdge,
  mapScreenshotPoint,
  parseCaptureResult,
  scaleToMaxEdge,
} from "../src/windows/capture.ts";
import {
  OVERLAY_WINDOW_CLASS,
  blankFrame,
  clampPointToVirtualScreen,
  displayWindowBounds,
  normalizeVirtualScreen,
  positionForHotspot,
  rgbaToPremultipliedBgra,
  validateOverlayFrame,
  virtualScreenBounds,
} from "../src/windows/overlay.ts";
import {
  isGlobalEscapeMonitorSupported,
  installGlobalEscapeMonitor,
  isPhysicalEscapeEvent,
} from "../src/windows/hooks.ts";
import {
  WindowsBackend,
  canUseElementInvokeFallback,
  elementCenterIsClickable,
  executableBasename,
  filterWindows,
  isLockedDesktopWindows,
  isLockedWindowApp,
  sameElementIdentity,
  shouldIncludeWindow,
  windowPointToScreen,
  windowToRef,
} from "../src/backend/windows.ts";
import type { EnumeratedWindow } from "../src/windows/win32.ts";

function expectComputerUseError(fn: () => unknown, code: ErrorCode): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ComputerUseError);
    if (error instanceof ComputerUseError) expect(error.code).toBe(code);
    return;
  }
  throw new Error(`expected ComputerUseError(${code})`);
}

async function expectComputerUseErrorAsync(fn: () => Promise<unknown>, code: ErrorCode): Promise<void> {
  try {
    await fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ComputerUseError);
    if (error instanceof ComputerUseError) expect(error.code).toBe(code);
    return;
  }
  throw new Error(`expected rejected ComputerUseError(${code})`);
}

describe("key chord parsing", () => {
  test("parses letters, modifiers, and aliases", () => {
    const chord = parseKeyChord("Ctrl+Shift_L+a");
    expect(chord.modifiers).toEqual({ ctrl: true, alt: false, shift: true });
    expect(chord.keys).toHaveLength(1);
    const key = chord.keys[0];
    if (!key) throw new Error("missing key");
    expect(key).toMatchObject({ vk: 0x41, scanCode: 0x1e, extended: false, shift: false });
    expect(keyChordToVirtualKeys("Control_R+Alt_L+Return")).toEqual([0x11, 0x12, 0x0d]);
    expect(keyChordToVirtualKeys("Control_L+Shift_L+period")).toEqual([0x11, 0x10, 0xbe]);
  });

  test("maps navigation, function, numpad and shifted punctuation keysyms", () => {
    expect(parseKeyChord("Esc").keys[0]?.vk).toBe(0x1b);
    expect(parseKeyChord("Escape").keys[0]?.name).toBe("escape");
    expect(parseKeyChord("BackSpace").keys[0]?.vk).toBe(0x08);
    expect(parseKeyChord("Delete").keys[0]).toMatchObject({ vk: 0x2e, extended: true });
    expect(parseKeyChord("Up").keys[0]).toMatchObject({ vk: 0x26, scanCode: 0x48, extended: true });
    expect(parseKeyChord("Right").keys[0]).toMatchObject({ vk: 0x27, scanCode: 0x4d, extended: true });
    expect(parseKeyChord("Page_Up").keys[0]?.vk).toBe(0x21);
    expect(parseKeyChord("Next").keys[0]).toMatchObject({ name: "page_down", vk: 0x22 });
    expect(parseKeyChord("Space").keys[0]).toMatchObject({ vk: 0x20, scanCode: 0x39 });
    expect(parseKeyChord("Tab").keys[0]).toMatchObject({ vk: 0x09, scanCode: 0x0f });
    expect(parseKeyChord("F1").keys[0]).toMatchObject({ vk: 0x70, scanCode: 0x3b });
    expect(parseKeyChord("F12").keys[0]).toMatchObject({ vk: 0x7b, scanCode: 0x58 });
    expect(parseKeyChord("F24").keys[0]).toMatchObject({ vk: 0x87, scanCode: 0x76 });
    expect(parseKeyChord("KP_7").keys[0]).toMatchObject({ vk: 0x67, scanCode: 0x47 });
    expect(parseKeyChord("Numpad3").keys[0]).toMatchObject({ vk: 0x63, scanCode: 0x51 });
    expect(parseKeyChord("KP_Enter").keys[0]).toMatchObject({ vk: 0x0d, extended: true });
    expect(parseKeyChord("KP_Add").keys[0]?.vk).toBe(0x6b);
    expect(parseKeyChord("KP_Divide").keys[0]).toMatchObject({ vk: 0x6f, extended: true });

    const exclam = parseKeyChord("Shift_L+exclam");
    expect(exclam.keys[0]).toMatchObject({ vk: 0x31, shift: true });
    expect(keyChordToVirtualKeys("exclam")).toEqual([0x10, 0x31]);
    expect(parseKeyChord("question").keys[0]).toMatchObject({ vk: 0xbf, shift: true });
    expect(parseKeyChord("plus").keys[0]).toMatchObject({ vk: 0xbb, shift: true });
    expect(parseKeyChord("underscore").keys[0]).toMatchObject({ vk: 0xbd, shift: true });
    expect(parseKeyChord("Shift_L+!").keys[0]).toMatchObject({ vk: 0x31, shift: true });
  });

  test("rejects Windows/Meta/Super/OS chords and invalid names", () => {
    expectComputerUseError(() => parseKeyChord("Win+r"), "blocked_target");
    expectComputerUseError(() => parseKeyChord("Meta_L+Tab"), "blocked_target");
    expectComputerUseError(() => parseKeyChord("Super_L+a"), "blocked_target");
    expectComputerUseError(() => parseKeyChord("OS_L+x"), "blocked_target");
    expectComputerUseError(() => parseKeyChord("Windows+Shift+s"), "blocked_target");
    expectComputerUseError(() => parseKeyChord("Control_L+Win_L"), "blocked_target");
    expectComputerUseError(() => parseKeyChord(""), "invalid_params");
    expectComputerUseError(() => parseKeyChord("Control_L"), "invalid_params");
    expectComputerUseError(() => parseKeyChord("Control_L++a"), "invalid_params");
    expectComputerUseError(() => parseKeyChord("Control_L+notakey"), "invalid_params");
  });

  test("builds press/release transitions and INPUT structs", () => {
    const chord = parseKeyChord("Control_L+Shift_L+a");
    const transitions = keyChordTransitions(chord);
    expect(transitions.map((t) => [t.vk, t.keyUp])).toEqual([
      [0x11, false],
      [0x10, false],
      [0x41, false],
      [0x41, true],
      [0x10, true],
      [0x11, true],
    ]);
    const events = buildKeyChordInputEvents("Shift_L+exclam");
    expect(events.map((e) => e.flags & KEYEVENTF_KEYUP)).toEqual([0, 0, 2, 2]);
    expect(events[1]).toMatchObject({ vk: 0x31, scanCode: 0x02 });

    const extended = buildKeyChordInputEvents("Delete");
    expect(extended[0]?.flags).toBe(KEYEVENTF_EXTENDEDKEY);
    expect(extended[1]?.flags).toBe(KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP);
  });

  test("encodes UTF-16 text and 40-byte INPUT records", () => {
    const textEvents = buildUnicodeInputEvents("A\u4f60\ud83d\ude00");
    expect(textEvents).toHaveLength(8);
    expect(textEvents[0]).toMatchObject({
      kind: "keyboard",
      vk: 0,
      scanCode: 0x41,
      flags: KEYEVENTF_UNICODE,
    });
    expect(textEvents[1]).toMatchObject({
      scanCode: 0x41,
      flags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
    });
    const buffer = encodeInputEvents(textEvents);
    expect(buffer.byteLength).toBe(8 * 40);
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    expect(view.getUint32(0, true)).toBe(1);
    expect(view.getUint16(8, true)).toBe(0);
    expect(view.getUint32(12, true)).toBe(KEYEVENTF_UNICODE);
  });

  test("mouse helpers normalize buttons and absolute coordinates", () => {
    expect(normalizeMouseButton(undefined)).toBe("left");
    expect(normalizeMouseButton("l")).toBe("left");
    expect(normalizeMouseButton("R")).toBe("right");
    expect(normalizeMouseButton("m")).toBe("middle");
    expectComputerUseError(() => normalizeMouseButton("side"), "invalid_params");
    const event = buildAbsoluteMouseMoveEvent(1919, 1079, { x: 0, y: 0, width: 1920, height: 1080 });
    expect(event).toMatchObject({
      kind: "mouse",
      dx: 65535,
      dy: 65535,
      mouseData: 0,
      flags: MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK | 1,
    });
    const negativeOrigin = buildAbsoluteMouseMoveEvent(-1920, 0, {
      x: -1920,
      y: 0,
      width: 3840,
      height: 1080,
    });
    expect(negativeOrigin.dx).toBe(0);
    expect(negativeOrigin.dy).toBe(0);
  });

  test("Windows input wrappers reject Linux hosts", () => {
    if (process.platform === "win32") return;
    expectComputerUseError(() => sendKeyChord("Control_L+a"), "unsupported");
    expectComputerUseError(() => sendText("hi"), "unsupported");
    expectComputerUseError(() => mouseClick(1, 1), "unsupported");
  });
});

describe("UI Automation PowerShell bridge", () => {
  test("encodes and decodes UTF-16LE PowerShell scripts", () => {
    const script = 'Write-Output "h\u00e9llo \u2603"\n$x = 1';
    const encoded = buildEncodedPowerShell(script);
    expect(encoded).not.toContain("\n");
    expect(decodeEncodedPowerShell(encoded)).toBe(script);
    const decodedBridge = decodeEncodedPowerShell(buildEncodedPowerShell(UIA_BRIDGE_SCRIPT));
    expect(decodedBridge).toBe(UIA_BRIDGE_SCRIPT);
    for (const command of [
      "list_windows",
      "get_tree",
      "invoke",
      "set_value",
      "perform_secondary_action",
      "activate",
      "focus",
      "scroll",
    ]) {
      expect(UIA_BRIDGE_SCRIPT).toContain(`"${command}"`);
    }
    expect(UIA_BRIDGE_SCRIPT).toContain("UIAutomationClient");
    expect(UIA_BRIDGE_SCRIPT).toContain("UIAutomationTypes");
    expect(UIA_BRIDGE_SCRIPT).toContain("CUA_UIA_REQUEST_FILE");
    expect(UIA_BRIDGE_SCRIPT).toContain("Assert-TargetIdentity");
    expect(UIA_BRIDGE_SCRIPT).toContain("expectedName");
    expect(UIA_BRIDGE_SCRIPT).toContain("GetForegroundWindow");
  });

  test("request JSON escaping round-trips quotes, newlines and unicode", () => {
    const params = {
      windowId: 123,
      index: 2,
      value: 'say "hi"\nline2\\path \u00fc\u4f60',
      action: "set_value",
    };
    const json = buildUiaBridgeRequestJson("set_value", params);
    expect(JSON.parse(json)).toEqual({ command: "set_value", params });
    expect(json).not.toContain("\n");
  });

  test("parses ok/error responses and writes line-based capture JSON", () => {
    expect(parseBridgeResponse('{"ok":true,"result":{"tree":"window [0]","elements":[]}}')).toEqual({
      tree: "window [0]",
      elements: [],
    });
    expect(
      parseBridgeResponse('warning: ignored\n{"ok":true,"result":{"windows":[]}}\n'),
    ).toEqual({ windows: [] });
    expect(() => parseBridgeResponse('{"ok":false,"error":{"code":"window_not_found","message":"gone"}}')).toThrow(
      ComputerUseError,
    );
    try {
      parseBridgeResponse('{"ok":false,"error":{"code":"element_stale","message":"stale"}}');
    } catch (error) {
      expect(error).toBeInstanceOf(ComputerUseError);
      if (error instanceof ComputerUseError) {
        expect(error.code).toBe("element_stale");
        expect(error.message).toBe("stale");
      }
    }
    try {
      parseBridgeResponse('{"ok":false,"error":{"code":"not_a_real_code","message":"x"}}');
    } catch (error) {
      expect(error).toBeInstanceOf(ComputerUseError);
      if (error instanceof ComputerUseError) expect(error.code).toBe("internal");
    }
    expectComputerUseError(() => parseBridgeResponse("not json"), "internal");
    expectComputerUseError(() => parseBridgeResponse(""), "internal");
    expectComputerUseError(() => parseBridgeResponse("[]"), "internal");
    expect(() => parseUiaBridgeOutput('{"ok":true,"result":42}')).not.toThrow();
  });

  test("parses tree results and rejects malformed payloads", () => {
    const raw = JSON.stringify({
      ok: true,
      result: {
        tree: 'window "Calculator" [0]\n  button "One" [1]',
        focused_element: 'window "Calculator" [0]',
        selected_text: "1",
        document_text: "1",
        elements: [
          {
            index: 0,
            role: "Window",
            name: "Calculator",
            bounds: { x: 10, y: 20, width: 300, height: 400 },
            actions: ["window"],
            value: null,
            editable: false,
          },
          {
            index: 1,
            role: "Button",
            name: "One",
            bounds: null,
            actions: ["invoke", 2],
            value: "1",
            editable: true,
          },
        ],
      },
    });
    const parsed = parseUiaTreeResult(parseBridgeResponse(raw));
    expect(parsed.tree).toContain("button");
    expect(parsed.elements).toHaveLength(2);
    expect(parsed.elements[0]).toMatchObject({
      index: 0,
      role: "Window",
      bounds: { x: 10, y: 20, width: 300, height: 400 },
    });
    expect(parsed.elements[1]?.actions).toEqual(["invoke"]);
    expect(parsed.focused_element).toBe('window "Calculator" [0]');
    expectComputerUseError(() => parseUiaTreeResult({ tree: "x" }), "internal");
    expectComputerUseError(() => parseUiaTreeResult({ tree: 5, elements: [] }), "internal");
    expectComputerUseError(() => parseUiaTreeResult({ tree: "x", elements: ["bad"] }), "internal");

    const windows = parseUiaWindowsResult({
      windows: [
        {
          id: 9,
          app: "C:\\Windows\\System32\\notepad.exe",
          title: "Untitled",
          bounds: { x: 0, y: 0, width: 100, height: 80 },
          visible: true,
          minimized: false,
        },
      ],
    });
    expect(windows[0]).toMatchObject({ id: 9, visible: true, minimized: false });
    expectComputerUseError(() => parseUiaWindowsResult({ windows: [{}] }), "internal");
  });

  test("runUiaBridge rejects Linux hosts without spawning", async () => {
    if (process.platform === "win32") return;
    await expectComputerUseErrorAsync(() => runUiaBridge("get_tree", { windowId: 1 }), "unsupported");
  });
});

describe("capture helpers", () => {
  test("scale/dimension helpers preserve aspect ratio and never upscale", () => {
    expect(scaleToMaxEdge(1000, 500, 500)).toEqual({ width: 500, height: 250, scale: 0.5 });
    expect(scaleToMaxEdge(1000, 500, 2000)).toEqual({ width: 1000, height: 500, scale: 1 });
    expect(scaleToMaxEdge(1000, 500)).toEqual({ width: 1000, height: 500, scale: 1 });
    expect(scaleToMaxEdge(800, 1200, 600)).toEqual({ width: 400, height: 600, scale: 0.5 });
    expect(scaleToMaxEdge(1, 1, 0)).toEqual({ width: 1, height: 1, scale: 1 });
    expect(fitWithinMaxEdge(3840, 1080, 1280)).toEqual({ width: 1280, height: 360 });
    expect(fitWithinMaxEdge(0, 0, 100)).toEqual({ width: 1, height: 1 });
  });

  test("crop helper clamps intersection and returns null without overlap", () => {
    expect(clampCropRect({ width: 100, height: 80 }, { x: -10, y: 10, width: 30, height: 20 })).toEqual({
      x: 0,
      y: 10,
      width: 20,
      height: 20,
    });
    expect(clampCropRect({ width: 100, height: 80 }, { x: 90, y: 70, width: 50, height: 50 })).toEqual({
      x: 90,
      y: 70,
      width: 10,
      height: 10,
    });
    expect(clampCropRect({ width: 100, height: 80 }, { x: 200, y: 0, width: 10, height: 10 })).toBeNull();
    expect(clampCropRect({ width: 100, height: 80 }, { x: 10, y: 10, width: 0, height: 5 })).toBeNull();
  });

  test("capture script embeds PrintWindow and parses results", () => {
    expect(CAPTURE_SCRIPT).toContain("PrintWindow");
    expect(CAPTURE_SCRIPT).toContain("CopyFromScreen");
    expect(CAPTURE_SCRIPT).toContain("PW_RENDERFULLCONTENT");
    expect(CAPTURE_SCRIPT).toContain("sourceWidth");
    const result = parseCaptureResult({
      pngBase64: "iVBORw0KGgo=",
      width: 800,
      height: 600,
      originX: -10,
      originY: 20,
      zIndex: 3,
    });
    expect(result).toEqual({
      pngBase64: "iVBORw0KGgo=",
      width: 800,
      height: 600,
      sourceWidth: 800,
      sourceHeight: 600,
      originX: -10,
      originY: 20,
      zIndex: 3,
    });
    const scaled = parseCaptureResult({
      pngBase64: "iVBORw0KGgo=",
      width: 1280,
      height: 640,
      sourceWidth: 2000,
      sourceHeight: 1000,
      originX: 100,
      originY: 50,
    });
    expect(mapScreenshotPoint(scaled, 640, 320)).toEqual({ x: 1100, y: 550 });
    expectComputerUseError(
      () => mapScreenshotPoint(scaled, 1281, 0),
      "bounds_changed",
    );
    expectComputerUseError(() => parseCaptureResult({ pngBase64: "", width: 1, height: 1 }), "internal");
    expectComputerUseError(
      () => parseCaptureResult({ pngBase64: "x", width: 0, height: 1, originX: 0, originY: 0 }),
      "internal",
    );
  });
});

describe("overlay helpers", () => {
  test("virtual screen layout unions monitors including negative origins", () => {
    const screen = virtualScreenBounds([
      { x: 0, y: 0, width: 1920, height: 1080 },
      { x: -1280, y: 200, width: 1280, height: 1024 },
      { x: 1920, y: 0, width: 0, height: 100 },
    ]);
    expect(screen).toEqual({ x: -1280, y: 0, width: 3200, height: 1224 });
    expect(virtualScreenBounds([])).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    expect(normalizeVirtualScreen({ x: 1.4, y: -2.6, width: -5, height: 10.2 })).toEqual({
      x: 1,
      y: -3,
      width: 0,
      height: 10,
    });
    expect(displayWindowBounds(screen)).toEqual(screen);
  });

  test("cursor clamping and hotspot positioning", () => {
    const screen = { x: -1280, y: 0, width: 3200, height: 1224 };
    expect(clampPointToVirtualScreen({ x: -5000, y: 5000 }, screen)).toEqual({ x: -1280, y: 1223 });
    expect(clampPointToVirtualScreen({ x: 100, y: 100 }, screen)).toEqual({ x: 100, y: 100 });
    expect(clampPointToVirtualScreen({ x: 5, y: 6 }, { x: 0, y: 0, width: 0, height: 0 })).toEqual({
      x: 0,
      y: 0,
    });
    expect(positionForHotspot({ x: 100, y: 50 }, 32, 32, 4, 6)).toEqual({
      x: 96,
      y: 44,
      width: 32,
      height: 32,
    });
    expect(positionForHotspot({ x: 10.4, y: 10.6 }, 24, 24)).toEqual({
      x: 10,
      y: 11,
      width: 24,
      height: 24,
    });
  });

  test("RGBA converts to premultiplied BGRA and frames validate", () => {
    const bgra = rgbaToPremultipliedBgra(new Uint8Array([255, 128, 0, 128, 10, 20, 30, 0]), 2, 1);
    expect([...bgra]).toEqual([0, 64, 128, 128, 0, 0, 0, 0]);
    expectComputerUseError(() => rgbaToPremultipliedBgra(new Uint8Array(3), 1, 1), "invalid_params");
    const frame = blankFrame(2, 3);
    expect(frame.width).toBe(2);
    expect(frame.height).toBe(3);
    expect(frame.rgba.byteLength).toBe(24);
    expect(() => validateOverlayFrame(frame)).not.toThrow();
    expectComputerUseError(
      () => validateOverlayFrame({ width: 2, height: 2, rgba: new Uint8Array(4) }),
      "invalid_params",
    );
    expect(OVERLAY_WINDOW_CLASS.length).toBeGreaterThan(0);
  });
});

describe("global Escape monitor", () => {
  test("physical escape filter rejects injected keys and non-keydown events", () => {
    expect(isPhysicalEscapeEvent(0x0100, 0x1b, 0)).toBe(true);
    expect(isPhysicalEscapeEvent(0x0104, 0x1b, 0)).toBe(true);
    expect(isPhysicalEscapeEvent(0x0100, 0x1b, 0x10)).toBe(false);
    expect(isPhysicalEscapeEvent(0x0100, 0x1b, 0x01)).toBe(true);
    expect(isPhysicalEscapeEvent(0x0100, 0x41, 0)).toBe(false);
    expect(isPhysicalEscapeEvent(0x0101, 0x1b, 0)).toBe(false);
    expect(isPhysicalEscapeEvent(0x0105, 0x1b, 0)).toBe(false);
    expect(isPhysicalEscapeEvent(0x0200, 0x1b, 0)).toBe(false);
  });

  test("Linux install returns a no-op stop function", () => {
    if (process.platform === "win32") return;
    expect(isGlobalEscapeMonitorSupported()).toBe(false);
    let called = 0;
    const stop = installGlobalEscapeMonitor(() => {
      called += 1;
    });
    expect(typeof stop).toBe("function");
    expect(() => stop()).not.toThrow();
    expect(called).toBe(0);
  });
});

describe("Windows backend pure helpers", () => {
  const baseWindow: EnumeratedWindow = {
    id: 101,
    app: "C:\\Program Files\\App\\app.exe",
    title: "App",
    bounds: { x: 10, y: 20, w: 800, h: 600 },
    visible: true,
    minimized: false,
    className: "AppWindow",
    processId: 42,
  };

  test("window filtering excludes hidden, empty, zero-sized and overlay windows", () => {
    expect(shouldIncludeWindow(baseWindow)).toBe(true);
    expect(shouldIncludeWindow({ ...baseWindow, visible: false })).toBe(false);
    expect(shouldIncludeWindow({ ...baseWindow, title: "   " })).toBe(false);
    expect(shouldIncludeWindow({ ...baseWindow, bounds: { x: 0, y: 0, w: 0, h: 100 } })).toBe(false);
    expect(shouldIncludeWindow({ ...baseWindow, className: OVERLAY_WINDOW_CLASS })).toBe(false);
    const filtered = filterWindows([
      baseWindow,
      { ...baseWindow, id: 102, visible: false },
      { ...baseWindow, id: 103, title: "Second" },
    ]);
    expect(filtered.map((w) => w.id)).toEqual([101, 103]);
    expect(windowToRef(baseWindow)).toEqual({
      app: baseWindow.app,
      id: 101,
      title: "App",
    });
  });

  test("safety helpers identify locked/security targets and blocked names", () => {
    expect(executableBasename("C:\\Windows\\System32\\LockApp.exe")).toBe("lockapp.exe");
    expect(executableBasename("process:C:\\Windows\\System32\\logonui.exe")).toBe("logonui.exe");
    expect(isLockedWindowApp("C:\\Windows\\System32\\LockApp.exe", "Lock")).toBe(true);
    expect(isLockedWindowApp("C:\\Windows\\System32\\LogonUI.exe")).toBe(true);
    expect(isLockedWindowApp(baseWindow.app, "Windows Security")).toBe(true);
    expect(isLockedWindowApp(baseWindow.app, "Lock Screen")).toBe(true);
    expect(isLockedWindowApp(baseWindow.app, "Calculator")).toBe(false);
    expect(isLockedDesktopWindows([baseWindow])).toBe(false);
    expect(
      isLockedDesktopWindows([
        baseWindow,
        { ...baseWindow, id: 7, app: "C:\\Windows\\System32\\LogonUI.exe", visible: false },
      ]),
    ).toBe(false);
    expect(
      isLockedDesktopWindows([
        baseWindow,
        { ...baseWindow, id: 8, app: "C:\\Windows\\System32\\LockApp.exe", visible: true },
      ]),
    ).toBe(true);
  });

  test("element identity comparison rejects renamed or rerolled targets", () => {
    const expected = { role: "ControlType.Button", name: "Save" };
    expect(sameElementIdentity(expected, { ...expected })).toBe(true);
    expect(sameElementIdentity(expected, { ...expected, name: "Delete" })).toBe(false);
    expect(sameElementIdentity(expected, { ...expected, role: "ControlType.Edit" })).toBe(false);
  });

  test("element invoke fallback is limited to plain left single-click", () => {
    expect(canUseElementInvokeFallback("left", 1)).toBe(true);
    expect(canUseElementInvokeFallback("left", 2)).toBe(false);
    expect(canUseElementInvokeFallback("right", 1)).toBe(false);
    expect(canUseElementInvokeFallback("middle", 1)).toBe(false);
  });

  test("element clicks require the fresh center inside both target window and virtual screen", () => {
    const windowRect = { x: 100, y: 50, w: 800, h: 600 };
    const screen = { x: 0, y: 0, width: 1920, height: 1080 };
    expect(elementCenterIsClickable({ x: 200, y: 100, width: 100, height: 40 }, windowRect, screen)).toBe(true);
    expect(elementCenterIsClickable({ x: 900, y: 100, width: 100, height: 40 }, windowRect, screen)).toBe(false);
    expect(elementCenterIsClickable({ x: -500, y: 100, width: 100, height: 40 }, windowRect, screen)).toBe(false);
    expect(elementCenterIsClickable({ x: 200, y: 100, width: 0, height: 40 }, windowRect, screen)).toBe(false);
    expect(elementCenterIsClickable({ x: 2000, y: 100, width: 100, height: 40 }, windowRect, screen)).toBe(false);
  });

  test("window-relative points convert to screen coordinates and validate bounds", () => {
    const rect = { width: 800, height: 600, originX: 100, originY: 50 };
    expect(windowPointToScreen(rect, 0, 0)).toEqual({ x: 100, y: 50 });
    expect(windowPointToScreen(rect, 799, 599)).toEqual({ x: 899, y: 649 });
    expectComputerUseError(() => windowPointToScreen(rect, -1, 0), "bounds_changed");
    expectComputerUseError(() => windowPointToScreen(rect, 801, 10), "bounds_changed");
    expectComputerUseError(() => windowPointToScreen(rect, Number.NaN, 1), "invalid_params");
  });

  test("WindowsBackend constructor is unsupported on non-Windows hosts", () => {
    if (process.platform === "win32") return;
    expectComputerUseError(() => new WindowsBackend(), "unsupported");
  });
});
