import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  actionFromDecision,
  isOnScreen,
  refusalReason,
  type DecisionLike,
  type TargetResolver,
} from "@voice-access/executor-core";
import { MacOSExecutor } from "../src/executor.js";
import { MockAdapter } from "../src/mock-adapter.js";
import { flagsFor, keyCodeFor } from "../src/keycodes.js";
import { commandFor, QuartzAdapter } from "../src/quartz-adapter.js";

const resolver: TargetResolver = {
  resolve: (target: string) =>
    target === "missing" ? null : { x: 100, y: 200 },
};

function decision(
  partial: Partial<DecisionLike>,
): DecisionLike {
  return {
    intent: "click",
    target: "send button",
    text: null,
    confidence: 0.95,
    risk: "low",
    ...partial,
  };
}

describe("actionFromDecision (executor-core mapping)", () => {
  test("write/dictate map to type", () => {
    assert.deepEqual(
      actionFromDecision(decision({ intent: "write", text: "ciao" }), resolver),
      { type: "type", text: "ciao" },
    );
    assert.deepEqual(
      actionFromDecision(
        decision({ intent: "dictate", text: "ciao Mario" }),
        resolver,
      ),
      { type: "type", text: "ciao Mario" },
    );
  });

  test("write without text maps to nothing", () => {
    assert.equal(
      actionFromDecision(decision({ intent: "write", text: null }), resolver),
      null,
    );
  });

  test("click resolves the target to coordinates", () => {
    assert.deepEqual(
      actionFromDecision(decision({ intent: "click" }), resolver),
      { type: "click", x: 100, y: 200 },
    );
  });

  test("click with an unresolvable target maps to nothing — never guess", () => {
    assert.equal(
      actionFromDecision(
        decision({ intent: "click", target: "missing" }),
        resolver,
      ),
      null,
    );
  });

  test("open_app uses the target as the app name", () => {
    assert.deepEqual(
      actionFromDecision(
        decision({ intent: "open_app", target: "WhatsApp" }),
        resolver,
      ),
      { type: "open_app", app: "WhatsApp" },
    );
  });

  test("scroll down is negative deltaY, up is positive", () => {
    assert.deepEqual(
      actionFromDecision(decision({ intent: "scroll" }), resolver),
      { type: "scroll", x: 100, y: 200, deltaY: -10 },
    );
    assert.deepEqual(
      actionFromDecision(
        decision({ intent: "scroll", text: "up" }),
        resolver,
      ),
      { type: "scroll", x: 100, y: 200, deltaY: 10 },
    );
  });

  test("send maps to an UNCONFIRMED send action", () => {
    assert.deepEqual(
      actionFromDecision(decision({ intent: "send" }), resolver),
      { type: "send", x: 100, y: 200, confirmed: false },
    );
  });

  test("high-risk intents have no executor action", () => {
    for (const intent of [
      "call",
      "pay",
      "delete",
      "share_location",
      "change_settings",
    ]) {
      assert.equal(
        actionFromDecision(decision({ intent }), resolver),
        null,
        intent,
      );
    }
  });

  test("ask_clarification and unknown intents map to nothing", () => {
    assert.equal(
      actionFromDecision(decision({ intent: "ask_clarification" }), resolver),
      null,
    );
    assert.equal(
      actionFromDecision(decision({ intent: "teleport" }), resolver),
      null,
    );
  });

  test("select resolves to a double-click on the target", () => {
    assert.deepEqual(
      actionFromDecision(decision({ intent: "select" }), resolver),
      { type: "double_click", x: 100, y: 200 },
    );
  });
});

describe("refusalReason (executor-core safety gate)", () => {
  test("unconfirmed send is refused, confirmed send is allowed", () => {
    assert.match(
      refusalReason({ type: "send", confirmed: false }) ?? "",
      /confirmation/,
    );
    assert.equal(refusalReason({ type: "send", confirmed: true }), null);
  });

  test("empty text / app name are refused", () => {
    assert.equal(refusalReason({ type: "type", text: "" }) !== null, true);
    assert.equal(
      refusalReason({ type: "open_app", app: "  " }) !== null,
      true,
    );
  });

  test("non-finite coordinates are refused", () => {
    assert.equal(
      refusalReason({ type: "click", x: Number.NaN, y: 1 }) !== null,
      true,
    );
  });

  test("isOnScreen rejects points outside the display", () => {
    assert.equal(isOnScreen(100, 100, { width: 1920, height: 1080 }), true);
    assert.equal(isOnScreen(1920, 100, { width: 1920, height: 1080 }), false);
    assert.equal(isOnScreen(-1, 100, { width: 1920, height: 1080 }), false);
  });
});

