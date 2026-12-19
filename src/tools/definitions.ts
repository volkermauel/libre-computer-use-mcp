import type { ToolName } from "../core/types.ts";

export interface ToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: Record<string, unknown>;
}

const WINDOW_SCHEMA: Record<string, unknown> = {
  type: "object",
  description: "Target window reference.",
  properties: {
    app: { type: "string", description: "Application identifier or executable path." },
    id: { type: "number", description: "Native window id." },
    title: { type: "string", description: "Optional window title." },
  },
  required: ["app", "id"],
  additionalProperties: false,
};

const MOUSE_BUTTON_SCHEMA: Record<string, unknown> = {
  type: "string",
  enum: ["left", "right", "middle", "l", "r", "m"],
  description: 'Mouse button; aliases "l", "r", "m" map to left/right/middle.',
};

function objectSchema(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  const schema: Record<string, unknown> = {
    type: "object",
    properties,
  };
  if (required.length > 0) schema.required = required;
  schema.additionalProperties = false;
  return schema;
}

const NO_ARGS_SCHEMA = objectSchema({});

function windowAnd(extra: Record<string, unknown>, required: string[] = []): Record<string, unknown> {
  return objectSchema(
    {
      window: WINDOW_SCHEMA,
      ...extra,
    },
    ["window", ...required],
  );
}

