import type {
  ActivateWindowInput,
  AudioRecordingResult,
  ClickElementInput,
  ClickInput,
  ComputerUseBackend,
  DragInput,
  GetWindowInput,
  GetWindowStateInput,
  LaunchAppInput,
  ListAppsApp,
  MouseButton,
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
} from "../core/types.ts";
import { ComputerUseError, errorMessage } from "../core/types.ts";

export interface TextContent {
  type: "text";
  text: string;
}

export interface ImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

export type ToolContent = TextContent | ImageContent;

export interface CallToolResult {
  content: ToolContent[];
  structuredContent?: WindowState;
  isError: boolean;
}

export interface ToolHandlers {
  call(name: string, args?: unknown): Promise<CallToolResult>;
}

type Jsonish = string | number | boolean | null | Jsonish[] | { [key: string]: Jsonish };
type ArgsRecord = Record<string, Jsonish>;
type ToolResult =
  | void
  | WindowRef
  | WindowRef[]
  | ListAppsApp[]
  | WindowState
  | AudioRecordingResult
  | { ok: true };

function recordOf(value: unknown, label: string): ArgsRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ComputerUseError("invalid_params", `${label} must be an object`);
  }
  return value as ArgsRecord;
}

function optionalValue(record: ArgsRecord, key: string): Jsonish | undefined {
  const value = record[key];
  return value === null ? undefined : value;
}

function requireString(record: ArgsRecord, key: string, label = key): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new ComputerUseError("invalid_params", `${label} must be a string`);
  }
  return value;
}

function requireNonEmptyString(record: ArgsRecord, key: string, label = key): string {
  const value = requireString(record, key, label);
  if (value.length === 0) {
    throw new ComputerUseError("invalid_params", `${label} must not be empty`);
  }
  return value;
}

function optionalString(record: ArgsRecord, key: string, label = key): string | undefined {
  const value = optionalValue(record, key);
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new ComputerUseError("invalid_params", `${label} must be a string`);
  }
  return value;
}

function requireFiniteNumber(record: ArgsRecord, key: string, label = key): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ComputerUseError("invalid_params", `${label} must be a finite number`);
  }
  return value;
}

function optionalFiniteNumber(record: ArgsRecord, key: string, label = key): number | undefined {
  const value = optionalValue(record, key);
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ComputerUseError("invalid_params", `${label} must be a finite number`);
  }
  return value;
}

function requireIndex(record: ArgsRecord, key: string, label = key): number {
  const value = requireFiniteNumber(record, key, label);
  if (!Number.isInteger(value) || value < 0) {
    throw new ComputerUseError("invalid_params", `${label} must be a non-negative integer`);
  }
  return value;
}

function optionalIndex(record: ArgsRecord, key: string, label = key): number | undefined {
  const value = optionalFiniteNumber(record, key, label);
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 0) {
    throw new ComputerUseError("invalid_params", `${label} must be a non-negative integer`);
  }
  return value;
}

function optionalBoolean(record: ArgsRecord, key: string, label = key): boolean | undefined {
  const value = optionalValue(record, key);
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new ComputerUseError("invalid_params", `${label} must be a boolean`);
  }
  return value;
}

function optionalPositiveInteger(record: ArgsRecord, key: string, label = key): number | undefined {
  const value = optionalFiniteNumber(record, key, label);
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 1) {
    throw new ComputerUseError("invalid_params", `${label} must be an integer >= 1`);
  }
  return value;
}

function decodeWindowRef(value: unknown, label = "window"): WindowRef {
  const record = recordOf(value, label);
  const app = requireNonEmptyString(record, "app", `${label}.app`);
  const id = requireFiniteNumber(record, "id", `${label}.id`);
  const title = optionalString(record, "title", `${label}.title`);
  const window: WindowRef = { app, id };
  if (title !== undefined) window.title = title;
  return window;
}

function requireWindowRef(record: ArgsRecord, key = "window"): WindowRef {
  return decodeWindowRef(record[key], key);
}

function normalizeMouseButton(value: MouseButton | string): MouseButton {
  const normalized = value.toLowerCase();
  switch (normalized) {
    case "left":
    case "l":
      return "left";
    case "right":
    case "r":
      return "right";
    case "middle":
    case "m":
      return "middle";
    default:
      throw new ComputerUseError("invalid_params", `invalid mouse_button: ${value}`);
  }
}

function optionalMouseButton(record: ArgsRecord, key = "mouse_button"): MouseButton | undefined {
  const value = optionalValue(record, key);
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new ComputerUseError("invalid_params", `${key} must be a string`);
  }
  return normalizeMouseButton(value);
}

