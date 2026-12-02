import type { DecisionProvider } from "./decision-provider.js";
import type { Decision, JevState } from "./types.js";

/**
 * MockDecisionProvider: a deterministic, rule-based stand-in for Jev.
 *
 * Used by the playground and the tests — no network, no API key, no phone.
 * It is NOT a real classifier: it matches a few Italian/English command
 * patterns and answers "ask_clarification" for anything it does not know.
 * Swap it for JevClient (or a local classifier) via the same interface.
 */
export class MockDecisionProvider implements DecisionProvider {
  readonly name = "mock";

  async decide(state: JevState): Promise<Decision> {
    const text = state.transcript.trim().toLowerCase();
    return matchCommand(text);
  }
}

function matchCommand(text: string): Decision {
  const rest = (prefixes: string[]): string | null => {
    for (const p of prefixes) {
      if (text.startsWith(p)) return text.slice(p.length).trim() || null;
    }
    return null;
  };

  let target: string | null;

  if (/^(annulla|undo|torna indietro|go back)/.test(text)) {
    return { intent: "undo", target: null, text: null, confidence: 0.96, risk: "low" };
  }
  target = rest(["apri ", "open "]);
  if (target) {
    return { intent: "open_app", target: appName(target), text: null, confidence: 0.97, risk: "low" };
  }
  if (/^(scorri giù|scorri su|scroll down|scroll up|scorri)/.test(text)) {
    return { intent: "scroll", target: text.includes("su") || text.includes("up") ? "up" : "down", text: null, confidence: 0.95, risk: "low" };
  }
  target = rest(["premi ", "clicca ", "click ", "tocca "]);
  if (target) {
    return { intent: "click", target, text: null, confidence: 0.93, risk: "low" };
  }
  target = rest(["seleziona ", "select "]);
  if (target) {
    return { intent: "select", target, text: null, confidence: 0.91, risk: "low" };
  }
  target = rest(["scrivi ", "write "]);
  if (target) {
    return { intent: "write", target: null, text: target, confidence: 0.92, risk: "low" };
  }
  target = rest(["detta ", "dictate "]);
  if (target) {
    return { intent: "dictate", target: null, text: target, confidence: 0.9, risk: "low" };
  }
  target = rest(["invia ", "manda ", "send "]);
  if (target) {
    // "invia il messaggio a Mario" -> target is the recipient, Mario.
    target = target.replace(/^(il messaggio a|a)\s+/i, "");
    return { intent: "send", target: capitalize(target), text: null, confidence: 0.95, risk: "high" };
  }
  target = rest(["chiama ", "call "]);
  if (target) {
    return { intent: "call", target: capitalize(target), text: null, confidence: 0.95, risk: "high" };
  }

  return { intent: "ask_clarification", target: null, text: null, confidence: 0.45, risk: "low" };
}

/** App names the mock knows how to spell; anything else gets capitalized. */
const KNOWN_APPS: Record<string, string> = {
  whatsapp: "WhatsApp",
  "google maps": "Google Maps",
  maps: "Google Maps",
  fotocamera: "Fotocamera",
  camera: "Fotocamera",
  telefono: "Telefono",
  messaggi: "Messaggi",
  chrome: "Chrome",
  gmail: "Gmail",
  youtube: "YouTube",
};

function appName(s: string): string {
  return KNOWN_APPS[s.toLowerCase()] ?? capitalize(s);
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