const SCREENSHOT_ID_SCHEMA: Record<string, unknown> = {
  type: "string",
  description: "Screenshot id returned by get_window_state.",
};

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "list_apps",
    description: "List applications known to the computer-use backend with their windows.",
    inputSchema: NO_ARGS_SCHEMA,
  },
  {
    name: "list_windows",
    description: "List all visible top-level windows.",
    inputSchema: NO_ARGS_SCHEMA,
  },
  {
    name: "get_window",
    description: "Resolve a window by native window id, optionally scoped to an application.",
    inputSchema: objectSchema(
      {
        app: { type: "string", description: "Application identifier or executable path." },
        id: { type: "number", description: "Native window id." },
      },
      ["id"],
    ),
  },
  {
    name: "launch_app",
    description: "Launch an application by identifier or executable path.",
    inputSchema: objectSchema(
      {
        app: { type: "string", description: "Application identifier or executable path." },
      },
      ["app"],
    ),
  },
  {
    name: "get_window_state",
    description:
      "Capture the window's screenshot and optionally its accessibility tree and text state.",
    inputSchema: windowAnd(
      {
        include_screenshot: {
          type: "boolean",
          description: "Include a screenshot (default true).",
        },
        include_text: {
          type: "boolean",
          description: "Include accessibility and text state (default false).",
        },
        disable_diff: {
          type: "boolean",
          description: "Disable screenshot diffing against the previous capture.",
        },
      },
    ),
  },
  {
    name: "click",
    description: "Click a window at coordinates or on an accessibility element.",
    inputSchema: windowAnd(
      {
        x: { type: "number", description: "Window-relative x coordinate." },
        y: { type: "number", description: "Window-relative y coordinate." },
        element_index: { type: "integer", minimum: 0, description: "Accessibility element index." },
        click_count: { type: "integer", minimum: 1, description: "Number of clicks (default 1)." },
        mouse_button: MOUSE_BUTTON_SCHEMA,
        screenshotId: SCREENSHOT_ID_SCHEMA,
      },
    ),
  },
  {
    name: "click_element",
    description: "Click a specific accessibility element in the window.",
    inputSchema: windowAnd(
      {
        element_index: { type: "integer", minimum: 0, description: "Accessibility element index." },
        click_count: { type: "integer", minimum: 1, description: "Number of clicks (default 1)." },
        mouse_button: MOUSE_BUTTON_SCHEMA,
      },
      ["element_index"],
    ),
  },
  {
    name: "press_key",
    description: "Press a key or key chord in the target window.",
    inputSchema: windowAnd(
      {
        key: { type: "string", description: 'Key or chord, e.g. "ENTER" or "CTRL+S".' },
      },
      ["key"],
    ),
  },
  {
    name: "type_text",
    description: "Type literal text into the target window.",
    inputSchema: windowAnd(
      {
        text: { type: "string", description: "Text to type." },
      },
      ["text"],
    ),
  },
  {
    name: "scroll",
    description: "Scroll at a window-relative coordinate.",
    inputSchema: windowAnd(
      {
        x: { type: "number", description: "Window-relative x coordinate." },
        y: { type: "number", description: "Window-relative y coordinate." },
        scrollX: { type: "number", description: "Horizontal scroll delta." },
        scrollY: { type: "number", description: "Vertical scroll delta." },
        screenshotId: SCREENSHOT_ID_SCHEMA,
      },
      ["x", "y", "scrollX", "scrollY"],
    ),
  },
  {
    name: "drag",
    description: "Drag from one window-relative coordinate to another.",
    inputSchema: windowAnd(
      {
        from_x: { type: "number", description: "Start x coordinate." },
        from_y: { type: "number", description: "Start y coordinate." },
        to_x: { type: "number", description: "End x coordinate." },
        to_y: { type: "number", description: "End y coordinate." },
        screenshotId: SCREENSHOT_ID_SCHEMA,
      },
      ["from_x", "from_y", "to_x", "to_y"],
    ),
  },
  {
    name: "set_value",
    description: "Set the value of an accessibility element.",
    inputSchema: windowAnd(
      {
        element_index: { type: "integer", minimum: 0, description: "Accessibility element index." },
        value: { type: "string", description: "New element value." },
      },
      ["element_index", "value"],
    ),
  },
  {
    name: "perform_secondary_action",
    description: "Invoke a secondary accessibility action on an element.",
    inputSchema: windowAnd(
      {
        element_index: { type: "integer", minimum: 0, description: "Accessibility element index." },
        action: { type: "string", description: "Secondary action name." },
      },
      ["element_index", "action"],
    ),
  },
  {
    name: "activate_window",
    description: "Bring the target window to the foreground.",
    inputSchema: windowAnd({}),
  },
  {
    name: "move",
    description: "Move the pointer to a window-relative coordinate.",
    inputSchema: windowAnd(
      {
        x: { type: "number", description: "Window-relative x coordinate." },
        y: { type: "number", description: "Window-relative y coordinate." },
        screenshotId: SCREENSHOT_ID_SCHEMA,
      },
      ["x", "y"],
    ),
  },
  {
    name: "paste",
    description: "Paste text into the target window via the clipboard.",
    inputSchema: windowAnd(
      {
        text: { type: "string", description: "Text to paste." },
      },
      ["text"],
    ),
  },
  {
    name: "select_text",
    description: "Select text between two window-relative coordinates.",
    inputSchema: windowAnd(
      {
        x: { type: "number", description: "Selection start x coordinate." },
        y: { type: "number", description: "Selection start y coordinate." },
        to_x: { type: "number", description: "Selection end x coordinate." },
        to_y: { type: "number", description: "Selection end y coordinate." },
        screenshotId: SCREENSHOT_ID_SCHEMA,
      },
      ["x", "y", "to_x", "to_y"],
    ),
  },
  {
    name: "end_turn",
    description: "Signal that the computer-use turn has ended.",
    inputSchema: NO_ARGS_SCHEMA,
  },
  {
    name: "start_audio_recording",
    description: "Start recording audio from the default input device.",
    inputSchema: objectSchema({
      max_duration_ms: {
        type: "integer",
        minimum: 1,
        description: "Maximum recording duration in milliseconds.",
      },
    }),
  },
  {
    name: "stop_audio_recording",
    description: "Stop audio recording and return the recorded audio.",
    inputSchema: NO_ARGS_SCHEMA,
  },
];

const DEFINITIONS_BY_NAME = new Map<string, ToolDefinition>(
  TOOL_DEFINITIONS.map((definition) => [definition.name, definition]),
);

export function toolDefinition(name: string): ToolDefinition | undefined {
  return DEFINITIONS_BY_NAME.get(name);
}
