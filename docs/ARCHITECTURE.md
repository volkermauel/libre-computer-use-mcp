# Architecture

```text
MCP client (stdio, newline JSON-RPC 2.0)
        │
        ▼
src/mcp            protocol + McpServer + stdio runner
        │
        ▼
src/tools          tool definitions + arg validation/handlers
        │
        ▼
src/core           GuardedBackend: session, safety policy, approvals,
                   screenshot/element caches, config
        │
        ├── src/backend/mock.ts      deterministic Linux/test backend
        └── src/backend/windows.ts   Windows native backend
                  │
                  ├── src/windows/win32.ts       lazy bun:ffi user32/gdi32/kernel32
                  ├── src/windows/input.ts       key parser + SendInput/mouse/text
                  ├── src/windows/uia-bridge.ts  UI Automation via PowerShell 5.1
                  ├── src/windows/capture.ts     window screenshot capture
                  ├── src/windows/overlay.ts     layered topmost cursor/display windows
                  └── src/windows/hooks.ts       physical Escape monitor

src/motion         spring planner + cubic Bezier path (reference Windows constants)
src/overlay        RGBA software renderer + overlay lifecycle controller
```

## Reference Windows behaviour mapped

| reference helper behaviour | Reimplementation |
|---|---|
| Window2/Window3 tool surface | `src/tools/definitions.ts` + handlers |
| Turn-scoped physical Escape interrupt | `src/core/session.ts` + `src/windows/hooks.ts` |
| Screenshot/element observation validity | `src/core/cache.ts` |
| Blocked terminals/password managers/security UI, no Windows key | `src/core/policy.ts` |
| `WS_EX_NOACTIVATE|LAYERED|TOOLWINDOW|TRANSPARENT|TOPMOST` overlays | `src/windows/overlay.ts` |
| WDA_EXCLUDEFROMCAPTURE on display overlay | `src/windows/overlay.ts` |
| Damped spring: dt=1/60, zeta=0.9, response<=2.2s, max 5s | `src/motion/spring.ts` |
| Up to 2 cubic Bezier segments P0..P6 | `src/motion/bezier.ts` / `path.ts` |
| Vector cursor + fog + banner rendering | `src/overlay/renderer.ts` |
| Physical Escape: non-injected keydown, VK_ESCAPE, turn stop | `src/windows/hooks.ts` + `session.ts` |

## Non-goals / deliberate simplifications

- Windows overlay uses a layered GDI/DIB window and software-rendered RGBA frames
  instead of `Windows.UI.Composition` + D2D1/D3D11; visual model and motion constants
  follow the reference helper.
- UI Automation is bridged through PowerShell 5.1 `.NET UIAutomationClient`, not a
  direct COM implementation; this keeps the project TypeScript/Bun.
- Audio recording is exposed behind `LIBRE_CUA_ENABLE_AUDIO=1` and backend support; Windows
  WASAPI capture is not implemented in this pass.
