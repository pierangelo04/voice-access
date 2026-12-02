/**
 * Shared types for voice-access decision-core.
 *
 * The intent schema is defined once, here. Jev can only return values from
 * this schema, and the executor can only receive values from it — a type
 * error is impossible by construction, on both sides.
 */

/** Every action the executor is allowed to perform. Anything else is refused. */
export const INTENTS = [
  "write",
  "click",
  "open_app",
  "scroll",
  "select",
  "send",
  "dictate",
  "undo",
  "ask_clarification",
  // High-risk actions: present in the schema so Jev can name them, but the
  // safety policy (safety.ts) never lets them auto-execute.
  "call",
  "pay",
  "delete",
  "share_location",
  "change_settings",
] as const;

export type Intent = (typeof INTENTS)[number];

export type Risk = "low" | "medium" | "high";

/** A typed System One decision: unstructured state in, typed decision out. */
export interface Decision {
  intent: Intent;
  /** e.g. "WhatsApp", "search box", "send button". Null when not applicable. */
  target: string | null;
  /** Only for write / dictate. Null otherwise. */
  text: string | null;
  /** Calibrated confidence, 0..1. */
  confidence: number;
  risk: Risk;
}

/** Text-only screen context from the accessibility tree. No screenshots. */
export interface ScreenContext {
  app: string | null;
  screen: string | null;
  focused_element: string | null;
  /** Visible buttons, fields, contacts — what can be clicked, not pixels. */
  visible_actions: string[];
}

export interface UserProfile {
  language: string;
  confirmation_style: "always" | "high_risk_only";
}

/**
 * Everything Jev receives: transcribed voice + screen context + history.
 * Text state only — never audio, never screenshots, never passwords.
 */
export interface JevState {
  transcript: string;
  app: string | null;
  screen: string | null;
  focused_element: string | null;
  visible_actions: string[];
  /** Last actions, names only (e.g. "opened WhatsApp"), never contents. */
  last_actions: string[];
  language: string;
  confirmation_style: "always" | "high_risk_only";
}

export type RoutingOutcome =
  | "execute"
  | "execute_with_confirmation"
  | "ask_confirmation"
  | "escalate";

export interface RoutingResult {
  outcome: RoutingOutcome;
  /** Why this outcome was chosen (deterministic, for logs and debugging). */
  reason: string;
  /** Short spoken feedback, if any. Null when the action runs silently. */
  speak: string | null;
}

export function isIntent(value: unknown): value is Intent {
  return (
    typeof value === "string" &&
    (INTENTS as readonly string[]).includes(value)
  );
}

function isRisk(value: unknown): value is Risk {
  return value === "low" || value === "medium" || value === "high";
}

/**
 * Validate a raw provider response against the fixed output schema.
 * Returns null for anything outside the schema — Jev cannot invent an
 * action, and an invalid response is rejected, never executed.
 */
export function validateDecision(raw: unknown): Decision | null {
  if (typeof raw !== "object" || raw === null) return null;
  const d = raw as Record<string, unknown>;
  if (!isIntent(d.intent)) return null;
  if (d.target !== null && typeof d.target !== "string") return null;
  if (d.text !== null && typeof d.text !== "string") return null;
  if (
    typeof d.confidence !== "number" ||
    Number.isNaN(d.confidence) ||
    d.confidence < 0 ||
    d.confidence > 1
  ) {
    return null;
  }
  if (!isRisk(d.risk)) return null;
  return {
    intent: d.intent,
    target: d.target as string | null,
    text: d.text as string | null,
    confidence: d.confidence,
    risk: d.risk,
  };
}
