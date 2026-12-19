import { isWindowsKeyChord } from "../core/policy.ts";
import type { MouseButton } from "../core/types.ts";
import { ComputerUseError } from "../core/types.ts";
import {
  INPUT_STRUCT_SIZE,
  getVirtualScreen,
  sendInputRaw,
  sleepMs,
  type WindowBounds,
} from "./win32.ts";

export interface KeyModifiers {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

export interface VirtualKeySpec {
  name: string;
  vk: number;
  scanCode: number;
  extended: boolean;
  shift: boolean;
}

export interface ParsedKeyChord {
  original: string;
  modifiers: KeyModifiers;
  keys: VirtualKeySpec[];
}

export const KEYEVENTF_EXTENDEDKEY = 0x0001;
export const KEYEVENTF_KEYUP = 0x0002;
export const KEYEVENTF_UNICODE = 0x0004;
export const KEYEVENTF_SCANCODE = 0x0008;

export const MOUSEEVENTF_MOVE = 0x0001;
export const MOUSEEVENTF_LEFTDOWN = 0x0002;
export const MOUSEEVENTF_LEFTUP = 0x0004;
export const MOUSEEVENTF_RIGHTDOWN = 0x0008;
export const MOUSEEVENTF_RIGHTUP = 0x0010;
export const MOUSEEVENTF_MIDDLEDOWN = 0x0020;
export const MOUSEEVENTF_MIDDLEUP = 0x0040;
export const MOUSEEVENTF_WHEEL = 0x0800;
export const MOUSEEVENTF_HWHEEL = 0x1000;
export const MOUSEEVENTF_VIRTUALDESK = 0x4000;
export const MOUSEEVENTF_ABSOLUTE = 0x8000;

export const VK_SHIFT = 0x10;
export const VK_CONTROL = 0x11;
export const VK_MENU = 0x12;
export const VK_ESCAPE = 0x1b;

export type MouseButtonNormalized = "left" | "right" | "middle";

const MODIFIER_ALIASES: Record<string, keyof KeyModifiers> = {
  ctrl: "ctrl",
  control: "ctrl",
  control_l: "ctrl",
  control_r: "ctrl",
  ctrl_l: "ctrl",
  ctrl_r: "ctrl",
  lctrl: "ctrl",
  rctrl: "ctrl",
  alt: "alt",
  alt_l: "alt",
  alt_r: "alt",
  lalt: "alt",
  ralt: "alt",
  shift: "shift",
  shift_l: "shift",
  shift_r: "shift",
  lshift: "shift",
  rshift: "shift",
};

const LETTER_SCAN: Record<string, number> = {
  q: 0x10,
  w: 0x11,
  e: 0x12,
  r: 0x13,
  t: 0x14,
  y: 0x15,
  u: 0x16,
  i: 0x17,
  o: 0x18,
  p: 0x19,
  a: 0x1e,
  s: 0x1f,
  d: 0x20,
  f: 0x21,
  g: 0x22,
  h: 0x23,
  j: 0x24,
  k: 0x25,
  l: 0x26,
  z: 0x2c,
  x: 0x2d,
  c: 0x2e,
  v: 0x2f,
  b: 0x30,
  n: 0x31,
  m: 0x32,
};

const DIGIT_SCAN: Record<string, number> = {
  "1": 0x02,
  "2": 0x03,
  "3": 0x04,
  "4": 0x05,
  "5": 0x06,
  "6": 0x07,
  "7": 0x08,
  "8": 0x09,
  "9": 0x0a,
  "0": 0x0b,
};

const NUMPAD_SCAN: Record<string, number> = {
  "0": 0x52,
  "1": 0x4f,
  "2": 0x50,
  "3": 0x51,
  "4": 0x4b,
  "5": 0x4c,
  "6": 0x4d,
  "7": 0x47,
  "8": 0x48,
  "9": 0x49,
};

const FKEY_SCAN: Record<number, number> = {
  1: 0x3b,
  2: 0x3c,
  3: 0x3d,
  4: 0x3e,
  5: 0x3f,
  6: 0x40,
  7: 0x41,
  8: 0x42,
  9: 0x43,
  10: 0x44,
  11: 0x57,
  12: 0x58,
  13: 0x64,
  14: 0x65,
  15: 0x66,
  16: 0x67,
  17: 0x68,
  18: 0x69,
  19: 0x6a,
  20: 0x6b,
  21: 0x6c,
  22: 0x6d,
  23: 0x6e,
  24: 0x76,
};

function spec(
  name: string,
  vk: number,
  scanCode: number,
  extended = false,
  shift = false,
): VirtualKeySpec {
  return { name, vk, scanCode, extended, shift };
}

const NAMED_KEYS: Record<string, VirtualKeySpec> = {
  return: spec("return", 0x0d, 0x1c),
  enter: spec("enter", 0x0d, 0x1c),
  tab: spec("tab", 0x09, 0x0f),
  space: spec("space", 0x20, 0x39),
  spacebar: spec("space", 0x20, 0x39),
  escape: spec("escape", 0x1b, 0x01),
  esc: spec("escape", 0x1b, 0x01),
  backspace: spec("backspace", 0x08, 0x0e),
  back_space: spec("backspace", 0x08, 0x0e),
  delete: spec("delete", 0x2e, 0x53, true),
  del: spec("delete", 0x2e, 0x53, true),
  insert: spec("insert", 0x2d, 0x52, true),
  ins: spec("insert", 0x2d, 0x52, true),
  home: spec("home", 0x24, 0x47, true),
  end: spec("end", 0x23, 0x4f, true),
  page_up: spec("page_up", 0x21, 0x49, true),
  pageup: spec("page_up", 0x21, 0x49, true),
  prior: spec("page_up", 0x21, 0x49, true),
  page_down: spec("page_down", 0x22, 0x51, true),
  pagedown: spec("page_down", 0x22, 0x51, true),
  next: spec("page_down", 0x22, 0x51, true),
  up: spec("up", 0x26, 0x48, true),
  uparrow: spec("up", 0x26, 0x48, true),
  arrow_up: spec("up", 0x26, 0x48, true),
  arrowup: spec("up", 0x26, 0x48, true),
  down: spec("down", 0x28, 0x50, true),
  downarrow: spec("down", 0x28, 0x50, true),
  arrow_down: spec("down", 0x28, 0x50, true),
  arrowdown: spec("down", 0x28, 0x50, true),
  left: spec("left", 0x25, 0x4b, true),
  leftarrow: spec("left", 0x25, 0x4b, true),
  arrow_left: spec("left", 0x25, 0x4b, true),
  arrowleft: spec("left", 0x25, 0x4b, true),
  right: spec("right", 0x27, 0x4d, true),
  rightarrow: spec("right", 0x27, 0x4d, true),
  arrow_right: spec("right", 0x27, 0x4d, true),
  arrowright: spec("right", 0x27, 0x4d, true),
  print: spec("print", 0x2c, 0x37, true),
  printscreen: spec("print", 0x2c, 0x37, true),
  print_screen: spec("print", 0x2c, 0x37, true),
  pause: spec("pause", 0x13, 0x45),
  caps_lock: spec("caps_lock", 0x14, 0x3a),
  capslock: spec("caps_lock", 0x14, 0x3a),
  num_lock: spec("num_lock", 0x90, 0x45, true),
  numlock: spec("num_lock", 0x90, 0x45, true),
  scroll_lock: spec("scroll_lock", 0x91, 0x46),
  scrolllock: spec("scroll_lock", 0x91, 0x46),
  menu: spec("menu", 0x5d, 0x5d, true),
  apps: spec("menu", 0x5d, 0x5d, true),
  context_menu: spec("menu", 0x5d, 0x5d, true),

  period: spec("period", 0xbe, 0x34),
  ".": spec("period", 0xbe, 0x34),
  comma: spec("comma", 0xbc, 0x33),
  ",": spec("comma", 0xbc, 0x33),
  slash: spec("slash", 0xbf, 0x35),
  "/": spec("slash", 0xbf, 0x35),
  backslash: spec("backslash", 0xdc, 0x2b),
  "\\": spec("backslash", 0xdc, 0x2b),
  semicolon: spec("semicolon", 0xba, 0x27),
  ";": spec("semicolon", 0xba, 0x27),
  apostrophe: spec("apostrophe", 0xde, 0x28),
  quote: spec("apostrophe", 0xde, 0x28),
  "'": spec("apostrophe", 0xde, 0x28),
  bracketleft: spec("bracketleft", 0xdb, 0x1a),
  bracket_left: spec("bracketleft", 0xdb, 0x1a),
  "[": spec("bracketleft", 0xdb, 0x1a),
  bracketright: spec("bracketright", 0xdd, 0x1b),
  bracket_right: spec("bracketright", 0xdd, 0x1b),
  "]": spec("bracketright", 0xdd, 0x1b),
  minus: spec("minus", 0xbd, 0x0c),
  "-": spec("minus", 0xbd, 0x0c),
  equal: spec("equal", 0xbb, 0x0d),
  "=": spec("equal", 0xbb, 0x0d),
  grave: spec("grave", 0xc0, 0x29),
  "`": spec("grave", 0xc0, 0x29),

  kp_add: spec("kp_add", 0x6b, 0x4e),
  kp_plus: spec("kp_add", 0x6b, 0x4e),
  numpad_add: spec("kp_add", 0x6b, 0x4e),
  numpadadd: spec("kp_add", 0x6b, 0x4e),
  kp_subtract: spec("kp_subtract", 0x6d, 0x4a),
  kp_minus: spec("kp_subtract", 0x6d, 0x4a),
  numpad_subtract: spec("kp_subtract", 0x6d, 0x4a),
  numpadsubtract: spec("kp_subtract", 0x6d, 0x4a),
  kp_multiply: spec("kp_multiply", 0x6a, 0x37),
  numpad_multiply: spec("kp_multiply", 0x6a, 0x37),
  numpadmultiply: spec("kp_multiply", 0x6a, 0x37),
  kp_divide: spec("kp_divide", 0x6f, 0x35, true),
  numpad_divide: spec("kp_divide", 0x6f, 0x35, true),
  numpaddivide: spec("kp_divide", 0x6f, 0x35, true),
  kp_decimal: spec("kp_decimal", 0x6e, 0x53),
  numpad_decimal: spec("kp_decimal", 0x6e, 0x53),
  numpaddecimal: spec("kp_decimal", 0x6e, 0x53),
  kp_enter: spec("kp_enter", 0x0d, 0x1c, true),
  numpad_enter: spec("kp_enter", 0x0d, 0x1c, true),
  numpadenter: spec("kp_enter", 0x0d, 0x1c, true),
};

/** Shifted X11 keysyms/characters map to their unshifted base key plus Shift. */
const SHIFTED_CHARS: Record<string, string> = {
  "!": "1",
  "@": "2",
  "#": "3",
  $: "4",
  "%": "5",
  "^": "6",
  "&": "7",
  "*": "8",
  "(": "9",
  ")": "0",
  _: "-",
  "+": "=",
  "{": "[",
  "}": "]",
  "|": "\\",
  ":": ";",
  '"': "'",
  "<": ",",
  ">": ".",
  "?": "/",
  "~": "`",
};

const SHIFTED_NAMES: Record<string, string> = {
  exclam: "!",
  exclamation: "!",
  at: "@",
  numbersign: "#",
  dollar: "$",
  percent: "%",
  asciicircum: "^",
  ampersand: "&",
  asterisk: "*",
  parenleft: "(",
  paren_left: "(",
  parenright: ")",
  paren_right: ")",
  underscore: "_",
  plus: "+",
  braceleft: "{",
  brace_left: "{",
  braceright: "}",
  brace_right: "}",
  bar: "|",
  colon: ":",
  quotedbl: '"',
  doublequote: '"',
  less: "<",
  greater: ">",
  question: "?",
  question_mark: "?",
  asciitilde: "~",
  tilde: "~",
};

function normalizeToken(token: string): string {
  return token.trim().toLowerCase().replace(/\s+/g, "_");
}

function shiftSpec(base: VirtualKeySpec): VirtualKeySpec {
  return { ...base, name: base.name, shift: true };
}

function lookupSingleChar(char: string): VirtualKeySpec | null {
  if (char.length !== 1) return null;
  if (/^[a-z]$/.test(char)) {
    const scan = LETTER_SCAN[char];
    if (scan === undefined) return null;
    return spec(char, char.toUpperCase().charCodeAt(0), scan);
  }
  if (/^[0-9]$/.test(char)) {
    const scan = DIGIT_SCAN[char];
    if (scan === undefined) return null;
    return spec(char, char.charCodeAt(0), scan);
  }
  const named = NAMED_KEYS[char];
  if (named) return named;
  const shiftedBase = SHIFTED_CHARS[char];
  if (shiftedBase !== undefined) {
    const base = NAMED_KEYS[shiftedBase] ?? lookupSingleChar(shiftedBase);
    if (base) return shiftSpec(base);
  }
  return null;
}

export function lookupKeyToken(token: string): VirtualKeySpec | null {
  const normalized = normalizeToken(token);
  if (!normalized) return null;
  if (normalized.length === 1) {
    const single = lookupSingleChar(normalized);
    if (single) return single;
  }
  const named = NAMED_KEYS[normalized];
  if (named) return named;
  const shiftedName = SHIFTED_NAMES[normalized];
  if (shiftedName !== undefined) {
    const base = NAMED_KEYS[shiftedName] ?? lookupSingleChar(shiftedName);
    if (base) return shiftSpec(base);
  }
  const fMatch = /^f([1-9]|1[0-9]|2[0-4])$/.exec(normalized);
  if (fMatch) {
    const number = Number(fMatch[1]);
    const scan = FKEY_SCAN[number];
    if (scan !== undefined) return spec(`f${number}`, 0x70 + number - 1, scan);
  }
  const kpMatch = /^(?:kp_?|numpad_?)([0-9])$/.exec(normalized);
  if (kpMatch) {
    const digit = kpMatch[1];
    if (digit !== undefined) {
      const scan = NUMPAD_SCAN[digit];
      if (scan !== undefined) {
        const code = Number(digit);
        return spec(`kp_${digit}`, 0x60 + code, scan);
      }
    }
  }
  return null;
}

export function parseKeyChord(key: string): ParsedKeyChord {
  if (typeof key !== "string" || key.trim().length === 0) {
    throw new ComputerUseError("invalid_params", "key must not be empty");
  }
  if (isWindowsKeyChord(key)) {
    throw new ComputerUseError("blocked_target", "Windows/Meta/Super/OS key shortcuts are not allowed");
  }
  const tokens = key.split("+");
  if (tokens.some((token) => token.trim().length === 0)) {
    throw new ComputerUseError("invalid_params", `invalid key chord: ${key}`);
  }
  const modifiers: KeyModifiers = { ctrl: false, alt: false, shift: false };
  const keys: VirtualKeySpec[] = [];
  for (const token of tokens) {
    const normalized = normalizeToken(token);
    if (normalized === "altgr") {
      modifiers.ctrl = true;
      modifiers.alt = true;
      continue;
    }
    const modifier = MODIFIER_ALIASES[normalized];
    if (modifier !== undefined) {
      modifiers[modifier] = true;
      continue;
    }
    const keySpec = lookupKeyToken(token);
    if (!keySpec) {
      throw new ComputerUseError("invalid_params", `unsupported key name: ${token}`);
    }
    keys.push(keySpec);
  }
  if (keys.length === 0) {
    throw new ComputerUseError("invalid_params", `key chord must include a non-modifier key: ${key}`);
  }
  return { original: key, modifiers, keys };
}

export function keyChordToVirtualKeys(input: string | ParsedKeyChord): number[] {
  const chord = typeof input === "string" ? parseKeyChord(input) : input;
  const result: number[] = [];
  if (chord.modifiers.ctrl) result.push(VK_CONTROL);
  if (chord.modifiers.alt) result.push(VK_MENU);
  if (chord.modifiers.shift || chord.keys.some((entry) => entry.shift)) result.push(VK_SHIFT);
  for (const entry of chord.keys) result.push(entry.vk);
  return result;
}

export interface KeyTransition {
  vk: number;
  scanCode: number;
  extended: boolean;
  keyUp: boolean;
}

function modifierTransitions(modifiers: KeyModifiers, needsShift: boolean): KeyTransition[] {
  const active: Array<{ vk: number; scanCode: number }> = [];
  if (modifiers.ctrl) active.push({ vk: VK_CONTROL, scanCode: 0x1d });
  if (modifiers.alt) active.push({ vk: VK_MENU, scanCode: 0x38 });
  if (modifiers.shift || needsShift) active.push({ vk: VK_SHIFT, scanCode: 0x2a });
  return active.map((entry) => ({ ...entry, extended: false, keyUp: false }));
}

export function keyChordTransitions(chord: ParsedKeyChord): KeyTransition[] {
  const needsShift = chord.keys.some((entry) => entry.shift);
  const modsDown = modifierTransitions(chord.modifiers, needsShift);
  const transitions: KeyTransition[] = [];
  for (const mod of modsDown) transitions.push(mod);
  for (const key of chord.keys) {
    transitions.push({ vk: key.vk, scanCode: key.scanCode, extended: key.extended, keyUp: false });
    transitions.push({ vk: key.vk, scanCode: key.scanCode, extended: key.extended, keyUp: true });
  }
  for (let i = modsDown.length - 1; i >= 0; i -= 1) {
    const mod = modsDown[i];
    if (mod) transitions.push({ ...mod, keyUp: true });
  }
  return transitions;
}

export interface KeyboardInputEvent {
  kind: "keyboard";
  vk: number;
  scanCode: number;
  flags: number;
}

export interface MouseInputEvent {
  kind: "mouse";
  dx: number;
  dy: number;
  mouseData: number;
  flags: number;
}

export type InputEvent = KeyboardInputEvent | MouseInputEvent;

export function keyTransitionToInputEvent(transition: KeyTransition): KeyboardInputEvent {
  let flags = 0;
  if (transition.extended) flags |= KEYEVENTF_EXTENDEDKEY;
  if (transition.keyUp) flags |= KEYEVENTF_KEYUP;
  return { kind: "keyboard", vk: transition.vk, scanCode: transition.scanCode, flags };
}

export function buildKeyChordInputEvents(key: string | ParsedKeyChord): KeyboardInputEvent[] {
  const chord = typeof key === "string" ? parseKeyChord(key) : key;
  return keyChordTransitions(chord).map(keyTransitionToInputEvent);
}

export function buildUnicodeInputEvents(text: string): KeyboardInputEvent[] {
  const events: KeyboardInputEvent[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const codeUnit = text.charCodeAt(i);
    events.push({ kind: "keyboard", vk: 0, scanCode: codeUnit, flags: KEYEVENTF_UNICODE });
    events.push({
      kind: "keyboard",
      vk: 0,
      scanCode: codeUnit,
      flags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
    });
  }
  return events;
}

/** Encodes INPUT structs (40 bytes on x64 Windows) for SendInput. */
export function encodeInputEvents(events: InputEvent[]): Uint8Array {
  const buffer = new ArrayBuffer(events.length * INPUT_STRUCT_SIZE);
  const view = new DataView(buffer);
  events.forEach((event, index) => {
    const base = index * INPUT_STRUCT_SIZE;
    if (event.kind === "keyboard") {
      view.setUint32(base, 1, true);
      view.setUint16(base + 8, event.vk & 0xffff, true);
      view.setUint16(base + 10, event.scanCode & 0xffff, true);
      view.setUint32(base + 12, event.flags >>> 0, true);
    } else {
      view.setUint32(base, 0, true);
      view.setInt32(base + 8, Math.round(event.dx), true);
      view.setInt32(base + 12, Math.round(event.dy), true);
      view.setUint32(base + 16, event.mouseData >>> 0, true);
      view.setUint32(base + 20, event.flags >>> 0, true);
    }
  });
  return new Uint8Array(buffer);
}

export function normalizeMouseButton(button?: MouseButton | string): MouseButtonNormalized {
  const raw = (button ?? "left").toLowerCase();
  if (raw === "l" || raw === "left") return "left";
  if (raw === "r" || raw === "right") return "right";
  if (raw === "m" || raw === "middle") return "middle";
  throw new ComputerUseError("invalid_params", `unsupported mouse button: ${button}`);
}

function buttonFlags(button: MouseButtonNormalized): { down: number; up: number } {
  if (button === "right") return { down: MOUSEEVENTF_RIGHTDOWN, up: MOUSEEVENTF_RIGHTUP };
  if (button === "middle") return { down: MOUSEEVENTF_MIDDLEDOWN, up: MOUSEEVENTF_MIDDLEUP };
  return { down: MOUSEEVENTF_LEFTDOWN, up: MOUSEEVENTF_LEFTUP };
}

function clampNormalized(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(65535, Math.max(0, Math.round(value)));
}

export function buildAbsoluteMouseMoveEvent(
  x: number,
  y: number,
  virtualScreen: { x: number; y: number; width: number; height: number },
): MouseInputEvent {
  const width = Math.max(1, virtualScreen.width);
  const height = Math.max(1, virtualScreen.height);
  const nx = width <= 1 ? 0 : ((x - virtualScreen.x) * 65535) / (width - 1);
  const ny = height <= 1 ? 0 : ((y - virtualScreen.y) * 65535) / (height - 1);
  return {
    kind: "mouse",
    dx: clampNormalized(nx),
    dy: clampNormalized(ny),
    mouseData: 0,
    flags: MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
  };
}

function requireWindows(): void {
  if (process.platform !== "win32") {
    throw new ComputerUseError("unsupported", "Windows input is only available on Windows");
  }
}

function sendEvents(events: InputEvent[]): void {
  if (events.length === 0) return;
  requireWindows();
  const buffer = encodeInputEvents(events);
  const inserted = sendInputRaw(buffer, events.length);
  if (inserted !== events.length) {
    throw new ComputerUseError(
      "internal",
      `SendInput inserted ${inserted} of ${events.length} input events`,
    );
  }
}

function currentVirtualScreen(): { x: number; y: number; width: number; height: number } {
  requireWindows();
  const screen = getVirtualScreen();
  if (screen.width <= 0 || screen.height <= 0) return { x: 0, y: 0, width: 1, height: 1 };
  return screen;
}

export function sendKeyChord(key: string): void {
  const events = buildKeyChordInputEvents(key);
  sendEvents(events);
}

export function sendText(text: string): void {
  if (text.length === 0) return;
  requireWindows();
  const all = buildUnicodeInputEvents(text);
  const chunkSize = 64;
  for (let offset = 0; offset < all.length; offset += chunkSize) {
    sendEvents(all.slice(offset, offset + chunkSize));
  }
}

export interface MouseClickOptions {
  button?: MouseButton | string;
  clickCount?: number;
}

export function mouseClick(x: number, y: number, options: MouseClickOptions = {}): void {
  const screen = currentVirtualScreen();
  const button = normalizeMouseButton(options.button);
  const clickCount = Math.max(1, Math.round(options.clickCount ?? 1));
  const flags = buttonFlags(button);
  const events: InputEvent[] = [buildAbsoluteMouseMoveEvent(x, y, screen)];
  for (let i = 0; i < clickCount; i += 1) {
    events.push({ kind: "mouse", dx: 0, dy: 0, mouseData: 0, flags: flags.down });
    events.push({ kind: "mouse", dx: 0, dy: 0, mouseData: 0, flags: flags.up });
  }
  sendEvents(events);
}

export function mouseMove(x: number, y: number): void {
  const screen = currentVirtualScreen();
  sendEvents([buildAbsoluteMouseMoveEvent(x, y, screen)]);
}

export interface MouseDragOptions {
  button?: MouseButton | string;
  steps?: number;
  stepDelayMs?: number;
}

export function mouseDrag(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  options: MouseDragOptions = {},
): void {
  const screen = currentVirtualScreen();
  const button = normalizeMouseButton(options.button);
  const steps = Math.max(1, Math.round(options.steps ?? 12));
  const delay = Math.max(0, options.stepDelayMs ?? 8);
  const flags = buttonFlags(button);
  sendEvents([buildAbsoluteMouseMoveEvent(fromX, fromY, screen)]);
  sendEvents([{ kind: "mouse", dx: 0, dy: 0, mouseData: 0, flags: flags.down }]);
  try {
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      const x = fromX + (toX - fromX) * t;
      const y = fromY + (toY - fromY) * t;
      sendEvents([buildAbsoluteMouseMoveEvent(x, y, screen)]);
      if (step < steps && delay > 0) sleepMs(delay);
    }
  } finally {
    sendEvents([{ kind: "mouse", dx: 0, dy: 0, mouseData: 0, flags: flags.up }]);
  }
}

/**
 * Sends wheel input at the given screen point. deltaX/deltaY use Windows wheel
 * delta units (120 = one notch); positive deltaY scrolls up/away.
 */
export function scroll(x: number, y: number, deltaX = 0, deltaY = 0): void {
  const screen = currentVirtualScreen();
  const events: InputEvent[] = [buildAbsoluteMouseMoveEvent(x, y, screen)];
  if (Math.abs(deltaY) >= 1) {
    events.push({
      kind: "mouse",
      dx: 0,
      dy: 0,
      mouseData: Math.round(deltaY),
      flags: MOUSEEVENTF_WHEEL,
    });
  }
  if (Math.abs(deltaX) >= 1) {
    events.push({
      kind: "mouse",
      dx: 0,
      dy: 0,
      mouseData: Math.round(deltaX),
      flags: MOUSEEVENTF_HWHEEL,
    });
  }
  sendEvents(events);
}

export function windowRectAsBounds(rect: WindowBounds): WindowBounds {
  return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
}
