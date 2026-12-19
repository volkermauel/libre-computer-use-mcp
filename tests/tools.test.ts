import { describe, expect, test } from "bun:test";
import { MockBackend } from "../src/backend/mock.ts";
import type {
  BackendCapabilities,
  ClickElementInput,
  ClickInput,
  ComputerUseBackend,
} from "../src/core/types.ts";
import { TOOL_DEFINITIONS, toolDefinition } from "../src/tools/definitions.ts";
import { callTool, createToolHandlers, parseDataUrl } from "../src/tools/handlers.ts";
import type { CallToolResult } from "../src/tools/handlers.ts";
import type { ToolName } from "../src/core/types.ts";

const EXPECTED_TOOL_NAMES: ToolName[] = [
  "list_apps",
  "list_windows",
  "get_window",
  "launch_app",
  "get_window_state",
  "click",
  "click_element",
  "press_key",
  "type_text",
  "scroll",
  "drag",
  "set_value",
  "perform_secondary_action",
  "activate_window",
  "move",
  "paste",
  "select_text",
  "end_turn",
  "start_audio_recording",
  "stop_audio_recording",
];

const WINDOW = { app: "C:\\Windows\\System32\\notepad.exe", id: 1001 };
const WINDOW_ARGS = { window: WINDOW };

function resultText(result: CallToolResult): string {
  const first = result.content[0];
  if (!first || first.type !== "text") throw new Error("expected text content");
  return first.text;
}

class SpyBackend extends MockBackend {
  clicks: ClickInput[] = [];
  elementClicks: ClickElementInput[] = [];

  override async click(input: ClickInput): Promise<void> {
    this.clicks.push(input);
    await super.click(input);
  }

  override async clickElement(input: ClickElementInput): Promise<void> {
    this.elementClicks.push(input);
    await super.clickElement(input);
  }
}

class NoAudioBackend extends MockBackend {
  override capabilities(): BackendCapabilities {
    return { ...super.capabilities(), audio: false };
  }
}

class ThrowingBackend extends MockBackend {
  override async listWindows(): Promise<never> {
    throw new Error("boom");
  }
}

describe("tool definitions", () => {
  test("cover every ToolName exactly once", () => {
    const names = TOOL_DEFINITIONS.map((definition) => definition.name);
    expect(names).toEqual(EXPECTED_TOOL_NAMES);
    expect(new Set(names).size).toBe(names.length);
    for (const definition of TOOL_DEFINITIONS) {
      expect(definition.description.length).toBeGreaterThan(0);
      expect(definition.inputSchema["type"]).toBe("object");
      expect(toolDefinition(definition.name)).toBe(definition);
    }
    expect(toolDefinition("not_a_tool")).toBeUndefined();
  });

  test("window schema requires app and id, click exposes coordinates and element index", () => {
    const state = toolDefinition("get_window_state");
    const schema = state?.inputSchema as {
      required: string[];
      properties: { window: { required: string[]; properties: Record<string, unknown> } };
    };
    expect(schema.required).toContain("window");
    expect(schema.properties.window.required).toEqual(["app", "id"]);

    const click = toolDefinition("click");
    const clickSchema = click?.inputSchema as {
      properties: Record<string, unknown>;
      required?: string[];
    };
    expect(clickSchema.properties["x"]).toBeDefined();
    expect(clickSchema.properties["y"]).toBeDefined();
    expect(clickSchema.properties["element_index"]).toBeDefined();
    expect(clickSchema.properties["mouse_button"]).toBeDefined();
  });
});

