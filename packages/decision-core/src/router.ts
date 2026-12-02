import { isHighRisk } from "./safety.js";
import type { Decision, RoutingResult } from "./types.js";

/**
 * Router: deterministic code, no AI. Confidence x risk, per ARCHITECTURE.md §2.
 *
 * | confidence   | risk        | outcome                  |
 * | >= 0.90      | low         | execute                  |
 * | >= 0.90      | medium      | execute + confirmation   |
 * | 0.70 – 0.89  | low/medium  | execute + confirmation   |
 * | 0.70 – 0.89  | high        | ask confirmation first   |
 * | < 0.70       | any         | escalate to System Two   |
 * | any          | high-risk   | never auto-execute       |
 *
 * Medium-risk actions never run silently, even at high confidence.
 * High-risk actions (send, call, pay, delete, share location, change
 * settings) always ask first — the safety policy overrides the table.
 */
export function route(decision: Decision): RoutingResult {
  if (isHighRisk(decision)) {
    if (decision.confidence < 0.7) {
      return {
        outcome: "escalate",
        reason: "high-risk action with low confidence: escalate to System Two",
        speak: "Non sono sicuro. Puoi ripetere?",
      };
    }
    return {
      outcome: "ask_confirmation",
      reason: "high-risk action: always ask first",
      speak: confirmationQuestion(decision),
    };
  }

  if (decision.confidence < 0.7) {
    return {
      outcome: "escalate",
      reason: "confidence below 0.70: escalate to System Two",
      speak: "Non sono sicuro. Puoi ripetere?",
    };
  }

  if (decision.risk === "medium" || decision.confidence < 0.9) {
    return {
      outcome: "execute_with_confirmation",
      reason:
        decision.risk === "medium"
          ? "medium risk: execute with spoken confirmation"
          : "confidence 0.70–0.89: execute with spoken confirmation",
      speak: confirmationSpoken(decision),
    };
  }

  return {
    outcome: "execute",
    reason: "confidence >= 0.90 and low risk: execute immediately",
    speak: null,
  };
}

function confirmationQuestion(decision: Decision): string {
  const target = decision.target ? ` ${decision.target}` : "";
  switch (decision.intent) {
    case "send":
      return `Invio${target}, confermi?`;
    case "call":
      return `Chiamo${target}, confermi?`;
    case "pay":
      return `Pago${target}, confermi?`;
    case "delete":
      return `Elimino${target}, confermi?`;
    case "share_location":
      return `Condivido la posizione${target}, confermi?`;
    case "change_settings":
      return `Modifico le impostazioni${target}, confermi?`;
    default:
      return `Eseguo${target}, confermi?`;
  }
}

function confirmationSpoken(decision: Decision): string {
  const target = decision.target ?? "";
  switch (decision.intent) {
    case "open_app":
      return `Apro ${target}`;
    case "click":
      return `Premo ${target}`;
    case "select":
      return `Seleziono ${target}`;
    case "scroll":
      return "Scorro";
    case "write":
    case "dictate":
      return "Scrivo";
    case "undo":
      return "Annullo";
    default:
      return "Eseguo";
  }
}