describe("keycodes", () => {
  test("common keys resolve to Apple keycodes", () => {
    assert.equal(keyCodeFor("enter"), 36);
    assert.equal(keyCodeFor("escape"), 53);
    assert.equal(keyCodeFor("tab"), 48);
    assert.equal(keyCodeFor("arrowleft"), 123);
    assert.equal(keyCodeFor("arrowup"), 126);
    assert.equal(keyCodeFor("f11"), 103);
    assert.equal(keyCodeFor("a"), 0);
  });

  test("unknown keys resolve to null", () => {
    assert.equal(keyCodeFor("teleport"), null);
    assert.equal(keyCodeFor(""), null);
  });

  test("modifier flags combine", () => {
    assert.equal(flagsFor(["cmd"]), 0x100000);
    assert.equal(flagsFor(["cmd", "shift"]), 0x100000 | 0x20000);
    assert.equal(flagsFor(["fn"]), 0x800000);
    assert.equal(flagsFor(["bogus"]), 0);
  });
});

describe("MacOSExecutor with MockAdapter", () => {
  function setup() {
    const adapter = new MockAdapter();
    const executor = new MacOSExecutor(adapter, {
      screenBounds: { width: 1920, height: 1080 },
      now: () => 1_700_000_000_000,
    });
    return { adapter, executor };
  }

  test("open_app, click, move, type dispatch to the adapter", async () => {
    const { adapter, executor } = setup();
    assert.equal(
      (await executor.execute({ type: "open_app", app: "WhatsApp" })).status,
      "ok",
    );
    assert.equal(
      (
        await executor.execute({
          type: "click",
          x: 10,
          y: 20,
          button: "right",
          clicks: 1,
        })
      ).status,
      "ok",
    );
    assert.equal(
      (await executor.execute({ type: "move", x: 5, y: 5 })).status,
      "ok",
    );
    assert.equal(
      (await executor.execute({ type: "type", text: "ciao Mario" })).status,
      "ok",
    );
    assert.deepEqual(adapter.calls, [
      { op: "openApp", app: "WhatsApp" },
      { op: "click", x: 10, y: 20, button: "right", clicks: 1 },
      { op: "move", x: 5, y: 5 },
      { op: "typeText", text: "ciao Mario" },
    ]);
  });

  test("double_click is two left clicks; select is a drag", async () => {
    const { adapter, executor } = setup();
    await executor.execute({ type: "double_click", x: 30, y: 40 });
    await executor.execute({ type: "select", x: 1, y: 2, x2: 300, y2: 400 });
    assert.deepEqual(adapter.calls, [
      { op: "click", x: 30, y: 40, button: "left", clicks: 2 },
      { op: "drag", x: 1, y: 2, x2: 300, y2: 400 },
    ]);
  });

  test("key presses pass through with modifiers", async () => {
    const { adapter, executor } = setup();
    await executor.execute({ type: "key", key: "enter", modifiers: [] });
    await executor.execute({ type: "key", key: "c", modifiers: ["cmd"] });
    assert.deepEqual(adapter.calls, [
      { op: "keyPress", key: "enter", modifiers: [] },
      { op: "keyPress", key: "c", modifiers: ["cmd"] },
    ]);
  });

  test("unknown key is refused and never reaches the adapter", async () => {
    const { adapter, executor } = setup();
    const result = await executor.execute({ type: "key", key: "teleport" });
    assert.equal(result.status, "refused");
    assert.equal(adapter.calls.length, 0);
  });

  test("scroll passes deltas through", async () => {
    const { adapter, executor } = setup();
    await executor.execute({
      type: "scroll",
      x: 100,
      y: 100,
      deltaX: 0,
      deltaY: -10,
    });
    assert.deepEqual(adapter.calls, [
      { op: "scroll", x: 100, y: 100, deltaX: 0, deltaY: -10 },
    ]);
  });

  test("unconfirmed send is refused; confirmed send clicks or presses Enter", async () => {
    const { adapter, executor } = setup();
    const refused = await executor.execute({
      type: "send",
      x: 100,
      y: 200,
      confirmed: false,
    });
    assert.equal(refused.status, "refused");
    assert.equal(adapter.calls.length, 0);

    await executor.execute({ type: "send", x: 100, y: 200, confirmed: true });
    await executor.execute({ type: "send", confirmed: true });
    assert.deepEqual(adapter.calls, [
      { op: "click", x: 100, y: 200, button: "left", clicks: 1 },
      { op: "keyPress", key: "enter", modifiers: [] },
    ]);
  });

  test("undo is Cmd+Z and clears the last action", async () => {
    const { adapter, executor } = setup();
    await executor.execute({ type: "type", text: "oops" });
    assert.notEqual(executor.lastAction(), null);
    const result = await executor.execute({ type: "undo" });
    assert.equal(result.status, "ok");
    assert.equal(executor.lastAction(), null);
    assert.deepEqual(adapter.calls, [
      { op: "typeText", text: "oops" },
      { op: "keyPress", key: "z", modifiers: ["cmd"] },
    ]);
  });

  test("back is Escape; home is Fn+F11", async () => {
    const { adapter, executor } = setup();
    await executor.execute({ type: "back" });
    await executor.execute({ type: "home" });
    assert.deepEqual(adapter.calls, [
      { op: "keyPress", key: "escape", modifiers: [] },
      { op: "keyPress", key: "f11", modifiers: ["fn"] },
    ]);
  });

  test("coordinates outside the screen are refused", async () => {
    const { adapter, executor } = setup();
    const result = await executor.execute({ type: "click", x: 5000, y: 10 });
    assert.equal(result.status, "refused");
    assert.match(result.detail ?? "", /outside/);
    assert.equal(adapter.calls.length, 0);
  });

  test("selection end outside the screen is refused", async () => {
    const { adapter, executor } = setup();
    const result = await executor.execute({
      type: "select",
      x: 10,
      y: 10,
      x2: 5000,
      y2: 10,
    });
    assert.equal(result.status, "refused");
    assert.equal(adapter.calls.length, 0);
  });

  test("empty text and empty app name are refused", async () => {
    const { adapter, executor } = setup();
    assert.equal(
      (await executor.execute({ type: "type", text: "" })).status,
      "refused",
    );
    assert.equal(
      (await executor.execute({ type: "open_app", app: "" })).status,
      "refused",
    );
    assert.equal(adapter.calls.length, 0);
  });

  test("adapter errors surface as failed, not thrown", async () => {
    const { adapter, executor } = setup();
    adapter.failWith = new Error("Accessibility permission denied");
    const result = await executor.execute({ type: "click", x: 10, y: 10 });
    assert.equal(result.status, "failed");
    assert.match(result.detail ?? "", /Accessibility permission denied/);
  });

  test("lastAction tracks the last successful action", async () => {
    const { executor } = setup();
    assert.equal(executor.lastAction(), null);
    await executor.execute({ type: "open_app", app: "Safari" });
    assert.deepEqual(executor.lastAction(), {
      action: { type: "open_app", app: "Safari" },
      executedAt: 1_700_000_000_000,
    });
  });
});

