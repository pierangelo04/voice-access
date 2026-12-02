import type { Decision, Intent, RoutingOutcome } from "./types.js";

/**
 * Safety policy (ARCHITECTURE.md §7). The executor only runs what the
 * router returns, and the router consults this module first.
 */

/** Actions that are never executed alone: always ask first. */
export const HIGH_RISK_INTENTS: readonly Intent[] = [
  "send",
  "call",
  "pay",
  "delete",
  "share_location",
  "change_settings",
];

/**
 * A decision is high risk if Jev says so OR if the intent itself is on the
 * high-risk list — even if Jev scored it "low". The intent list wins.
 */
export function isHighRisk(decision: Decision): boolean {
  return (
    decision.risk === "high" ||
    (HIGH_RISK_INTENTS as readonly string[]).includes(decision.intent)
  );
}

/** Every action is reversible by voice for 30 seconds. */
export const UNDO_WINDOW_MS = 30_000;

export interface ExecutedAction {
  intent: Intent;
  target: string | null;
  /** Epoch ms when the action was executed. */
  executedAt: number;
}

/** Last executed action, undoable by voice ("annulla") within 30 seconds. */
export class UndoStack {
  private last: ExecutedAction | null = null;

  push(action: ExecutedAction): void {
    this.last = action;
  }

  /** Returns the action to reverse, or null if nothing is undoable. */
  undo(now: number = Date.now()): ExecutedAction | null {
    if (!this.last) return null;
    if (now - this.last.executedAt > UNDO_WINDOW_MS) {
      this.last = null;
      return null;
    }
    const action = this.last;
    this.last = null;
    return action;
  }
}

/**
 * Audit log (local only). Stores actions, never contents: intent + target +
 * outcome only. decision.text is never recorded.
 */
export interface AuditEntry {
  timestamp: string;
  intent: Intent;
  target: string | null;
  outcome: RoutingOutcome;
  latencyMs?: number;
}

export class AuditLog {
  private readonly entries: AuditEntry[] = [];

  record(
    decision: Decision,
    outcome: RoutingOutcome,
    latencyMs?: number,
  ): AuditEntry {
    const entry: AuditEntry = {
      timestamp: new Date().toISOString(),
      intent: decision.intent,
      target: decision.target,
      outcome,
      latencyMs,
    };
    this.entries.push(entry);
    return entry;
  }

  all(): readonly AuditEntry[] {
    return this.entries;
  }
}
