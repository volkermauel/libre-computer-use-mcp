export type AppIdentifier = string;

export interface WindowRef {
  app: AppIdentifier;
  id: number;
  title?: string;
}

export interface ListAppsApp {
  displayName?: string;
  id: AppIdentifier;
  isRunning?: boolean;
  lastUsedDate?: string;
  useCount?: number;
  windows: WindowRef[];
}

export interface Screenshot {
  id: string;
  url: string;
  width?: number;
  height?: number;
  originX?: number;
  originY?: number;
  zIndex: number;
}

export interface AccessibilityState {
  tree: string;
  focused_element?: string;
  selected_text?: string;
  selected_elements?: string[];
  document_text?: string;
}

export interface WindowState {
  window: WindowRef;
  screenshots: Screenshot[];
  accessibility: AccessibilityState | null;
}

export interface GetWindowInput {
  app?: AppIdentifier;
  id: number;
}

export interface LaunchAppInput {
  app: AppIdentifier;
}

export interface GetWindowStateInput {
  window: WindowRef;
  include_screenshot?: boolean;
  include_text?: boolean;
  disable_diff?: boolean;
}

export type MouseButton = "left" | "right" | "middle" | "l" | "r" | "m";

export interface ClickInput {
  window: WindowRef;
  x?: number;
  y?: number;
  element_index?: number;
  click_count?: number;
  mouse_button?: MouseButton;
  screenshotId?: string;
}

export interface ClickElementInput {
  window: WindowRef;
  element_index: number;
  click_count?: number;
  mouse_button?: MouseButton;
}

export interface PressKeyInput {
  window: WindowRef;
  key: string;
}

export interface TypeTextInput {
  window: WindowRef;
  text: string;
}

export interface ScrollInput {
  window: WindowRef;
  x: number;
  y: number;
  scrollX: number;
  scrollY: number;
  screenshotId?: string;
}

export interface DragInput {
  window: WindowRef;
  from_x: number;
  from_y: number;
  to_x: number;
  to_y: number;
  screenshotId?: string;
}

export interface SetValueInput {
  window: WindowRef;
  element_index: number;
  value: string;
}

export interface PerformSecondaryActionInput {
  window: WindowRef;
  element_index: number;
  action: string;
}

export interface ActivateWindowInput {
  window: WindowRef;
}

export interface MoveInput {
  window: WindowRef;
  x: number;
  y: number;
  screenshotId?: string;
}

export interface PasteInput {
  window: WindowRef;
  text: string;
}

export interface SelectTextInput {
  window: WindowRef;
  x: number;
  y: number;
  to_x: number;
  to_y: number;
  screenshotId?: string;
}

export interface StartAudioRecordingInput {
  max_duration_ms?: number;
}

export interface AudioRecordingResult {
  data_url: string;
  mime_type: string;
  duration_ms: number;
}

export type ToolName =
  | "list_apps"
  | "list_windows"
  | "get_window"
  | "launch_app"
  | "get_window_state"
  | "click"
  | "click_element"
  | "press_key"
  | "type_text"
  | "scroll"
  | "drag"
  | "set_value"
  | "perform_secondary_action"
  | "activate_window"
  | "move"
  | "paste"
  | "select_text"
  | "end_turn"
  | "start_audio_recording"
  | "stop_audio_recording";

export interface BackendCapabilities {
  screenshots: boolean;
  accessibility: boolean;
  overlay: boolean;
  globalEscape: boolean;
  audio: boolean;
  backgroundInput: boolean;
  window3: boolean;
}

export interface ComputerUseBackend {
  readonly name: string;
  capabilities(): BackendCapabilities;
  listApps(): Promise<ListAppsApp[]>;
  listWindows(): Promise<WindowRef[]>;
  getWindow(input: GetWindowInput): Promise<WindowRef>;
  launchApp(input: LaunchAppInput): Promise<void>;
  getWindowState(input: GetWindowStateInput): Promise<WindowState>;
  click(input: ClickInput): Promise<void>;
  clickElement(input: ClickElementInput): Promise<void>;
  pressKey(input: PressKeyInput): Promise<void>;
  typeText(input: TypeTextInput): Promise<void>;
  scroll(input: ScrollInput): Promise<void>;
  drag(input: DragInput): Promise<void>;
  setValue(input: SetValueInput): Promise<void>;
  performSecondaryAction(input: PerformSecondaryActionInput): Promise<void>;
  activateWindow(input: ActivateWindowInput): Promise<void>;
  move(input: MoveInput): Promise<void>;
  paste(input: PasteInput): Promise<void>;
  selectText(input: SelectTextInput): Promise<void>;
  endTurn(): Promise<void>;
  startAudioRecording?(input: StartAudioRecordingInput): Promise<void>;
  stopAudioRecording?(): Promise<AudioRecordingResult>;
  close?(): Promise<void>;
}

export type ErrorCode =
  | "invalid_params"
  | "not_found"
  | "window_not_found"
  | "window_changed"
  | "bounds_changed"
  | "coordinate_unavailable"
  | "element_not_found"
  | "element_stale"
  | "not_approved"
  | "blocked_target"
  | "stopped_by_user"
  | "turn_ended"
  | "locked_desktop"
  | "unsupported"
  | "timeout"
  | "unknown_outcome"
  | "internal";

export class ComputerUseError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;
  readonly isError = true;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "ComputerUseError";
    this.code = code;
    this.details = details;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
