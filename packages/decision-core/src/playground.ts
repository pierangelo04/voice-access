/**
 * Playground: type a command, see the System One decision and the routing.
 *
 * Usage:
 *   npm run playground                  # interactive prompt
 *   npm run playground "apri WhatsApp"  # one or more commands, then exit
 *
 * Provider is picked from the environment: with TYPESAFE_API_KEY (or
 * OPENJEV_API_KEY / JEV_API_KEY) set it uses the live OpenJev client
 * (Codiv hosted by default, or a local server via TYPESAFE_BASE_URL);
 * without a key it uses the mock provider (no network, no cost).
 */
import * as readline from "node:readline";
import { createDecisionProvider } from "./provider-factory.js";
import { route } from "./router.js";
import { buildState } from "./state-builder.js";
import { AuditLog, UndoStack } from "./safety.js";

const provider = createDecisionProvider();
console.log(`Voice Access playground (System One: ${provider.name}).`);
const audit = new AuditLog();
const undoStack = new UndoStack();

async function handle(command: string): Promise<void> {
  const started = Date.now();
  const state = buildState({ transcript: command });
  const decision = await provider.decide(state);
  const result = route(decision);
  audit.record(decision, result.outcome, Date.now() - started);
  if (result.outcome === "execute" || result.outcome === "execute_with_confirmation") {
    undoStack.push({ intent: decision.intent, target: decision.target, executedAt: Date.now() });
  }
  console.log(JSON.stringify(decision));
  console.log(`→ ${result.outcome} — ${result.reason}`);
  if (result.speak) console.log(`  (voice) "${result.speak}"`);
}

async function main(): Promise<void> {
  const commands = process.argv.slice(2);
  if (commands.length > 0) {
    for (const command of commands) {
      console.log(`> "${command}"`);
      await handle(command);
    }
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('Type a command, "undo" to test undo, Ctrl+C to quit.');
  rl.setPrompt("> ");
  rl.prompt();
  rl.on("line", async (line) => {
    const command = line.trim();
    if (command) {
      if (/^(annulla|undo)$/i.test(command)) {
        const undone = undoStack.undo();
        console.log(undone ? `→ undo: reversing ${undone.intent} ${undone.target ?? ""}` : "→ undo: nothing to undo");
      } else {
        await handle(command);
      }
    }
    rl.prompt();
  });
}

await main();
