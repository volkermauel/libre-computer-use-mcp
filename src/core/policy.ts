import { basename } from "node:path";
import type { ComputerUseConfig } from "./config.ts";
import type { WindowRef } from "./types.ts";
import { ComputerUseError } from "./types.ts";

const WINDOWS_KEY_TOKENS = new Set([
  "win",
  "windows",
  "meta",
  "super",
  "os",
  "cmd",
  "command",
  "win_l",
  "win_r",
  "windows_l",
  "windows_r",
  "meta_l",
  "meta_r",
  "super_l",
  "super_r",
  "os_l",
  "os_r",
  "lwin",
  "rwin",
  "lmeta",
  "rmeta",
]);

const NEVER_AUTOMATE_BASENAMES = new Set([
  "lockapp.exe",
  "logonui.exe",
  "applicationframehost.exe",
]);

const SENSITIVE_APP_PATTERNS = [
  /windowsterminal/i,
  /(^|[\\/])wt\.exe$/i,
  /(^|[\\/])cmd\.exe$/i,
  /(^|[\\/])powershell\.exe$/i,
  /(^|[\\/])pwsh\.exe$/i,
  /(^|[\\/])conhost\.exe$/i,
  /1password/i,
  /bitwarden/i,
  /keepass/i,
  /dashlane/i,
  /lastpass/i,
  /msmpeng/i,
  /mpcmdrun/i,
  /windowsdefender/i,
  /avast/i,
  /avgui/i,
  /kaspersky|avp\.exe/i,
  /mcafee/i,
  /norton/i,
];

function executableName(value: string): string {
  const cleaned = value.replace(/^process:/i, "").replace(/^["']|["']$/g, "");
  let name = basename(cleaned.replace(/\\/g, "/")).toLowerCase().trim();
  name = name.replace(/[. ]+$/g, "");
  if (!name) return "";
  return name.includes(".") ? name : `${name}.exe`;
}

export function isWindowsKeyChord(key: string): boolean {
  return key
    .split("+")
    .map((part) => part.trim().toLowerCase().replace(/\s+/g, "_"))
    .some((part) => WINDOWS_KEY_TOKENS.has(part));
}

export function isBlockedExecutable(value: string, blocked: string[]): boolean {
  const name = executableName(value);
  if (!name) return true;
  if (NEVER_AUTOMATE_BASENAMES.has(name)) return true;
  if (blocked.some((entry) => executableName(entry) === name)) return true;
  return SENSITIVE_APP_PATTERNS.some((pattern) => pattern.test(name));
}

export interface PolicyOptions {
  blockedExecutables?: string[];
}

/**
 * Windows Computer Use safety rules: no terminals, no password managers,
 * no security/anti-malware UI, no assistant-app self-automation, no Windows key.
 */
export class SafetyPolicy {
  private readonly blocked: string[];

  constructor(options: PolicyOptions = {}) {
    this.blocked = options.blockedExecutables ?? [];
  }

  checkWindow(window: WindowRef): void {
    if (isBlockedExecutable(window.app, this.blocked)) {
      throw new ComputerUseError("blocked_target", `Computer Use is not allowed to use this app: ${window.app}`);
    }
    const title = window.title?.toLowerCase() ?? "";
    if (/\block\s*(screen|app)\b/.test(title) || title.includes("windows security")) {
      throw new ComputerUseError("blocked_target", "Computer Use is not allowed on locked or security UI");
    }
  }

  checkLaunch(app: string): void {
    if (isBlockedExecutable(app, this.blocked)) {
      throw new ComputerUseError("blocked_target", `Computer Use is not allowed to launch this app: ${app}`);
    }
  }

  checkKeyChord(key: string): void {
    if (!key.trim()) {
      throw new ComputerUseError("invalid_params", "key must not be empty");
    }
    if (isWindowsKeyChord(key)) {
      throw new ComputerUseError("blocked_target", "Windows/Meta/Super/OS key shortcuts are not allowed");
    }
  }
}

export function createPolicy(config: ComputerUseConfig): SafetyPolicy {
  return new SafetyPolicy({ blockedExecutables: config.blockedExecutables });
}

export interface ApprovalRecord {
  app: string;
  displayName?: string;
  persistent: boolean;
}

/**
 * Tracks per-app approvals for the session. `requireApproval` can be turned on
 * by config; default is off so an MCP harness without elicitation can use the
 * local server, while the store still exposes computer-use revoke semantics.
 */
export class ApprovalStore {
  private readonly approvals = new Map<string, ApprovalRecord>();

  approve(app: string, options: { displayName?: string; persistent?: boolean } = {}): void {
    this.approvals.set(app, {
      app,
      displayName: options.displayName,
      persistent: options.persistent ?? false,
    });
  }

  isApproved(app: string): boolean {
    return this.approvals.has(app);
  }

  revoke(app: string): void {
    this.approvals.delete(app);
  }

  revokeAll(): void {
    this.approvals.clear();
  }

  assertApproved(app: string, required: boolean): void {
    if (required && !this.isApproved(app)) {
      throw new ComputerUseError("not_approved", `Computer Use requires approval to use ${app}`);
    }
  }

  list(): ApprovalRecord[] {
    return [...this.approvals.values()];
  }
}
