/**
 * macOS executor: turns `ExecutorAction`s into real mouse + keyboard
 * input on the whole screen, through a `PlatformAdapter`.
 *
 * Safety (ARCHITECTURE.md §7), enforced here as a second line of defence
 * behind the router:
 * - `send` runs only with `confirmed: true` (see executor-core
 *   `refusalReason`); otherwise it is refused, never executed.
 * - High-risk intents (`call`, `pay`, `delete`, `share_location`,
 *   `change_settings`) have no action in the shared set, so they cannot
 *   reach this executor at all.
 * - Coordinates outside the known screen bounds are refused.
 * - The audit trail records action names only, never typed text.
 *
 * Navigation mappings (macOS conventions, documented because they are
 * conventions, not standards):
 * - `undo` → Cmd+Z, `back` → Escape, `home` → Fn+F11 (Show Desktop).
 */
import {
  isOnScreen,
  refusalReason,
  type ExecutionResult,
  type Executor,
  type ExecutorAction,
  type ScreenBounds,
} from "@voice-access/executor-core";
import type { PlatformAdapter } from "./adapter.js";
import { keyCodeFor } from "./keycodes.js";

export interface MacOSExecutorOptions {
  /**
   * Known screen bounds for the on-screen check. When omitted, the
   * executor asks the adapter once (lazy) and caches the result.
   */
  screenBounds?: ScreenBounds;
  /** Clock, injectable for tests. Defaults to `Date.now`. */
  now?: () => number;
}

interface LastAction {
  action: ExecutorAction;
  executedAt: number;
}

export class MacOSExecutor implements Executor {
  private readonly adapter: PlatformAdapter;
  private readonly now: () => number;
  private bounds: ScreenBounds | null;
  private last: LastAction | null = null;

  constructor(adapter: PlatformAdapter, options: MacOSExecutorOptions = {}) {
    this.adapter = adapter;
    this.now = options.now ?? Date.now;
    this.bounds = options.screenBounds ?? null;
  }

  async execute(action: ExecutorAction): Promise<ExecutionResult> {
    const finishedAt = this.now();

    // 1. Shared safety gate: unconfirmed send, empty text/app, bad coords.
    const refused = refusalReason(action);
    if (refused) {
      return { status: "refused", action: action.type, detail: refused, finishedAt };
    }

    // 2. Unknown key names are refused, never guessed.
    if (action.type === "key" && keyCodeFor(action.key) === null) {
      return {
        status: "refused",
        action: action.type,
        detail: `unknown key: ${action.key}`,
        finishedAt,
      };
    }

    // 3. On-screen check for every coordinate-bearing action.
    if (
      "x" in action &&
      "y" in action &&
      typeof action.x === "number" &&
      typeof action.y === "number"
    ) {
      const bounds = await this.getBounds();
      if (bounds && !isOnScreen(action.x, action.y, bounds)) {
        return {
          status: "refused",
          action: action.type,
          detail: `coordinates (${action.x}, ${action.y}) are outside the ${bounds.width}x${bounds.height} screen`,
          finishedAt,
        };
      }
    }
    if (action.type === "select") {
      const bounds = await this.getBounds();
      if (
        bounds &&
        !isOnScreen(action.x2, action.y2, bounds)
      ) {
        return {
          status: "refused",
          action: action.type,
          detail: `selection end (${action.x2}, ${action.y2}) is outside the ${bounds.width}x${bounds.height} screen`,
          finishedAt,
        };
      }
    }

    // 4. Dispatch to the platform adapter.
    try {
      switch (action.type) {
        case "open_app":
          await this.adapter.openApp(action.app);
          break;
        case "click":
          await this.adapter.click(
            action.x,
            action.y,
            action.button ?? "left",
            action.clicks ?? 1,
          );
          break;
        case "double_click":
          await this.adapter.click(action.x, action.y, "left", 2);
          break;
        case "move":
          await this.adapter.move(action.x, action.y);
          break;
        case "type":
          await this.adapter.typeText(action.text);
          break;
        case "key":
          await this.adapter.keyPress(action.key, action.modifiers ?? []);
          break;
        case "scroll":
          await this.adapter.scroll(
            action.x,
            action.y,
            action.deltaX ?? 0,
            action.deltaY ?? 0,
          );
          break;
        case "select":
          await this.adapter.drag(action.x, action.y, action.x2, action.y2);
          break;
        case "send":
          // Confirmed by the user (checked in step 1). Click the send
          // control when we know where it is, else press Enter.
          if (action.x !== undefined && action.y !== undefined) {
            await this.adapter.click(action.x, action.y, "left", 1);
          } else {
            await this.adapter.keyPress("enter", []);
          }
          break;
        case "undo":
          await this.adapter.keyPress("z", ["cmd"]);
          this.last = null;
          return { status: "ok", action: action.type, finishedAt };
        case "back":
          await this.adapter.keyPress("escape", []);
          break;
        case "home":
          // Fn+F11 = Show Desktop, the closest macOS "home" equivalent.
          await this.adapter.keyPress("f11", ["fn"]);
          break;
      }
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : String(error);
      return { status: "failed", action: action.type, detail, finishedAt };
    }

    this.last = { action, executedAt: finishedAt };
    return { status: "ok", action: action.type, finishedAt };
  }

  lastAction(): LastAction | null {
    return this.last;
  }

  private async getBounds(): Promise<ScreenBounds | null> {
    if (this.bounds) return this.bounds;
    try {
      this.bounds = await this.adapter.screenSize();
    } catch {
      // Screen size unknown (e.g. adapter cannot report it): skip the
      // on-screen check rather than blocking every action.
      this.bounds = null;
      return null;
    }
    return this.bounds;
  }
}