describe("tool handlers happy paths", () => {
  test("read-only window tools return JSON text", async () => {
    const backend = new MockBackend();
    const apps = await callTool(backend, "list_apps", {});
    expect(apps.isError).toBe(false);
    const appsJson = JSON.parse(resultText(apps)) as { id: string; windows: { id: number }[] }[];
    expect(appsJson[0]?.id).toBe(WINDOW.app);
    expect(appsJson[0]?.windows[0]?.id).toBe(1001);

    const windows = await callTool(backend, "list_windows");
    expect(windows.isError).toBe(false);
    const windowsJson = JSON.parse(resultText(windows)) as { id: number }[];
    expect(windowsJson).toHaveLength(1);

    const window = await callTool(backend, "get_window", { id: 1001 });
    expect(window.isError).toBe(false);
    expect(JSON.parse(resultText(window))).toMatchObject({ id: 1001, app: WINDOW.app });
  });

  test("launch_app and end_turn succeed with ok JSON", async () => {
    const backend = new MockBackend();
    const launch = await callTool(backend, "launch_app", { app: "notepad.exe" });
    expect(launch.isError).toBe(false);
    expect(JSON.parse(resultText(launch))).toEqual({ ok: true });

    const end = await callTool(backend, "end_turn", {});
    expect(end.isError).toBe(false);
    expect(JSON.parse(resultText(end))).toEqual({ ok: true });
  });

  test("get_window_state applies defaults and includes image content", async () => {
    const backend = new MockBackend();
    const result = await callTool(backend, "get_window_state", WINDOW_ARGS);
    expect(result.isError).toBe(false);
    expect(result.content.length).toBe(2);
    expect(result.content[1]?.type).toBe("image");
    const state = result.structuredContent;
    expect(state?.screenshots.length).toBe(1);
    expect(state?.accessibility).toBeNull();
  });

  test("action tools accept valid arguments", async () => {
    const backend = new MockBackend();
    const calls: [string, Record<string, unknown>][] = [
      ["click", { ...WINDOW_ARGS, x: 10, y: 20 }],
      ["click", { ...WINDOW_ARGS, element_index: 0 }],
      ["click_element", { ...WINDOW_ARGS, element_index: 0 }],
      ["press_key", { ...WINDOW_ARGS, key: "ENTER" }],
      ["type_text", { ...WINDOW_ARGS, text: "hello" }],
      ["scroll", { ...WINDOW_ARGS, x: 1, y: 2, scrollX: 0, scrollY: -3 }],
      ["drag", { ...WINDOW_ARGS, from_x: 1, from_y: 2, to_x: 3, to_y: 4 }],
      ["set_value", { ...WINDOW_ARGS, element_index: 0, value: "new" }],
      ["perform_secondary_action", { ...WINDOW_ARGS, element_index: 0, action: "expand" }],
      ["activate_window", WINDOW_ARGS],
      ["move", { ...WINDOW_ARGS, x: 5, y: 6 }],
      ["paste", { ...WINDOW_ARGS, text: "pasted" }],
      ["select_text", { ...WINDOW_ARGS, x: 1, y: 2, to_x: 3, to_y: 4 }],
    ];
    for (const [name, args] of calls) {
      const result = await callTool(backend, name, args);
      expect(result.isError, `${name} failed: ${resultText(result)}`).toBe(false);
      expect(JSON.parse(resultText(result))).toEqual({ ok: true });
    }
  });

  test("click normalizes mouse_button aliases and defaults click_count", async () => {
    const backend = new SpyBackend();
    const result = await callTool(backend, "click", {
      ...WINDOW_ARGS,
      x: 10,
      y: 20,
      mouse_button: "r",
      screenshotId: "shot-1",
    });
    expect(result.isError).toBe(false);
    expect(backend.clicks).toHaveLength(1);
    expect(backend.clicks[0]).toMatchObject({
      x: 10,
      y: 20,
      click_count: 1,
      mouse_button: "right",
      screenshotId: "shot-1",
    });

    await callTool(backend, "click_element", {
      ...WINDOW_ARGS,
      element_index: 2,
      click_count: 2,
      mouse_button: "m",
    });
    expect(backend.elementClicks[0]).toMatchObject({
      element_index: 2,
      click_count: 2,
      mouse_button: "middle",
    });
  });

  test("audio recording start/stop round-trips through the backend", async () => {
    const backend = new MockBackend();
    const start = await callTool(backend, "start_audio_recording", { max_duration_ms: 5000 });
    expect(start.isError).toBe(false);
    const stop = await callTool(backend, "stop_audio_recording", {});
    expect(stop.isError).toBe(false);
    const recording = JSON.parse(resultText(stop)) as {
      data_url: string;
      mime_type: string;
      duration_ms: number;
    };
    expect(recording.data_url.startsWith("data:audio/wav;base64,")).toBe(true);
    expect(recording.mime_type).toBe("audio/wav");
  });

  test("audio tools report unsupported when backend lacks capability", async () => {
    const backend = new NoAudioBackend();
    const start = await callTool(backend, "start_audio_recording", {});
    expect(start.isError).toBe(true);
    expect(resultText(start)).toContain("unsupported");
    const stop = await callTool(backend, "stop_audio_recording", {});
    expect(stop.isError).toBe(true);
    expect(resultText(stop)).toContain("unsupported");
  });

  test("audio tools report unsupported when backend methods are missing", async () => {
    const backend: ComputerUseBackend = {
      name: "no-methods",
      capabilities: () => ({
        screenshots: false,
        accessibility: false,
        overlay: false,
        globalEscape: false,
        audio: true,
        backgroundInput: false,
        window3: false,
      }),
      listApps: async () => [],
      listWindows: async () => [],
      getWindow: async () => {
        throw new Error("unused");
      },
      launchApp: async () => {},
      getWindowState: async () => {
        throw new Error("unused");
      },
      click: async () => {},
      clickElement: async () => {},
      pressKey: async () => {},
      typeText: async () => {},
      scroll: async () => {},
      drag: async () => {},
      setValue: async () => {},
      performSecondaryAction: async () => {},
      activateWindow: async () => {},
      move: async () => {},
      paste: async () => {},
      selectText: async () => {},
      endTurn: async () => {},
    };
    const start = await callTool(backend, "start_audio_recording", {});
    expect(start.isError).toBe(true);
    expect(resultText(start)).toContain("unsupported");
    const stop = await callTool(backend, "stop_audio_recording", {});
    expect(stop.isError).toBe(true);
    expect(resultText(stop)).toContain("unsupported");
  });
});

