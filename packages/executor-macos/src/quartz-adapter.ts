/**
 * Real macOS adapter: shells out to `scripts/macos-input.py`, which drives
 * the screen through Quartz CGEvent (mouse/keyboard) and AppKit/`open -a`
 * (apps) — the macOS accessibility/input APIs.
 *
 * Runs ONLY on macOS (`process.platform === "darwin"`). On any other OS
 * every call fails fast with a clear error instead of pretending to work.
 * The helper needs the Accessibility permission (System Settings →
 * Privacy & Security → Accessibility → allow the terminal/app running
 * this code); without it macOS silently swallows the synthetic events.
 *
 * Command building is a pure function (`commandFor`) so tests can verify
 * the exact invocations without a Mac. Text is passed on stdin, never in
 * argv, so it cannot leak into process listings or break on quotes.
 */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { Modifier, MouseButton } from "@voice-access/executor-core";
import type { PlatformAdapter, ScreenSize } from "./adapter.js";
import { flagsFor, keyCodeFor } from "./keycodes.js";

export const MACOS_ONLY_ERROR =
  "QuartzAdapter runs only on macOS (darwin); this machine is not a Mac.";

export const HELPER_SCRIPT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "scripts",
  "macos-input.py",
);

export type QuartzOp =
  | { op: "move"; x: number; y: number }
  | { op: "click"; x: number; y: number; button: MouseButton; clicks: number }
  | { op: "typeText"; text: string }
  | { op: "keyPress"; key: string; modifiers: Modifier[] }
  | { op: "scroll"; x: number; y: number; deltaX: number; deltaY: number }
  | { op: "drag"; x: number; y: number; x2: number; y2: number }
  | { op: "openApp"; app: string }
  | { op: "screenSize" };

/**
 * Build the exact `python3 macos-input.py …` invocation for an operation.
 * Pure — no process spawned, safe to unit-test on Linux.
 * Returns `{ argv, stdin }`: `argv` is the full command line, `stdin` is
 * the text to feed the helper (only for `typeText`, else null).
 */
export function commandFor(
  operation: QuartzOp,
): { argv: string[]; stdin: string | null } {
  const py = HELPER_SCRIPT;
  switch (operation.op) {
    case "move":
      return {
        argv: ["python3", py, "move", String(operation.x), String(operation.y)],
        stdin: null,
      };
    case "click":
      return {
        argv: [
          "python3",
          py,
          "click",
          String(operation.x),
          String(operation.y),
          operation.button,
          String(operation.clicks),
        ],
        stdin: null,
      };
    case "typeText":
      return { argv: ["python3", py, "type"], stdin: operation.text };
    case "keyPress": {
      const code = keyCodeFor(operation.key);
      if (code === null) {
        throw new Error(`unknown key: ${operation.key}`);
      }
      return {
        argv: [
          "python3",
          py,
          "key",
          String(code),
          String(flagsFor(operation.modifiers)),
        ],
        stdin: null,
      };
    }
    case "scroll":
      return {
        argv: [
          "python3",
          py,
          "scroll",
          String(operation.x),
          String(operation.y),
          String(operation.deltaX),
          String(operation.deltaY),
        ],
        stdin: null,
      };
    case "drag":
      return {
        argv: [
          "python3",
          py,
          "drag",
          String(operation.x),
          String(operation.y),
          String(operation.x2),
          String(operation.y2),
        ],
        stdin: null,
      };
    case "openApp":
      return { argv: ["python3", py, "open", operation.app], stdin: null };
    case "screenSize":
      return { argv: ["python3", py, "screensize"], stdin: null };
  }
}

function run(argv: string[], stdin: string | null): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(argv[0], argv.slice(1), (error, stdout, stderr) => {
      if (error) {
        reject(
          new Error(
            `macos-input.py failed: ${stderr.trim() || error.message}`,
          ),
        );
        return;
      }
      resolve(stdout);
    });
    if (stdin !== null && child.stdin) {
      child.stdin.end(stdin);
    }
  });
}

export class QuartzAdapter implements PlatformAdapter {
  private assertMacOS(): void {
    if (process.platform !== "darwin") throw new Error(MACOS_ONLY_ERROR);
  }

  private async invoke(operation: QuartzOp): Promise<string> {
    this.assertMacOS();
    const { argv, stdin } = commandFor(operation);
    return run(argv, stdin);
  }

  async move(x: number, y: number): Promise<void> {
    await this.invoke({ op: "move", x, y });
  }

  async click(
    x: number,
    y: number,
    button: MouseButton = "left",
    clicks = 1,
  ): Promise<void> {
    await this.invoke({ op: "click", x, y, button, clicks });
  }

  async typeText(text: string): Promise<void> {
    await this.invoke({ op: "typeText", text });
  }

  async keyPress(key: string, modifiers: Modifier[] = []): Promise<void> {
    await this.invoke({ op: "keyPress", key, modifiers });
  }

  async scroll(
    x: number,
    y: number,
    deltaX = 0,
    deltaY = 0,
  ): Promise<void> {
    await this.invoke({ op: "scroll", x, y, deltaX, deltaY });
  }

  async drag(x: number, y: number, x2: number, y2: number): Promise<void> {
    await this.invoke({ op: "drag", x, y, x2, y2 });
  }

  async openApp(app: string): Promise<void> {
    await this.invoke({ op: "openApp", app });
  }

  async screenSize(): Promise<ScreenSize> {
    const out = await this.invoke({ op: "screenSize" });
    const parsed: unknown = JSON.parse(out);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      typeof (parsed as ScreenSize).width !== "number" ||
      typeof (parsed as ScreenSize).height !== "number"
    ) {
      throw new Error(`unexpected screensize output: ${out}`);
    }
    return parsed as ScreenSize;
  }
}
