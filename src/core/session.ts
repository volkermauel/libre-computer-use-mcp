import { mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { ComputerUseError } from "./types.ts";

export interface TurnMetadata {
  home?: string;
  conversationId: string;
  turnId: string;
}

export interface InterruptMarkerOptions {
  home: string;
  conversationId: string;
  turnId: string;
  interruptDir?: string;
}

export function safePathSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "_");
}

export function interruptMarkerPath(options: InterruptMarkerOptions): string {
  const dir = options.interruptDir ?? join(options.home, "cache", "computer-use", "interrupts");
  return join(dir, safePathSegment(options.conversationId), safePathSegment(options.turnId));
}

export function writeInterruptMarker(options: InterruptMarkerOptions, reason: string): string {
  const path = interruptMarkerPath(options);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, reason, "utf8");
  return path;
}

export function hasInterruptMarker(options: InterruptMarkerOptions): boolean {
  return existsSync(interruptMarkerPath(options));
}

export function clearInterruptMarker(options: InterruptMarkerOptions): void {
  rmSync(interruptMarkerPath(options), { force: true });
}

export type StopReason = "physical_escape" | "user_stop" | "turn_ended";

export interface SessionState {
  active: boolean;
  turnKey: string | null;
  interrupted: boolean;
  stopReason: StopReason | null;
}

/**
 * Models the turn-scoped state of Computer Use.
 *
 * A physical Escape press interrupts the current turn. Further calls fail with a
 * stable message until end_turn()/beginTurn() clears the turn state.
 */
export class TurnSession {
  private active = false;
  private turnKey: string | null = null;
  private interrupted = false;
  private stopReason: StopReason | null = null;
  private marker: InterruptMarkerOptions | null = null;
  private readonly onInterruptListeners = new Set<(reason: StopReason) => void>();

  get state(): SessionState {
    return {
      active: this.active,
      turnKey: this.turnKey,
      interrupted: this.interrupted,
      stopReason: this.stopReason,
    };
  }

  beginTurn(turnKey?: string, marker?: InterruptMarkerOptions): void {
    this.active = true;
    this.turnKey = turnKey ?? null;
    this.interrupted = false;
    this.stopReason = null;
    this.marker = marker ?? null;
    if (marker) clearInterruptMarker(marker);
  }

  endTurn(): void {
    if (this.marker) clearInterruptMarker(this.marker);
    this.active = false;
    this.turnKey = null;
    this.interrupted = false;
    this.stopReason = null;
    this.marker = null;
  }

  interrupt(reason: StopReason = "physical_escape", marker?: InterruptMarkerOptions): void {
    this.active = false;
    this.interrupted = true;
    this.stopReason = reason;
    const target = marker ?? this.marker;
    if (target) writeInterruptMarker(target, reason);
    for (const listener of this.onInterruptListeners) listener(reason);
  }

  onInterrupt(listener: (reason: StopReason) => void): () => void {
    this.onInterruptListeners.add(listener);
    return () => this.onInterruptListeners.delete(listener);
  }

  isInterrupted(): boolean {
    return this.interrupted;
  }

  assertActive(): void {
    if (this.interrupted) {
      throw new ComputerUseError(
        "stopped_by_user",
        "Computer Use was stopped by the user with the physical Escape key. Stop your work, do not call further Computer Use tools in this turn, and send a final message noting that the user stopped Computer Use.",
      );
    }
  }
}