describe("argument validation and error mapping", () => {
  test("rejects non-object arguments", async () => {
    const backend = new MockBackend();
    const result = await callTool(backend, "list_windows", "not-an-object");
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain("invalid_params");
  });

  test("click requires window and coordinates or element_index", async () => {
    const backend = new MockBackend();
    const noWindow = await callTool(backend, "click", { x: 1, y: 2 });
    expect(noWindow.isError).toBe(true);
    expect(resultText(noWindow)).toContain("window");

    const noTarget = await callTool(backend, "click", WINDOW_ARGS);
    expect(noTarget.isError).toBe(true);
    expect(resultText(noTarget)).toContain("invalid_params");

    const onlyX = await callTool(backend, "click", { ...WINDOW_ARGS, x: 5 });
    expect(onlyX.isError).toBe(true);
    expect(resultText(onlyX)).toContain("invalid_params");
  });

  test("validates numeric ranges, finiteness, and field types", async () => {
    const backend = new MockBackend();
    const badClickCount = await callTool(backend, "click", {
      ...WINDOW_ARGS,
      x: 1,
      y: 2,
      click_count: 0,
    });
    expect(badClickCount.isError).toBe(true);
    expect(resultText(badClickCount)).toContain("click_count");

    const badCoords = await callTool(backend, "scroll", {
      ...WINDOW_ARGS,
      x: Number.NaN,
      y: 1,
      scrollX: 0,
      scrollY: 0,
    });
    expect(badCoords.isError).toBe(true);
    expect(resultText(badCoords)).toContain("finite number");

    const badButton = await callTool(backend, "click", {
      ...WINDOW_ARGS,
      x: 1,
      y: 2,
      mouse_button: "sideways",
    });
    expect(badButton.isError).toBe(true);
    expect(resultText(badButton)).toContain("mouse_button");

    const badWindow = await callTool(backend, "activate_window", {
      window: { app: "", id: 1001 },
    });
    expect(badWindow.isError).toBe(true);
    expect(resultText(badWindow)).toContain("window.app");

    const badElement = await callTool(backend, "click_element", {
      ...WINDOW_ARGS,
      element_index: 1.5,
    });
    expect(badElement.isError).toBe(true);
    expect(resultText(badElement)).toContain("element_index");

    const badAudio = await callTool(backend, "start_audio_recording", { max_duration_ms: 0 });
    expect(badAudio.isError).toBe(true);
    expect(resultText(badAudio)).toContain("max_duration_ms");
  });

  test("maps ComputerUseError to isError with code and message", async () => {
    const backend = new MockBackend();
    const result = await callTool(backend, "get_window_state", {
      window: { app: WINDOW.app, id: 999999 },
    });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain("window_not_found");
    expect(resultText(result)).toContain("999999");
    expect(result.structuredContent).toBeUndefined();
  });

  test("maps unexpected errors to internal isError result", async () => {
    const handlers = createToolHandlers(new ThrowingBackend());
    const result = await handlers.call("list_windows", {});
    expect(result.isError).toBe(true);
    expect(resultText(result)).toBe("internal: boom");
  });

  test("end_turn then start_audio_recording surfaces turn_ended", async () => {
    const backend = new MockBackend();
    const end = await callTool(backend, "end_turn", {});
    expect(end.isError).toBe(false);
    const start = await callTool(backend, "start_audio_recording", {});
    expect(start.isError).toBe(true);
    expect(resultText(start)).toContain("turn_ended");
  });

  test("stop_audio_recording without active recording is an invalid_params error", async () => {
    const backend = new MockBackend();
    const result = await callTool(backend, "stop_audio_recording", {});
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain("invalid_params");
  });

  test("unknown tool call returns invalid_params error", async () => {
    const backend = new MockBackend();
    const result = await callTool(backend, "no_such_tool", {});
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain("unknown tool");
  });

  test("parseDataUrl decodes base64 and plain data URLs", () => {
    expect(parseDataUrl("data:image/png;base64,AAAA")).toEqual({
      mimeType: "image/png",
      data: "AAAA",
    });
    expect(parseDataUrl("data:;base64,AAAA")).toEqual({
      mimeType: "application/octet-stream",
      data: "AAAA",
    });
    expect(parseDataUrl("data:text/plain,hi")).toEqual({
      mimeType: "text/plain",
      data: Buffer.from("hi", "utf8").toString("base64"),
    });
    expect(parseDataUrl("https://example.com/image.png")).toBeNull();
  });
});
