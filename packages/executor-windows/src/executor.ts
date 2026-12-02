/**
 * Windows executor: implements the shared `Executor` interface from
 * `@voice-access/executor-core` on top of a `PlatformAdapter`.
 *
 * Safety is enforced here, not only in the router — this is the second
 * line of defence (executor-core `refusalReason`):
 * - `send` runs only with `confirmed: true` (set by `executeDecision`
 *   after the user confirmed; an unconfirmed `send` is refused).
 * - High-risk intents (`call`, `pay`, `delete`, `share_location`,
 *   `change_settings`) have no executor action at all: `actionFromDecision`
 *   maps them to null, so they can never reach the screen.
 * - Clicks outside the screen are refused, never clamped silently.
 * - `execute` never throws: platform errors come back as `failed`.
 *
 * Windows notes:
 * - `back` is Alt+Left (browser / Explorer back); `home` opens the Start
 *   menu — Windows has no home screen, Start is the equivalent.
 * - `undo` is Ctrl+Z and only works within 30 s of the last action
 *   (same window as decision-core `UNDO_WINDOW_MS`).
 * - A `scroll` at (0, 0) — what `actionFromDecision` produces when the
 *   target is unknown — scrolls at the centre of the screen instead of
 *   in the top-left corner.
 */
import {
  actionFromDecision,
  isOnScreen,
  refusalReason,
  type DecisionLike,
  type ExecutionResult,
  type Executor,
  type ExecutorAction,
  type ExecutorActionType,
  type TargetResolver,
} from "@voice-access/executor-core";
import type {
  ForegroundApp,
  PlatformAdapter,
  ScreenElement,
  ScreenSize,
} from "./adapter.js";
import { keyCodeFor, modifierVkFor } from "./keymap.js";

/** Every action is reversible by voice for 30 seconds (safety.ts). */
export const UNDO_WINDOW_MS = 30_000;

/** Text-only screen context. No screenshots, no message contents. */
export interface ScreenContext extends ForegroundApp {
  elements: ScreenElement[];
}

export interface WindowsExecutorOptions {
  /** Clock, injectable for tests. Defaults to `Date.now`. */
  now?: () => number;
  /** Validate and report, but never touch the screen. */
  dryRun?: boolean;
  /** Screen bounds, when known without asking the adapter. */
  screenBounds?: ScreenSize;
}

export class WindowsExecutor implements Executor {
  private last: { action: ExecutorAction; executedAt: number } | null = null;
  private bounds: ScreenSize | null;
  private readonly now: () => number;

  constructor(
    private readonly adapter: PlatformAdapter,
    private readonly options: WindowsExecutorOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.bounds = options.screenBounds ?? null;
  }

  /**
   * Run one action. Returns `refused` (never throws) for actions the
   * safety policy blocks, `failed` for platform errors.
   */
  async execute(action: ExecutorAction): Promise<ExecutionResult> {
    const finishedAt = this.now();

    // 1. Shared safety gate: unconfirmed send, empty text/app, NaN coords.
    const gate = refusalReason(action);
    if (gate) {
      return { status: "refused", action: action.type, detail: gate, finishedAt };
    }

    // 2. Key names must exist on Windows; `fn` has no Windows equivalent.
    if (action.type === "key") {
      const bad = this.keyProblem(action.key, action.modifiers ?? []);
      if (bad) {
        return { status: "refused", action: "key", detail: bad, finishedAt };
      }
    }

    // 3. Undo needs a recent action to reverse.
    if (action.type === "undo") {
      if (!this.last || finishedAt - this.last.executedAt > UNDO_WINDOW_MS) {
        return {
          status: "refused",
          action: "undo",
          detail: "nothing to undo (no action in the last 30 seconds)",
          finishedAt,
        };
      }
    }

    // 4. Points must be on screen. Scroll at (0,0) means "screen centre"
    // (bounds are fetched first: pointsOf needs them for that rule).
    const bounds = await this.screenBounds();
    const points = this.pointsOf(action);
    if (points.length > 0) {
      for (const [x, y] of points) {
        if (bounds && !isOnScreen(x, y, bounds)) {
          return {
            status: "refused",
            action: action.type,
            detail: `coordinates (${x}, ${y}) are outside the screen (${bounds.width}x${bounds.height})`,
            finishedAt,
          };
        }
      }
    }

    if (this.options.dryRun) {
      return {
        status: "ok",
        action: action.type,
        detail: "dry-run: action validated, not sent to the screen",
        finishedAt,
      };
    }

    try {
      await this.dispatch(action);
    } catch (error) {
      return {
        status: "failed",
        action: action.type,
        detail: `Windows action failed: ${errorMessage(error)}`,
        finishedAt: this.now(),
      };
    }

    // 5. Record for undo. Undo consumes the last action instead.
    if (action.type === "undo") {
      this.last = null;
    } else {
      this.last = { action, executedAt: this.now() };
    }
    return { status: "ok", action: action.type, finishedAt: this.now() };
  }