function optionalScreenshotId(record: ArgsRecord): string | undefined {
  const direct = optionalString(record, "screenshotId", "screenshotId");
  if (direct !== undefined) return direct;
  return optionalString(record, "screenshot_id", "screenshot_id");
}

function appendOptional<T extends object, K extends keyof T>(
  target: T,
  key: K,
  value: T[K] | undefined,
): void {
  if (value !== undefined) target[key] = value;
}

async function invoke(backend: ComputerUseBackend, name: string, args: unknown): Promise<ToolResult> {
  switch (name) {
    case "list_apps":
    case "list_windows":
    case "end_turn":
      recordOf(args, "arguments");
      break;
    default:
      break;
  }

  switch (name) {
    case "list_apps":
      return backend.listApps();
    case "list_windows":
      return backend.listWindows();
    case "get_window": {
      const record = recordOf(args, "arguments");
      const input: GetWindowInput = { id: requireFiniteNumber(record, "id") };
      appendOptional(input, "app", optionalString(record, "app"));
      return backend.getWindow(input);
    }
    case "launch_app": {
      const record = recordOf(args, "arguments");
      const input: LaunchAppInput = { app: requireNonEmptyString(record, "app") };
      return backend.launchApp(input);
    }
    case "get_window_state": {
      const record = recordOf(args, "arguments");
      const input: GetWindowStateInput = {
        window: requireWindowRef(record),
        include_screenshot: optionalBoolean(record, "include_screenshot") ?? true,
        include_text: optionalBoolean(record, "include_text") ?? false,
      };
      appendOptional(input, "disable_diff", optionalBoolean(record, "disable_diff"));
      return backend.getWindowState(input);
    }
    case "click": {
      const record = recordOf(args, "arguments");
      const window = requireWindowRef(record);
      const elementIndex = optionalIndex(record, "element_index");
      const x = optionalFiniteNumber(record, "x");
      const y = optionalFiniteNumber(record, "y");
      if (elementIndex === undefined && (x === undefined || y === undefined)) {
        throw new ComputerUseError(
          "invalid_params",
          "click requires either element_index or both x and y",
        );
      }
      if ((x === undefined) !== (y === undefined)) {
        throw new ComputerUseError("invalid_params", "click requires both x and y");
      }
      const input: ClickInput = {
        window,
        click_count: optionalPositiveInteger(record, "click_count") ?? 1,
      };
      appendOptional(input, "element_index", elementIndex);
      appendOptional(input, "x", x);
      appendOptional(input, "y", y);
      appendOptional(input, "mouse_button", optionalMouseButton(record));
      appendOptional(input, "screenshotId", optionalScreenshotId(record));
      return backend.click(input);
    }
    case "click_element": {
      const record = recordOf(args, "arguments");
      const input: ClickElementInput = {
        window: requireWindowRef(record),
        element_index: requireIndex(record, "element_index"),
        click_count: optionalPositiveInteger(record, "click_count") ?? 1,
      };
      appendOptional(input, "mouse_button", optionalMouseButton(record));
      return backend.clickElement(input);
    }
    case "press_key": {
      const record = recordOf(args, "arguments");
      const input: PressKeyInput = {
        window: requireWindowRef(record),
        key: requireNonEmptyString(record, "key"),
      };
      return backend.pressKey(input);
    }
    case "type_text": {
      const record = recordOf(args, "arguments");
      const input: TypeTextInput = {
        window: requireWindowRef(record),
        text: requireString(record, "text"),
      };
      return backend.typeText(input);
    }
    case "scroll": {
      const record = recordOf(args, "arguments");
      const input: ScrollInput = {
        window: requireWindowRef(record),
        x: requireFiniteNumber(record, "x"),
        y: requireFiniteNumber(record, "y"),
        scrollX: requireFiniteNumber(record, "scrollX"),
        scrollY: requireFiniteNumber(record, "scrollY"),
      };
      appendOptional(input, "screenshotId", optionalScreenshotId(record));
      return backend.scroll(input);
    }
    case "drag": {
      const record = recordOf(args, "arguments");
      const input: DragInput = {
        window: requireWindowRef(record),
        from_x: requireFiniteNumber(record, "from_x"),
        from_y: requireFiniteNumber(record, "from_y"),
        to_x: requireFiniteNumber(record, "to_x"),
        to_y: requireFiniteNumber(record, "to_y"),
      };
      appendOptional(input, "screenshotId", optionalScreenshotId(record));
      return backend.drag(input);
    }
    case "set_value": {
      const record = recordOf(args, "arguments");
      const input: SetValueInput = {
        window: requireWindowRef(record),
        element_index: requireIndex(record, "element_index"),
        value: requireString(record, "value"),
      };
      return backend.setValue(input);
    }
    case "perform_secondary_action": {
      const record = recordOf(args, "arguments");
      const input: PerformSecondaryActionInput = {
        window: requireWindowRef(record),
        element_index: requireIndex(record, "element_index"),
        action: requireNonEmptyString(record, "action"),
      };
      return backend.performSecondaryAction(input);
    }
    case "activate_window": {
      const record = recordOf(args, "arguments");
      const input: ActivateWindowInput = { window: requireWindowRef(record) };
      return backend.activateWindow(input);
    }
    case "move": {
      const record = recordOf(args, "arguments");
      const input: MoveInput = {
        window: requireWindowRef(record),
        x: requireFiniteNumber(record, "x"),
        y: requireFiniteNumber(record, "y"),
      };
      appendOptional(input, "screenshotId", optionalScreenshotId(record));
      return backend.move(input);
    }
    case "paste": {
      const record = recordOf(args, "arguments");
      const input: PasteInput = {
        window: requireWindowRef(record),
        text: requireString(record, "text"),
      };
      return backend.paste(input);
    }
    case "select_text": {
      const record = recordOf(args, "arguments");
      const input: SelectTextInput = {
        window: requireWindowRef(record),
        x: requireFiniteNumber(record, "x"),
        y: requireFiniteNumber(record, "y"),
        to_x: requireFiniteNumber(record, "to_x"),
        to_y: requireFiniteNumber(record, "to_y"),
      };
      appendOptional(input, "screenshotId", optionalScreenshotId(record));
      return backend.selectText(input);
    }
    case "end_turn":
      await backend.endTurn();
      return { ok: true };
    case "start_audio_recording": {
      const record = recordOf(args, "arguments");
      const input: StartAudioRecordingInput = {};
      appendOptional(input, "max_duration_ms", optionalPositiveInteger(record, "max_duration_ms"));
      const start = backend.startAudioRecording;
      if (!backend.capabilities().audio || typeof start !== "function") {
        throw new ComputerUseError("unsupported", "audio recording is not supported by this backend");
      }
      await start.call(backend, input);
      return { ok: true };
    }
    case "stop_audio_recording": {
      recordOf(args, "arguments");
      const stop = backend.stopAudioRecording;
      if (!backend.capabilities().audio || typeof stop !== "function") {
        throw new ComputerUseError("unsupported", "audio recording is not supported by this backend");
      }
      const result: AudioRecordingResult = await stop.call(backend);
      return result;
    }
    default:
      throw new ComputerUseError("invalid_params", `unknown tool: ${name}`);
  }
}

