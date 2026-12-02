/**
 * decision-core tests. No network, no Jev key, no phone needed.
 * Run: npm test
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import {
  AuditLog,
  JevClient,
  MockDecisionProvider,
  UndoStack,
  buildState,
  route,
  validateDecision,
  type Decision,
  type RoutingOutcome,
} from "../src/index.js";

interface Scenario {
  id: string;
  command: string;
  intent: Decision["intent"];
  target: string | null;
  text: string | null;
  confidence: number;
  risk: Decision["risk"];
  expected: RoutingOutcome;
}

function loadScenarios(): Scenario[] {
  const dir = dirname(fileURLToPath(import.meta.url));
  const path = join(dir, "..", "..", "..", "examples", "scenarios.yaml");
  const parsed = parse(readFileSync(path, "utf8")) as { scenarios: Scenario[] };
  return parsed.scenarios;
}

describe("30 scenarios (examples/scenarios.yaml)", () => {
  const scenarios = loadScenarios();

  test("there are exactly 30 scenarios", () => {
    assert.equal(scenarios.length, 30);
  });

  for (const s of scenarios) {
    test(`${s.id}: "${s.command}" -> ${s.expected}`, () => {
      const decision: Decision = {
        intent: s.intent,
        target: s.target,
        text: s.text,
        confidence: s.confidence,
        risk: s.risk,
      };
      assert.equal(route(decision).outcome, s.expected);
    });
  }

  test("no high-risk action ever routes to silent execute", () => {
    for (const s of scenarios) {
      if (["send", "call", "pay", "delete", "share_location", "change_settings"].includes(s.intent)) {
        assert.notEqual(s.expected, "execute", s.id);
      }
    }
  });
});

describe("router boundaries", () => {
  const base: Decision = { intent: "open_app", target: "WhatsApp", text: null, confidence: 0.9, risk: "low" };
  test("0.90 low -> execute", () => assert.equal(route({ ...base, confidence: 0.9 }).outcome, "execute"));
  test("0.89 low -> execute_with_confirmation", () => assert.equal(route({ ...base, confidence: 0.89 }).outcome, "execute_with_confirmation"));
  test("0.70 low -> execute_with_confirmation", () => assert.equal(route({ ...base, confidence: 0.7 }).outcome, "execute_with_confirmation"));
  test("0.69 low -> escalate", () => assert.equal(route({ ...base, confidence: 0.69 }).outcome, "escalate"));
  test("0.95 medium -> execute_with_confirmation (never silent)", () => assert.equal(route({ ...base, confidence: 0.95, risk: "medium" }).outcome, "execute_with_confirmation"));
  test("0.99 send -> ask_confirmation", () => assert.equal(route({ ...base, intent: "send", confidence: 0.99 }).outcome, "ask_confirmation"));
});

describe("validateDecision", () => {
  test("accepts a valid decision", () => {
    assert.notEqual(validateDecision({ intent: "open_app", target: "WhatsApp", text: null, confidence: 0.97, risk: "low" }), null);
  });
  test("rejects an invented intent", () => {
    assert.equal(validateDecision({ intent: "launch_rocket", target: null, text: null, confidence: 0.9, risk: "low" }), null);
  });
  test("rejects confidence out of range", () => {
    assert.equal(validateDecision({ intent: "click", target: "x", text: null, confidence: 1.5, risk: "low" }), null);
    assert.equal(validateDecision({ intent: "click", target: "x", text: null, confidence: -0.1, risk: "low" }), null);
  });
  test("rejects a non-object", () => assert.equal(validateDecision("open WhatsApp"), null));
});

describe("state-builder", () => {
  test("keeps only the last 5 actions and at most 20 visible actions", () => {
    const state = buildState({
      transcript: "apri WhatsApp",
      screen: { app: "WhatsApp", visible_actions: Array.from({ length: 30 }, (_, i) => `action-${i}`) },
      history: ["a", "b", "c", "d", "e", "f", "g"],
    });
    assert.equal(state.last_actions.length, 5);
    assert.deepEqual(state.last_actions, ["c", "d", "e", "f", "g"]);
    assert.equal(state.visible_actions.length, 20);
  });
  test("state contains no audio, screenshot or password fields", () => {
    const state = buildState({ transcript: "apri WhatsApp" });
    const keys = Object.keys(state);
    for (const forbidden of ["audio", "screenshot", "password", "image"]) {
      assert.ok(!keys.includes(forbidden), `state must not contain ${forbidden}`);
    }
  });
});

describe("safety", () => {
  test("undo works within 30s and expires after", () => {
    const stack = new UndoStack();
    stack.push({ intent: "open_app", target: "WhatsApp", executedAt: 1000 });
    assert.notEqual(stack.undo(1000 + 29_000), null);
    stack.push({ intent: "open_app", target: "WhatsApp", executedAt: 1000 });
    assert.equal(stack.undo(1000 + 30_001), null);
    assert.equal(stack.undo(), null);
  });
  test("audit log records actions, never message contents", () => {
    const log = new AuditLog();
    const entry = log.record(
      { intent: "write", target: "Mario Rossi", text: "secret message", confidence: 0.96, risk: "low" },
      "execute",
    );
    assert.equal(entry.intent, "write");
    assert.equal(entry.target, "Mario Rossi");
    assert.ok(!("text" in entry), "audit entries must not contain text");
    assert.ok(!JSON.stringify(entry).includes("secret message"));
  });
});

describe("mock provider", () => {
  test("'apri WhatsApp' -> open_app WhatsApp -> execute", async () => {
    const provider = new MockDecisionProvider();
    const decision = await provider.decide(buildState({ transcript: "apri WhatsApp" }));
    assert.equal(decision.intent, "open_app");
    assert.equal(decision.target, "WhatsApp");
    assert.equal(route(decision).outcome, "execute");
  });
  test("unknown command -> ask_clarification -> escalate", async () => {
    const provider = new MockDecisionProvider();
    const decision = await provider.decide(buildState({ transcript: "blablabla senza senso" }));
    assert.equal(decision.intent, "ask_clarification");
    assert.equal(route(decision).outcome, "escalate");
  });
});

describe("jev-client fallback (no live calls)", () => {
  test("network error -> ask_clarification with confidence 0", async () => {
    const client = new JevClient({
      apiKey: "test-key",
      fetchImpl: (async () => { throw new Error("offline"); }) as typeof fetch,
    });
    const d = await client.decide(buildState({ transcript: "apri WhatsApp" }));
    assert.deepEqual(d, { intent: "ask_clarification", target: null, text: null, confidence: 0, risk: "low" });
  });
  test("invalid schema in response -> ask_clarification", async () => {
    const client = new JevClient({
      apiKey: "test-key",
      fetchImpl: (async () => ({
        ok: true,
        json: async () => ({ intent: "launch_rocket", confidence: 0.99 }),
      })) as unknown as typeof fetch,
    });
    const d = await client.decide(buildState({ transcript: "apri WhatsApp" }));
    assert.equal(d.intent, "ask_clarification");
    assert.equal(d.confidence, 0);
  });
  test("valid response passes through unchanged", async () => {
    const client = new JevClient({
      apiKey: "test-key",
      fetchImpl: (async () => ({
        ok: true,
        json: async () => ({ intent: "open_app", target: "WhatsApp", text: null, confidence: 0.97, risk: "low" }),
      })) as unknown as typeof fetch,
    });
    const d = await client.decide(buildState({ transcript: "apri WhatsApp" }));
    assert.deepEqual(d, { intent: "open_app", target: "WhatsApp", text: null, confidence: 0.97, risk: "low" });
  });
});