  /**
   * Run a decision-core decision. The decision is mapped with the shared
   * `actionFromDecision` (same mapping as macOS/Android); `send` only
   * executes when `confirmed` is true. Returns `refused` when the
   * decision cannot be turned into a safe action — including every
   * high-risk intent, confirmed or not.
   */
  async executeDecision(
    decision: DecisionLike,
    resolver: TargetResolver,
    opts?: { confirmed?: boolean },
  ): Promise<ExecutionResult> {
    const finishedAt = this.now();
    if (decision.intent === "send" && !opts?.confirmed) {
      return {
        status: "refused",
        action: "send",
        detail: "send requires user confirmation first",
        finishedAt,
      };
    }
    const action = actionFromDecision(decision, resolver);
    if (!action) {
      return {
        status: "refused",
        // No executor action exists for this intent (high-risk,
        // ask_clarification, unknown): report the intent itself so the
        // caller can speak it, even though it is outside the action union.
        action: decision.intent as ExecutorActionType,
        detail: `no safe executor action for intent "${decision.intent}"`,
        finishedAt,
      };
    }
    if (action.type === "send" && opts?.confirmed) {
      action.confirmed = true;
    }
    return this.execute(action);
  }

  /** Last executed action still inside the undo window, if any. */
  lastAction(): { action: ExecutorAction; executedAt: number } | null {
    if (!this.last) return null;
    if (this.now() - this.last.executedAt > UNDO_WINDOW_MS) return null;
    return this.last;
  }

  /**
   * Text-only screen context for the state builder and for target
   * resolution (see `resolverFromContext`): foreground app + visible
   * element names. No screenshots, no message contents.
   */
  async screenContext(): Promise<ScreenContext> {
    const [foreground, elements] = await Promise.all([
      this.adapter.foregroundApp(),
      this.adapter.listElements(50),
    ]);
    return { ...foreground, elements };
  }

  async dispose(): Promise<void> {
    await this.adapter.dispose?.();
  }

  // -- internals ---------------------------------------------------------

  private async screenBounds(): Promise<ScreenSize | null> {
    if (this.bounds) return this.bounds;
    try {
      this.bounds = await this.adapter.screenSize();
    } catch {
      // No bounds available (e.g. dry run on Linux): skip the check
      // rather than refusing every coordinate action.
      this.bounds = null;
    }
    return this.bounds;
  }

  /** Points an action touches, with the (0,0) scroll → centre rule applied. */
  private pointsOf(action: ExecutorAction): Array<[number, number]> {
    switch (action.type) {
      case "click":
      case "double_click":
      case "move":
        return [[action.x, action.y]];
      case "scroll": {
        if (action.x === 0 && action.y === 0) {
          const b = this.bounds;
          return b ? [[Math.floor(b.width / 2), Math.floor(b.height / 2)]] : [];
        }
        return [[action.x, action.y]];
      }
      case "select":
        return [
          [action.x, action.y],
          [action.x2, action.y2],
        ];
      default:
        return [];
    }
  }

  private keyProblem(key: string, modifiers: string[]): string | null {
    if (keyCodeFor(key) === null) return `unknown key: "${key}"`;
    for (const m of modifiers) {
      if (m === "fn") return `"fn" has no Windows equivalent`;
      if (modifierVkFor(m) === null) return `unknown modifier: "${m}"`;
    }
    return null;
  }

  private async dispatch(action: ExecutorAction): Promise<void> {
    const a = this.adapter;
    switch (action.type) {
      case "open_app":
        await a.openApp(action.app);
        break;
      case "click":
        await a.click(action.x, action.y, action.button ?? "left", action.clicks ?? 1);
        break;
      case "double_click":
        await a.click(action.x, action.y, "left", 2);
        break;
      case "move":
        await a.move(action.x, action.y);
        break;
      case "type":
        await a.typeText(action.text);
        break;
      case "key":
        await a.keyPress(action.key, action.modifiers ?? []);
        break;
      case "scroll": {
        const [x, y] = this.scrollPoint(action);
        await a.scroll(x, y, action.deltaX ?? 0, action.deltaY ?? 0);
        break;
      }
      case "select":
        await a.drag(action.x, action.y, action.x2, action.y2);
        break;
      case "send":
        if (action.x !== undefined && action.y !== undefined) {
          await a.click(action.x, action.y, "left", 1);
        } else {
          await a.keyPress("enter");
        }
        break;
      case "undo":
        await a.keyPress("z", ["ctrl"]);
        break;
      case "back":
        await a.keyPress("left", ["alt"]);
        break;
      case "home":
        await a.keyPress("win");
        break;
    }
  }

  private scrollPoint(action: { x: number; y: number }): [number, number] {
    if (action.x === 0 && action.y === 0 && this.bounds) {
      return [Math.floor(this.bounds.width / 2), Math.floor(this.bounds.height / 2)];
    }
    return [action.x, action.y];
  }
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 300 ? `${message.slice(0, 300)}…` : message;
}