interface ParsedDataUrl {
  mimeType: string;
  data: string;
}

export function parseDataUrl(url: string): ParsedDataUrl | null {
  const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(url);
  if (!match) return null;
  const mimeType = match[1] && match[1].length > 0 ? match[1] : "application/octet-stream";
  const payload = match[3] ?? "";
  if (match[2]) return { mimeType, data: payload };
  return { mimeType, data: Buffer.from(payload, "utf8").toString("base64") };
}

function errorResult(error: unknown): CallToolResult {
  if (error instanceof ComputerUseError) {
    return {
      content: [{ type: "text", text: `${error.code}: ${error.message}` }],
      isError: true,
    };
  }
  return {
    content: [{ type: "text", text: `internal: ${errorMessage(error)}` }],
    isError: true,
  };
}

function successResult(name: string, result: ToolResult): CallToolResult {
  if (name === "get_window_state") {
    const state = result as WindowState;
    const content: ToolContent[] = [{ type: "text", text: JSON.stringify(state) }];
    for (const screenshot of state.screenshots) {
      const parsed = parseDataUrl(screenshot.url);
      if (parsed) {
        content.push({ type: "image", data: parsed.data, mimeType: parsed.mimeType });
      }
    }
    return { content, structuredContent: state, isError: false };
  }
  const payload = result === undefined ? { ok: true } : result;
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    isError: false,
  };
}

export function createToolHandlers(backend: ComputerUseBackend): ToolHandlers {
  return {
    async call(name: string, args: unknown = {}): Promise<CallToolResult> {
      try {
        const result = await invoke(backend, name, args);
        return successResult(name, result);
      } catch (error) {
        return errorResult(error);
      }
    },
  };
}

export async function callTool(
  backend: ComputerUseBackend,
  name: string,
  args: unknown = {},
): Promise<CallToolResult> {
  return createToolHandlers(backend).call(name, args);
}
