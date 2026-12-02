/**
 * executor-windows tests. No screen, no Windows needed: everything runs
 * against MockPlatformAdapter, except one test that checks the real
 * PowerShellAdapter fails fast and clearly on a non-Windows OS.
 * Run: npm test
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  actionFromDecision,
  isOnScreen,
  refusalReason,
  type DecisionLike,
  type TargetResolver,
} from "@voice-access/executor-core";
import {
  MockPlatformAdapter,
  PowerShellAdapter,
  WindowsExecutor,
  keyCodeFor,
  modifierVkFor,
  resolverFromContext,
  type ScreenContext,
} from "../src/index.js";

const ELEMENTS: ScreenContext["elements"] = [
  { name: "search box", controlType: "Edit", x: 100, y: 40, width: 300, height: 36 },
  { name: "Mario Rossi", controlType: "ListItem", x: 100, y: 100, width: 300, height: 60 },
  { name: "send button", controlType: "Button", x: 700, y: 600, width: 80, height: 40 },
];

function context(): ScreenContext {
  return { app: "WhatsApp", windowTitle: "WhatsApp", elements: ELEMENTS };
}

function executorWithMock(): { executor: WindowsExecutor; mock: MockPlatformAdapter } {
  const mock = new MockPlatformAdapter();
  mock.foreground = { app: "WhatsApp", windowTitle: "WhatsApp" };
  mock.elements = ELEMENTS;
  return { executor: new WindowsExecutor(mock), mock };
}

function decision(partial: Partial<DecisionLike>): DecisionLike {
  return {
    intent: "open_app",
    target: "WhatsApp",
    text: null,
    confidence: 0.97,
    risk: "low",
    ...partial,
  };
}

describe("keymap (Windows virtual-key codes)", () => {
  test("control keys", () => {
    assert.equal(keyCodeFor("enter"), 0x0d);
    assert.equal(keyCodeFor("escape"), 0x1b);
    assert.equal(keyCodeFor("tab"), 0x09);
    assert.equal(keyCodeFor("space"), 0x20);
    assert.equal(keyCodeFor("backspace"), 0x08);
    assert.equal(keyCodeFor("delete"), 0x2e);
  });
  test("arrows and navigation", () => {
    assert.equal(keyCodeFor("arrowleft"), 0x25);
    assert.equal(keyCodeFor("arrowup"), 0x26);
    assert.equal(keyCodeFor("arrowright"), 0x27);
    assert.equal(keyCodeFor("arrowdown"), 0x28);
    assert.equal(keyCodeFor("home"), 0x24);
    assert.equal(keyCodeFor("pagedown"), 0x22);
    assert.equal(keyCodeFor("f5"), 0x74);
  });
  test("letters, digits, Windows key", () => {
    assert.equal(keyCodeFor("a"), 0x41);
    assert.equal(keyCodeFor("z"), 0x5a);
    assert.equal(keyCodeFor("5"), 0x35);
    assert.equal(keyCodeFor("win"), 0x5b);
  });
  test("unknown key -> null (executor refuses instead of guessing)", () => {
    assert.equal(keyCodeFor("launch_rocket"), null);
  });
  test("modifiers: cmd maps to the Windows key, fn has no equivalent", () => {
    assert.equal(modifierVkFor("cmd"), 0x5b);
    assert.equal(modifierVkFor("ctrl"), 0x11);
    assert.equal(modifierVkFor("alt"), 0x12);
    assert.equal(modifierVkFor("shift"), 0x10);
    assert.equal(modifierVkFor("fn"), null);
  });
});

describe("shared decision mapping (executor-core)", () => {
  const resolver = resolverFromContext(context());
  test("write / dictate -> type", () => {
    assert.deepEqual(actionFromDecision(decision({ intent: "write", text: "ciao" }), resolver), {
      type: "type",
      text: "ciao",
    });
    assert.deepEqual(actionFromDecision(decision({ intent: "dictate", text: "ciao" }), resolver), {
      type: "type",
      text: "ciao",
    });
  });
  test("write without text -> null", () => {
    assert.equal(actionFromDecision(decision({ intent: "write", text: null }), resolver), null);
  });
  test("click resolves a named target to its centre", () => {
    assert.deepEqual(
      actionFromDecision(decision({ intent: "click", target: "send button" }), resolver),
      { type: "click", x: 740, y: 620 },
    );
  });
  test("click with an invisible target -> null (never guess)", () => {
    assert.equal(
      actionFromDecision(decision({ intent: "click", target: "no such button" }), resolver),
      null,
    );
  });
  test("select resolves and double-clicks", () => {
    assert.deepEqual(
      actionFromDecision(decision({ intent: "select", target: "Mario Rossi" }), resolver),
      { type: "double_click", x: 250, y: 130 },
    );
  });
  test("open_app", () => {
    assert.deepEqual(actionFromDecision(decision({ intent: "open_app", target: "WhatsApp" }), resolver), {
      type: "open_app",
      app: "WhatsApp",
    });
  });
  test("scroll defaults to one step down at (0,0)", () => {
    assert.deepEqual(actionFromDecision(decision({ intent: "scroll" }), resolver), {
      type: "scroll",
      x: 0,
      y: 0,
      deltaY: -10,
    });
    assert.deepEqual(
      actionFromDecision(decision({ intent: "scroll", text: "up" }), resolver)?.type,
      "scroll",
    );
  });
  test("send maps to unconfirmed send", () => {
    assert.deepEqual(
      actionFromDecision(decision({ intent: "send", target: "send button" }), resolver),
      { type: "send", x: 740, y: 620, confirmed: false },
    );
  });
  test("high-risk intents map to null, even the ones with a target", () => {
    for (const intent of ["call", "pay", "delete", "share_location", "change_settings"]) {
      assert.equal(actionFromDecision(decision({ intent }), resolver), null, intent);
    }
  });
  test("ask_clarification and unknown intents -> null", () => {
    assert.equal(actionFromDecision(decision({ intent: "ask_clarification" }), resolver), null);
    assert.equal(actionFromDecision(decision({ intent: "launch_rocket" }), resolver), null);
  });
});

describe("shared safety gate (executor-core)", () => {
  test("unconfirmed send is refused", () => {
    assert.equal(refusalReason({ type: "send", confirmed: false }), "send requires user confirmation first");
    assert.equal(refusalReason({ type: "send", confirmed: true }), null);
  });
  test("empty type / app refused, NaN coordinates refused", () => {
    assert.equal(refusalReason({ type: "type", text: "" }), "cannot type empty text");
    assert.equal(refusalReason({ type: "open_app", app: "  " }), "cannot open an app with an empty name");
    assert.equal(refusalReason({ type: "click", x: Number.NaN, y: 10 }), "coordinates must be finite numbers");
  });
  test("isOnScreen bounds", () => {
    assert.equal(isOnScreen(0, 0, { width: 1920, height: 1080 }), true);
    assert.equal(isOnScreen(1919, 1079, { width: 1920, height: 1080 }), true);
    assert.equal(isOnScreen(1920, 0, { width: 1920, height: 1080 }), false);
    assert.equal(isOnScreen(-1, 0, { width: 1920, height: 1080 }), false);
  });
});

describe("resolverFromContext (snapshot target resolution)", () => {
  test("exact match, then substring, then null", () => {
    const resolver = resolverFromContext(context());
    assert.deepEqual(resolver.resolve("send button"), { x: 740, y: 620 });
    assert.deepEqual(resolver.resolve("send"), { x: 740, y: 620 });
    assert.deepEqual(resolver.resolve("SEARCH BOX"), { x: 250, y: 58 });
    assert.equal(resolver.resolve("nope"), null);
    assert.equal(resolver.resolve("  "), null);
  });
});

describe("WindowsExecutor with MockPlatformAdapter", () => {
  test("open_app, click, double_click, move, type reach the adapter", async () => {
    const { executor, mock } = executorWithMock();
    assert.equal((await executor.execute({ type: "open_app", app: "WhatsApp" })).status, "ok");
    assert.equal((await executor.execute({ type: "click", x: 100, y: 200 })).status, "ok");
    assert.equal((await executor.execute({ type: "double_click", x: 100, y: 200 })).status, "ok");
    assert.equal((await executor.execute({ type: "move", x: 10, y: 20 })).status, "ok");
    assert.equal((await executor.execute({ type: "type", text: "ciao" })).status, "ok");
    assert.deepEqual(mock.callsOf("openApp"), [["WhatsApp"]]);
    assert.deepEqual(mock.callsOf("click"), [
      [100, 200, "left", 1],
      [100, 200, "left", 2],
    ]);
    assert.deepEqual(mock.callsOf("move"), [[10, 20]]);
    assert.deepEqual(mock.callsOf("typeText"), [["ciao"]]);
  });

  test("right-click and scroll pass button/deltas through", async () => {
    const { executor, mock } = executorWithMock();
    await executor.execute({ type: "click", x: 5, y: 5, button: "right", clicks: 1 });
    await executor.execute({ type: "scroll", x: 960, y: 540, deltaY: -10 });
    await executor.execute({ type: "scroll", x: 960, y: 540, deltaY: 10, deltaX: 5 });
    assert.deepEqual(mock.callsOf("click"), [[5, 5, "right", 1]]);
    assert.deepEqual(mock.callsOf("scroll"), [
      [960, 540, 0, -10],
      [960, 540, 5, 10],
    ]);
  });

  test("scroll at (0,0) scrolls at the screen centre", async () => {
    const { executor, mock } = executorWithMock();
    assert.equal((await executor.execute({ type: "scroll", x: 0, y: 0, deltaY: -10 })).status, "ok");
    assert.deepEqual(mock.callsOf("scroll"), [[960, 540, 0, -10]]);
  });

  test("rectangle select drags", async () => {
    const { executor, mock } = executorWithMock();
    await executor.execute({ type: "select", x: 10, y: 20, x2: 300, y2: 40 });
    assert.deepEqual(mock.callsOf("drag"), [[10, 20, 300, 40]]);
  });

  test("key, back (Alt+Left), home (Win key)", async () => {
    const { executor, mock } = executorWithMock();
    await executor.execute({ type: "key", key: "enter" });
    await executor.execute({ type: "key", key: "z", modifiers: ["ctrl"] });
    await executor.execute({ type: "back" });
    await executor.execute({ type: "home" });
    assert.deepEqual(mock.callsOf("keyPress"), [
      ["enter", []],
      ["z", ["ctrl"]],
      ["left", ["alt"]],
      ["win", []],
    ]);
  });

  test("unknown key and fn modifier are refused, adapter never called", async () => {
    const { executor, mock } = executorWithMock();
    const r1 = await executor.execute({ type: "key", key: "launch_rocket" });
    const r2 = await executor.execute({ type: "key", key: "z", modifiers: ["fn"] });
    assert.equal(r1.status, "refused");
    assert.equal(r2.status, "refused");
    assert.equal(mock.callsOf("keyPress").length, 0);
  });

  test("out-of-screen clicks are refused, adapter never called", async () => {
    const { executor, mock } = executorWithMock();
    const r = await executor.execute({ type: "click", x: 5000, y: 100 });
    assert.equal(r.status, "refused");
    assert.match(r.detail ?? "", /outside the screen/);
    assert.equal(mock.callsOf("click").length, 0);
  });

  test("empty text and empty app are refused", async () => {
    const { executor, mock } = executorWithMock();
    assert.equal((await executor.execute({ type: "type", text: "" })).status, "refused");
    assert.equal((await executor.execute({ type: "open_app", app: "" })).status, "refused");
    assert.equal(mock.calls.length, 0); // refused by the safety gate, adapter never touched
  });

  test("adapter errors come back as failed, never thrown", async () => {
    const { executor, mock } = executorWithMock();
    mock.failOn = "openApp";
    const r = await executor.execute({ type: "open_app", app: "WhatsApp" });
    assert.equal(r.status, "failed");
    assert.match(r.detail ?? "", /mock failure/);
  });

  test("dry-run validates but never touches the adapter", async () => {
    const mock = new MockPlatformAdapter();
    const executor = new WindowsExecutor(mock, { dryRun: true, screenBounds: { width: 1920, height: 1080 } });
    const r = await executor.execute({ type: "click", x: 100, y: 100 });
    assert.equal(r.status, "ok");
    assert.match(r.detail ?? "", /dry-run/);
    assert.equal(mock.calls.length, 0);
    const bad = await executor.execute({ type: "click", x: 5000, y: 100 });
    assert.equal(bad.status, "refused");
  });

  test("undo works within 30s (Ctrl+Z), then is consumed", async () => {
    let now = 1000;
    const mock = new MockPlatformAdapter();
    const executor = new WindowsExecutor(mock, { now: () => now });
    await executor.execute({ type: "open_app", app: "WhatsApp" });
    now += 29_000;
    assert.equal((await executor.execute({ type: "undo" })).status, "ok");
    assert.deepEqual(mock.callsOf("keyPress"), [["z", ["ctrl"]]]);
    assert.equal((await executor.execute({ type: "undo" })).status, "refused");
  });

  test("undo expires after 30s", async () => {
    let now = 1000;
    const mock = new MockPlatformAdapter();
    const executor = new WindowsExecutor(mock, { now: () => now });
    await executor.execute({ type: "open_app", app: "WhatsApp" });
    now += 30_001;
    assert.equal((await executor.execute({ type: "undo" })).status, "refused");
    assert.equal(mock.callsOf("keyPress").length, 0);
    assert.equal(executor.lastAction(), null);
  });

  test("screenContext is text-only: app + element names", async () => {
    const { executor } = executorWithMock();
    const ctx = await executor.screenContext();
    assert.equal(ctx.app, "WhatsApp");
    assert.deepEqual(ctx.elements.map((e) => e.name), ["search box", "Mario Rossi", "send button"]);
    assert.ok(!JSON.stringify(ctx).includes("Arrivo"));
  });
});

describe("executeDecision (decision -> screen, with confirmation)", () => {
  test("open_app / click / write execute through the resolver", async () => {
    const { executor, mock } = executorWithMock();
    const resolver = resolverFromContext(context());
    assert.equal((await executor.executeDecision(decision({ intent: "open_app", target: "WhatsApp" }), resolver)).status, "ok");
    assert.equal((await executor.executeDecision(decision({ intent: "click", target: "Mario Rossi" }), resolver)).status, "ok");
    assert.equal((await executor.executeDecision(decision({ intent: "write", text: "ciao" }), resolver)).status, "ok");
    assert.deepEqual(mock.callsOf("click"), [[250, 130, "left", 1]]);
    assert.deepEqual(mock.callsOf("typeText"), [["ciao"]]);
  });

  test("send without confirmation is refused; with confirmation it clicks the send control", async () => {
    const { executor, mock } = executorWithMock();
    const resolver = resolverFromContext(context());
    const send = decision({ intent: "send", target: "send button" });
    const refused = await executor.executeDecision(send, resolver);
    assert.equal(refused.status, "refused");
    assert.equal(mock.callsOf("click").length, 0);
    const ok = await executor.executeDecision(send, resolver, { confirmed: true });
    assert.equal(ok.status, "ok");
    assert.deepEqual(mock.callsOf("click"), [[740, 620, "left", 1]]);
  });

  test("confirmed send without coordinates presses Enter", async () => {
    const { executor, mock } = executorWithMock();
    const emptyResolver: TargetResolver = { resolve: () => null };
    const ok = await executor.executeDecision(
      decision({ intent: "send", target: null }),
      emptyResolver,
      { confirmed: true },
    );
    assert.equal(ok.status, "ok");
    assert.deepEqual(mock.callsOf("keyPress"), [["enter", []]]);
  });

  test("high-risk intents are refused even when confirmed", async () => {
    const { executor, mock } = executorWithMock();
    const resolver = resolverFromContext(context());
    for (const intent of ["call", "pay", "delete", "share_location", "change_settings"]) {
      const r = await executor.executeDecision(decision({ intent }), resolver, { confirmed: true });
      assert.equal(r.status, "refused", intent);
    }
    assert.equal(mock.calls.length, 0); // refused at mapping time, adapter never touched
  });

  test("unresolvable click target is refused, nothing is clicked", async () => {
    const { executor, mock } = executorWithMock();
    const resolver = resolverFromContext(context());
    const r = await executor.executeDecision(decision({ intent: "click", target: "ghost button" }), resolver);
    assert.equal(r.status, "refused");
    assert.equal(mock.callsOf("click").length, 0);
  });
});

describe("PowerShellAdapter (real Windows path)", () => {
  test("fails fast with a clear error on non-Windows", async () => {
    if (process.platform === "win32") return; // on Windows this would run for real
    const adapter = new PowerShellAdapter();
    await assert.rejects(adapter.screenSize(), /only on Windows/);
    await assert.rejects(adapter.move(1, 1), /only on Windows/);
    await assert.rejects(adapter.findElement("x"), /only on Windows/);
  });
});
