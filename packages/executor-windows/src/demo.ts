/**
 * Demo: runs the Windows executor against the mock adapter (no screen,
 * no Windows needed) and shows what the real PowerShell adapter does on
 * this machine. Run: npm run demo
 */
import { MockPlatformAdapter } from "./adapter.js";
import { WindowsExecutor } from "./executor.js";
import { PowerShellAdapter } from "./powershell-adapter.js";
import { resolverFromContext } from "./resolver.js";
import type { DecisionLike } from "@voice-access/executor-core";

async function main(): Promise<void> {
  // 1. The real adapter, on this Linux VM: fails fast with a clear error.
  try {
    const real = new PowerShellAdapter();
    console.log("real adapter:", await real.screenSize());
  } catch (error) {
    console.log(
      "real adapter (expected on Linux):",
      error instanceof Error ? error.message : error,
    );
  }

  // 2. The same executor, against the mock: full decision flow.
  const mock = new MockPlatformAdapter();
  mock.foreground = { app: "WhatsApp", windowTitle: "WhatsApp" };
  mock.elements = [
    { name: "search box", controlType: "Edit", x: 100, y: 40, width: 300, height: 36 },
    { name: "Mario Rossi", controlType: "ListItem", x: 100, y: 100, width: 300, height: 60 },
    { name: "send button", controlType: "Button", x: 700, y: 600, width: 80, height: 40 },
  ];
  const executor = new WindowsExecutor(mock);
  const resolver = resolverFromContext(await executor.screenContext());

  const decisions: Array<{ decision: DecisionLike; confirmed?: boolean }> = [
    { decision: { intent: "open_app", target: "WhatsApp", text: null, confidence: 0.97, risk: "low" } },
    { decision: { intent: "click", target: "Mario Rossi", text: null, confidence: 0.95, risk: "low" } },
    { decision: { intent: "write", target: null, text: "Arrivo tra 10 minuti", confidence: 0.96, risk: "low" } },
    { decision: { intent: "send", target: "send button", text: null, confidence: 0.99, risk: "high" } },
    { decision: { intent: "send", target: "send button", text: null, confidence: 0.99, risk: "high" }, confirmed: true },
    { decision: { intent: "call", target: "Mario Rossi", text: null, confidence: 0.99, risk: "high" }, confirmed: true },
  ];
  for (const { decision, confirmed } of decisions) {
    const result = await executor.executeDecision(decision, resolver, { confirmed });
    console.log(
      `${decision.intent} ${decision.target ?? ""} -> ${result.status}` +
        (result.detail ? ` (${result.detail})` : ""),
    );
  }
  console.log("undo ->", (await executor.execute({ type: "undo" })).status);
  console.log("adapter calls:", JSON.stringify(mock.calls, null, 2));
}

await main();
