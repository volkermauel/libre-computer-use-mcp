import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { defaultConfig, loadConfig } from "../src/core/config.ts";
import { ElementCache, ScreenshotCache, parseAccessibilityTree, windowKey } from "../src/core/cache.ts";
import { TurnSession, interruptMarkerPath, safePathSegment } from "../src/core/session.ts";
import { ApprovalStore, SafetyPolicy, isBlockedExecutable, isWindowsKeyChord } from "../src/core/policy.ts";
import { ComputerUseError } from "../src/core/types.ts";
import { GuardedBackend } from "../src/core/guarded-backend.ts";
import { MockBackend } from "../src/backend/mock.ts";

describe("config", () => {
  test("defaults and env overrides", () => {
    const base = defaultConfig();
    expect(base.idleCleanupMs).toBe(30_000);
    const cfg = loadConfig({
      LIBRE_CUA_BACKEND: "mock",
      LIBRE_CUA_OVERLAY: "0",
      LIBRE_CUA_ENABLE_AUDIO: "1",
      LIBRE_CUA_MAX_TREE_NODES: "50",
      LIBRE_CUA_HOME: "/tmp/libre-computer-use-home",
    });
    expect(cfg.backend).toBe("mock");
    expect(cfg.overlayEnabled).toBe(false);
    expect(cfg.audioEnabled).toBe(true);
    expect(cfg.maxTreeNodes).toBe(50);
    expect(cfg.interruptDir).toContain("libre-computer-use-home");
    expect(cfg.blockedExecutables).toContain("windowsterminal.exe");
  });

  test("loadConfig only reads the provided env object", () => {
    const previous = process.env.LIBRE_CUA_ENABLE_AUDIO;
    process.env.LIBRE_CUA_ENABLE_AUDIO = "1";
    try {
      expect(loadConfig({}).audioEnabled).toBe(false);
      expect(loadConfig({ LIBRE_CUA_ENABLE_AUDIO: "1" }).audioEnabled).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.LIBRE_CUA_ENABLE_AUDIO;
      else process.env.LIBRE_CUA_ENABLE_AUDIO = previous;
    }
  });
});

describe("caches", () => {
  const win = { app: "C:\\app.exe", id: 7 };

  test("screenshot cache scopes ids to window/observation and expires", () => {
    let now = 1000;
    const cache = new ScreenshotCache({ ttlMs: 100, now: () => now });
    cache.put(win, [{ id: "s1", url: "data:image/png;base64,AA==", zIndex: 0 }]);
    expect(cache.get(win, "s1").zIndex).toBe(0);
    expect(() => cache.get({ ...win, id: 8 }, "s1")).toThrow(ComputerUseError);
    cache.put(win, [{ id: "s2", url: "data:image/png;base64,AA==", zIndex: 0 }]);
    expect(() => cache.get(win, "s1")).toThrow(ComputerUseError);
    expect(cache.get(win, "s2").zIndex).toBe(0);
    now += 101;
    expect(cache.size).toBe(0);
    expect(() => cache.get(win, "s2")).toThrow(ComputerUseError);
  });

  test("parses accessibility tree lines into element records", () => {
    const records = parseAccessibilityTree('window "Untitled" [0]\n  edit "Text editor" [1]');
    expect(records).toHaveLength(2);
    expect(records[1]).toMatchObject({ index: 1, role: "edit", name: "Text editor" });
    expect(records[1]?.fingerprint).toContain("Text editor");
  });

  test("element cache rejects stale/missing indexes", () => {
    const cache = new ElementCache();
    const rev = cache.put(win, [{ index: 0, role: "button", name: "OK", actions: ["Invoke"] }]);
    expect(cache.get(win, 0).name).toBe("OK");
    expect(cache.get(win, 0, rev).actions).toEqual(["Invoke"]);
    expect(() => cache.get(win, 1)).toThrow(ComputerUseError);
    expect(() => cache.get(win, 0, rev + 1)).toThrow(ComputerUseError);
    expect(cache.revision(win)).toBe(rev);
    expect(windowKey(win)).toContain("\u0000");
  });
});

describe("session", () => {
  test("interrupt blocks calls until next turn and writes marker", () => {
    const dir = `/tmp/cua-test-interrupt-${Date.now()}`;
    const session = new TurnSession();
    const marker = { home: dir, conversationId: "conv/1", turnId: "turn 2" };
    session.beginTurn("conv/1:turn 2", marker);
    expect(session.state.active).toBe(true);
    session.interrupt("physical_escape");
    expect(session.isInterrupted()).toBe(true);
    expect(() => session.assertActive()).toThrow(ComputerUseError);
    expect(interruptMarkerPath(marker)).toContain("conv_1");
    expect(safePathSegment("turn 2")).toBe("turn_2");
    session.beginTurn("next");
    expect(() => session.assertActive()).not.toThrow();
    session.interrupt("physical_escape");
    session.endTurn();
    expect(session.isInterrupted()).toBe(false);
    expect(() => session.assertActive()).not.toThrow();
  });
});

