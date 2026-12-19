# libre-computer-use-mcp

TypeScript + Bun reimplementation of Windows Computer Use as a local MCP stdio server.

Based on static reverse-engineering of the shipped reference helper binary (Microsoft
Store package 26.1111.2228.0): window2/Window3 tool surface, turn-scoped
physical Escape interruption, observation caches, safety policy, layered cursor/display
overlays, and the damped-spring cursor motion model.

## Run

```sh
bun install
bun run typecheck
bun test
bun run src/index.ts          # MCP stdio server
```

On Linux, `LIBRE_CUA_BACKEND=auto` selects the deterministic in-memory `MockBackend`.
On Windows it selects the native Win32/UIA backend. Force either with
`LIBRE_CUA_BACKEND=mock|windows`.

Build standalone binaries:

```sh
bun run build:linux
bun run build:windows         # cross-compiles dist/libre-computer-use-mcp.exe
```

## MCP surface

Newline-delimited JSON-RPC 2.0 over stdio: `initialize`, `notifications/initialized`,
`ping`, `tools/list`, `tools/call`.

Tools:
`list_apps`, `list_windows`, `get_window`, `launch_app`, `get_window_state`, `click`,
`click_element`, `press_key`, `type_text`, `scroll`, `drag`, `set_value`,
`perform_secondary_action`, `activate_window`, `move`, `paste`, `select_text`,
`end_turn`, `start_audio_recording`, `stop_audio_recording`.

`get_window_state` returns `WindowState` (`window`, `screenshots[]`, optional
`accessibility`) and emits image content blocks for screenshots. Element indexes and
screenshot IDs are observation-scoped; stale handles are rejected.

## Configuration

| Env var | Default | Meaning |
|---|---:|---|
| `LIBRE_CUA_BACKEND` | `auto` | `auto`, `mock`, or `windows` |
| `LIBRE_CUA_OVERLAY` | `1` | Enable layered cursor/display overlay |
| `LIBRE_CUA_GLOBAL_ESCAPE` | `1` | Enable physical Escape monitor |
| `LIBRE_CUA_ENABLE_AUDIO` | `0` | Expose computer audio recording |
| `LIBRE_CUA_ENABLE_BACKGROUND_INPUT` | `0` | Prefer background input when supported |
| `LIBRE_CUA_REQUEST_TIMEOUT_MS` | `10000` | Backend request timeout |
| `LIBRE_CUA_IDLE_CLEANUP_MS` | `30000` | Overlay idle cleanup |
| `LIBRE_CUA_MAX_TREE_NODES` | `1200` | UIA tree node cap |
| `LIBRE_CUA_MAX_TREE_DEPTH` | `64` | UIA tree depth cap |
| `LIBRE_CUA_SCREENSHOT_MAX_EDGE` | `1280` | Screenshot resize cap |
| `LIBRE_CUA_REQUIRE_APPROVAL` | `0` | Require per-app approval |
| `LIBRE_CUA_HOME` | `~/.libre-computer-use` | Interrupt marker root |

## Safety rules

- Blocks Windows Terminal, cmd, PowerShell/pwsh, conhost, password managers,
  security/anti-malware UI, LockApp/LogonUI, and assistant-app self-automation.
- Rejects Windows/Meta/Super/Cmd/OS key shortcuts.
- Physical Escape interrupts the active turn (idle presses are ignored); calls fail with
  `stopped_by_user` until `end_turn` clears the turn state.
- Screenshot IDs and element indexes are bound to the latest observation and invalidated
  after an input action.

## Known limits

- Windows native paths (UIA PowerShell bridge, FFI capture/input, layered overlay,
  low-level keyboard hook) are compile/typechecked here but require live Windows
  verification.
- Overlay rendering is a layered GDI/DIB window with software-rendered RGBA frames, not
  `Windows.UI.Composition` + D2D1/D3D11.
- WASAPI audio capture is not implemented.