describe("QuartzAdapter command building (no Mac needed)", () => {
  test("click builds the exact helper invocation", () => {
    const { argv, stdin } = commandFor({
      op: "click",
      x: 100,
      y: 200,
      button: "left",
      clicks: 2,
    });
    assert.equal(stdin, null);
    assert.deepEqual(argv.slice(0, 2), ["python3", argv[1]]);
    assert.ok(argv[1].endsWith("scripts/macos-input.py"));
    assert.deepEqual(argv.slice(2), ["click", "100", "200", "left", "2"]);
  });

  test("type passes text on stdin, never in argv", () => {
    const { argv, stdin } = commandFor({
      op: "typeText",
      text: 'ciao "Mario" $HOME',
    });
    assert.deepEqual(argv.slice(2), ["type"]);
    assert.equal(stdin, 'ciao "Mario" $HOME');
    assert.ok(!argv.join(" ").includes("Mario"));
  });

  test("keyPress encodes keycode + modifier flags", () => {
    const { argv } = commandFor({
      op: "keyPress",
      key: "c",
      modifiers: ["cmd"],
    });
    // c = keycode 8, cmd = 0x100000 = 1048576
    assert.deepEqual(argv.slice(2), ["key", "8", "1048576"]);
  });

  test("keyPress with an unknown key throws before spawning", () => {
    assert.throws(
      () =>
        commandFor({ op: "keyPress", key: "teleport", modifiers: [] }),
      /unknown key/,
    );
  });

  test("open and screensize commands", () => {
    assert.deepEqual(commandFor({ op: "openApp", app: "WhatsApp" }).argv.slice(2), [
      "open",
      "WhatsApp",
    ]);
    assert.deepEqual(
      commandFor({ op: "screenSize" }).argv.slice(2),
      ["screensize"],
    );
  });

  test("on Linux every call fails fast with the macOS-only error", async () => {
    const adapter = new QuartzAdapter();
    // Note: MACOS_ONLY_ERROR contains literal parens, so it cannot be
    // used as a RegExp source unescaped — match on a plain substring.
    await assert.rejects(adapter.move(1, 1), /runs only on macOS/);
    await assert.rejects(adapter.screenSize(), /runs only on macOS/);
  });
});