describe("policy", () => {
  test("blocks terminals, password managers and Windows key chords", () => {
    const policy = new SafetyPolicy({ blockedExecutables: ["windowsterminal.exe", "cmd.exe", "pwsh.exe"] });
    expect(() => policy.checkWindow({ app: "C:\\Windows\\System32\\cmd.exe", id: 1 })).toThrow(ComputerUseError);
    expect(() => policy.checkWindow({ app: "C:\\Program Files\\Bitwarden\\Bitwarden.exe", id: 2 })).toThrow(ComputerUseError);
    expect(() => policy.checkWindow({ app: "C:\\Program Files\\App\\app.exe", id: 3, title: "Calculator" })).not.toThrow();
    expect(() => policy.checkLaunch("C:\\Windows\\System32\\WindowsTerminal.exe")).toThrow(ComputerUseError);
    expect(() => policy.checkKeyChord("Control_L+Shift_L+period")).not.toThrow();
    expect(() => policy.checkKeyChord("Win+r")).toThrow(ComputerUseError);
    expect(() => policy.checkKeyChord("Meta_L+Tab")).toThrow(ComputerUseError);
    expect(isWindowsKeyChord("Win+r")).toBe(true);
    expect(isWindowsKeyChord("Control_L+a")).toBe(false);
    expect(isBlockedExecutable("process:C:\\Windows\\System32\\powershell.exe", [])).toBe(true);
    for (const name of ["cmd", "powershell", "pwsh", "wt", "C:\\Windows\\System32\\cmd", "cmd.exe.", "cmd.exe "]) {
      expect(isBlockedExecutable(name, [])).toBe(true);
    }
    expect(isBlockedExecutable("calc", defaultConfig().blockedExecutables)).toBe(false);
  });

  test("approval store tracks and revokes", () => {
    const store = new ApprovalStore();
    store.approve("C:\\app.exe");
    expect(store.isApproved("C:\\app.exe")).toBe(true);
    store.revokeAll();
    expect(store.isApproved("C:\\app.exe")).toBe(false);
    expect(() => store.assertApproved("C:\\app.exe", true)).toThrow(ComputerUseError);
  });
});

describe("guarded backend", () => {
  test("enforces observation-scoped handles and invalidates after action", async () => {
    const cfg = { ...defaultConfig(), requireApproval: false };
    const backend = new GuardedBackend(new MockBackend(), cfg);
    const windows = await backend.listWindows();
    const win = windows[0];
    if (!win) throw new Error("mock window missing");
    await expect(backend.clickElement({ window: win, element_index: 0 })).rejects.toThrow(ComputerUseError);
    const state = await backend.getWindowState({ window: win, include_text: true });
    expect(state.screenshots.length).toBe(1);
    const shot = state.screenshots[0];
    if (!shot) throw new Error("mock screenshot missing");
    expect(backend.elements.get(win, 0).name).toBe("Text editor");
    expect(() => backend.screenshots.get(win, shot.id)).not.toThrow();
    const second = await backend.getWindowState({ window: win, include_text: true });
    expect(second.screenshots[0]?.id).not.toBe(shot.id);
    expect(() => backend.screenshots.get(win, shot.id)).toThrow(ComputerUseError);
    const freshShot = second.screenshots[0];
    if (!freshShot) throw new Error("second mock screenshot missing");
    await backend.click({ window: win, x: 10, y: 10, screenshotId: freshShot.id });
    expect(() => backend.screenshots.get(win, freshShot.id)).toThrow(ComputerUseError);
    await expect(backend.pressKey({ window: win, key: "Win+r" })).rejects.toThrow(ComputerUseError);
    await backend.endTurn();
    expect(backend.session.state.active).toBe(false);
  });

  test("an interrupted turn rejects calls until end_turn clears it", async () => {
    const cfg = { ...defaultConfig(), requireApproval: false };
    const interruptDir = `/tmp/libre-cua-interrupt-${Date.now()}`;
    const backend = new GuardedBackend(new MockBackend(), { ...cfg, interruptDir });
    await backend.listWindows();
    expect(backend.session.state.active).toBe(true);
    backend.session.interrupt("physical_escape");
    const markerPath = interruptMarkerPath({ home: interruptDir, interruptDir, conversationId: "mcp", turnId: "turn-1" });
    expect(existsSync(markerPath)).toBe(true);
    await expect(backend.listWindows()).rejects.toThrow(ComputerUseError);
    await backend.endTurn();
    expect(existsSync(markerPath)).toBe(false);
    await expect(backend.listWindows()).resolves.toHaveLength(1);
    expect(backend.session.state.interrupted).toBe(false);
    expect(backend.session.state.active).toBe(true);
  });

  test("rejects spoofed window app in mock backend", async () => {
    const cfg = { ...defaultConfig(), requireApproval: false };
    const mock = new MockBackend([
      {
        id: 5,
        app: "C:\\Windows\\System32\\cmd.exe",
        title: "Command Prompt",
        bounds: { x: 0, y: 0, width: 100, height: 100 },
      },
      {
        id: 6,
        app: "C:\\Windows\\System32\\notepad.exe",
        title: "Notepad",
        bounds: { x: 0, y: 0, width: 100, height: 100 },
      },
    ]);
    const backend = new GuardedBackend(mock, cfg);
    await expect(
      backend.click({ window: { app: "C:\\Windows\\System32\\notepad.exe", id: 5 }, x: 1, y: 1 }),
    ).rejects.toThrow(ComputerUseError);
  });
});
