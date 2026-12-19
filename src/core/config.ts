import { homedir } from "node:os";
import { join } from "node:path";

export type BackendChoice = "auto" | "mock" | "windows";

export interface ComputerUseConfig {
  backend: BackendChoice;
  overlayEnabled: boolean;
  globalEscapeEnabled: boolean;
  audioEnabled: boolean;
  enableBackgroundInput: boolean;
  requestTimeoutMs: number;
  idleCleanupMs: number;
  maxTreeNodes: number;
  maxTreeDepth: number;
  screenshotMaxEdge: number;
  interruptDir: string;
  requireApproval: boolean;
  blockedExecutables: string[];
}

function envFlag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function envInt(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function backendChoice(value: string | undefined): BackendChoice {
  if (value === "mock" || value === "windows" || value === "auto") return value;
  return "auto";
}

export function defaultConfig(
  env: Record<string, string | undefined> = process.env,
): ComputerUseConfig {
  const stateHome = env.LIBRE_CUA_HOME?.trim() || join(homedir(), ".libre-computer-use");
  return {
    backend: "auto",
    overlayEnabled: true,
    globalEscapeEnabled: true,
    audioEnabled: envFlag(env.LIBRE_CUA_ENABLE_AUDIO, false),
    enableBackgroundInput: envFlag(env.LIBRE_CUA_ENABLE_BACKGROUND_INPUT, false),
    requestTimeoutMs: 10_000,
    idleCleanupMs: 30_000,
    maxTreeNodes: 1200,
    maxTreeDepth: 64,
    screenshotMaxEdge: 1280,
    interruptDir: join(stateHome, "cache", "computer-use", "interrupts"),
    requireApproval: false,
    blockedExecutables: [
      "windowsterminal.exe",
      "wt.exe",
      "cmd.exe",
      "powershell.exe",
      "pwsh.exe",
      "conhost.exe",
      "openconsole.exe",
      "1password.exe",
      "bitwarden.exe",
      "keepass.exe",
      "keepassxc.exe",
      "dashlane.exe",
      "lastpass.exe",
      "msmpeng.exe",
      "mpcmdrun.exe",
      "avastui.exe",
      "avgui.exe",
      "avp.exe",
      "mcafee.exe",
      "nortonsecurity.exe",
      "lockapp.exe",
      "logonui.exe",
      "chatgpt.exe",
    ],
  };
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ComputerUseConfig {
  const base = defaultConfig(env);
  const stateHome = env.LIBRE_CUA_HOME?.trim() || join(homedir(), ".libre-computer-use");
  return {
    ...base,
    backend: backendChoice(env.LIBRE_CUA_BACKEND),
    overlayEnabled: envFlag(env.LIBRE_CUA_OVERLAY, base.overlayEnabled),
    globalEscapeEnabled: envFlag(env.LIBRE_CUA_GLOBAL_ESCAPE, base.globalEscapeEnabled),
    audioEnabled: envFlag(env.LIBRE_CUA_ENABLE_AUDIO, base.audioEnabled),
    enableBackgroundInput: envFlag(env.LIBRE_CUA_ENABLE_BACKGROUND_INPUT, base.enableBackgroundInput),
    requestTimeoutMs: envInt(env.LIBRE_CUA_REQUEST_TIMEOUT_MS, base.requestTimeoutMs, 100, 300_000),
    idleCleanupMs: envInt(env.LIBRE_CUA_IDLE_CLEANUP_MS, base.idleCleanupMs, 1000, 600_000),
    maxTreeNodes: envInt(env.LIBRE_CUA_MAX_TREE_NODES, base.maxTreeNodes, 10, 20_000),
    maxTreeDepth: envInt(env.LIBRE_CUA_MAX_TREE_DEPTH, base.maxTreeDepth, 2, 256),
    screenshotMaxEdge: envInt(env.LIBRE_CUA_SCREENSHOT_MAX_EDGE, base.screenshotMaxEdge, 64, 8192),
    interruptDir: join(stateHome, "cache", "computer-use", "interrupts"),
    requireApproval: envFlag(env.LIBRE_CUA_REQUIRE_APPROVAL, base.requireApproval),
  };
}
