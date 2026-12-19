# Add Computer Use MCP (Windows reimplementation)

## Why

Reimplement the Windows Computer Use feature set as a local TypeScript/Bun MCP server:
window2/Window3 tool surface, native Windows backend, artificial cursor/overlay,
damped-spring cursor movement, and global physical Escape interruption.

Based on static reverse-engineering of `the reference helper binary` shipped in
the shipped reference package 26.1111.2228.0 (see parent scratch report
reverse-engineering notes).

## What changes

- New project `libre-computer-use-mcp/` (TypeScript, Bun, stdout JSON-RPC MCP server).
- MCP tool definitions and handlers for: `list_apps`, `list_windows`, `get_window`,
  `launch_app`, `get_window_state`, `click`, `click_element`, `press_key`, `type_text`,
  `scroll`, `drag`, `set_value`, `perform_secondary_action`, `activate_window`, `move`,
  `paste`, `select_text`, `end_turn`, `start_audio_recording`, `stop_audio_recording`.
- Core safety/session layer: blocked targets (terminals, password managers, security UI,
  assistant-app self-automation), Windows-key chord denial, approval store, turn interrupt
  state, screenshot/element observation caches.
- Motion/overlay layer: spring path planner matching reference Windows constants:
  `dt=1/60 s`, `zeta=0.9`, `omega=2*pi/response`, `response<=2.2 s`, stop at
  progress>=0.999 and |v|<=0.01 or `5 s`; up to two cubic Bezier segments (`P0..P6`);
  RGBA cursor/fog/display overlay renderer; overlay lifecycle state.
- Windows backend: Bun FFI Win32 wrappers, SendInput/PostMessage input, PowerShell UIA
  bridge, PrintWindow capture fallback, layered topmost click-through overlay windows,
  WH_KEYBOARD_LL/GetAsyncKeyState physical Escape monitor.
- Tests on Linux with `MockBackend`; cross-target check for Windows.

## Decisions

- **TypeScript + Bun**: user-selected stack. Bun's `bun:ffi` reaches Win32 without a
  separate native language; pure TypeScript covers protocol, policy, motion, caches,
  renderer, and tests.
- **Linux-safe imports**: Windows FFI is loaded lazily inside win32-only functions;
  tests and typecheck run on Linux.
- **Mock backend default off Windows**: `auto` selects Windows backend only on
  `win32`; `LIBRE_CUA_BACKEND=mock|windows` overrides.
- **Session semantics**: physical Escape sets `stopped_by_user` and blocks further calls
  in the turn; `end_turn` clears caches and overlay.

## Limits

Windows runtime behaviour (UIA tree, WGC/PrintWindow capture, layered composition,
low-level hooks) cannot be exercised on this Linux host. Verification is typecheck,
unit/mock tests, and Windows-target bundling. Live Windows drill required before
claiming runtime parity.
