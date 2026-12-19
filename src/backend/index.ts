import type { ComputerUseConfig } from "../core/config.ts";
import type { ComputerUseBackend } from "../core/types.ts";
import { ComputerUseError } from "../core/types.ts";
import { MockBackend } from "./mock.ts";

export interface BackendHooks {
  onPhysicalEscape?: () => void;
}

export async function createBackend(
  config: ComputerUseConfig,
  hooks: BackendHooks = {},
): Promise<ComputerUseBackend> {
  const choice = config.backend;
  if (choice === "mock" || (choice === "auto" && process.platform !== "win32")) {
    return new MockBackend();
  }
  if (choice === "windows" && process.platform !== "win32") {
    throw new ComputerUseError(
      "unsupported",
      `the windows backend requires Windows (current platform: ${process.platform}); use LIBRE_CUA_BACKEND=mock for local tests`,
    );
  }
  const { WindowsBackend } = await import("./windows.ts");
  return new WindowsBackend({ config, onPhysicalEscape: hooks.onPhysicalEscape });
}
