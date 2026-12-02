/**
 * Shared executor contract for voice-access.
 *
 * This package is platform-free: it defines the action set every executor
 * (macOS, Windows, Android, web) must implement, the mapping from a
 * decision-core `Decision` to an executor action, and the safety rules the
 * executor itself enforces. It has no dependencies and no platform code.
 *
 * Source of truth for the intent names: `decision-core/src/types.ts`
 * (`INTENTS`). The executor action set is the *executable* subset plus two
 * navigation actions (`back`, `home`) that have no Jev intent of their own.
 */

/** Modifier keys, platform-neutral. macOS maps `cmd` to Command. */
export type Modifier = "cmd" | "ctrl" | "alt" | "shift" | "fn";

/** Mouse buttons. */
export type MouseButton = "left" | "right" | "middle";

/**
 * Every action an executor can perform. Anything outside this union is
 * refused — the executor never receives an open-ended command string.
 */
export type ExecutorAction =
  | { type: "open_app"; app: string }
  | { type: "click"; x: number; y: number; button?: MouseButton; clicks?: number }
  | { type: "double_click"; x: number; y: number }
  | { type: "move"; x: number; y: number }
  | { type: "type"; text: string }
  | { type: "key"; key: string; modifiers?: Modifier[] }
  | { type: "scroll"; x: number; y: number; deltaX?: number; deltaY?: number }
  /** Drag-select a rectangle, e.g. to highlight text. */
  | { type: "select"; x: number; y: number; x2: number; y2: number }
  /**
   * Press the "send" control. The executor only runs this when
   * `confirmed` is true — the router must have asked the user first
   * (ARCHITECTURE.md §2/§7: `send` is high-risk, never auto-executed).
   */
  | { type: "send"; x?: number; y?: number; confirmed: boolean }
  | { type: "undo" }
  | { type: "back" }
  | { type: "home" };

export type ExecutorActionType = ExecutorAction["type"];

/** Result of one executed (or refused) action. Never includes typed text. */
export interface ExecutionResult {
  status: "ok" | "refused" | "failed";
  action: ExecutorActionType;
  /** Short human-readable reason for refused/failed, or detail for ok. */
  detail?: string;
  /** Epoch ms when the action finished (or was refused). */
  finishedAt: number;
}

/**
 * The executor interface. Windows (`executor-windows`) and Android
 * (`executor-android`) must implement this exact interface; platform
 * differences live behind the `PlatformAdapter` each one injects.
 */
export interface Executor {
  /**
   * Run one action. Returns `refused` (never throws) for actions the
   * safety policy blocks — unconfirmed `send`, unknown/high-risk intents
   * mapped to nothing, out-of-range coordinates, empty text.
   * Platform errors are returned as `failed` with a `detail` string,
   * never thrown, so the caller can speak the failure to the user.
   */
  execute(action: ExecutorAction): Promise<ExecutionResult>;

  /** Last executed action still inside the undo window, if any. */
  lastAction(): { action: ExecutorAction; executedAt: number } | null;

  /** Free platform resources (no-op for most executors). */
  dispose?(): void | Promise<void>;
}

/**
 * Minimal shape of a decision-core `Decision` — structural, so this package
 * stays dependency-free. Must match `decision-core/src/types.ts`.
 */
export interface DecisionLike {
  intent: string;
  target: string | null;
  text: string | null;
  confidence: number;
  risk: "low" | "medium" | "high";
}

/** Where on screen an action should happen. Supplied by the caller. */
export interface TargetResolver {
  /**
   * Resolve a named target ("search box", "send button") to screen
   * coordinates using the accessibility tree. Returns null when the
   * target is not visible — the caller must then ask, never guess.
   */
  resolve(target: string): { x: number; y: number } | null;
}

/**
 * Map a typed decision to the executor action(s) that carry it out.
 *
 * - `write` / `dictate` → `type` (needs `text`; null text → null).
 * - `click` / `select` → coordinates from the resolver (unresolvable → null).
 * - `open_app` → `open_app` with the target as the app name.
 * - `scroll` → `scroll` at the target's coordinates, one page down by
 *   default; `text` may carry "up"/"down".
 * - `send` → `send` with `confirmed: false`. The caller sets it to true
 *   only after the user confirmed; the executor refuses it otherwise.
 * - `undo` → `undo`. `ask_clarification` → null (nothing to execute).
 * - High-risk intents (`call`, `pay`, `delete`, `share_location`,
 *   `change_settings`) → null. They have no executor action: they must
 *   never reach an executor, confirmed or not, through this mapping.
 *
 * Returns null when the decision cannot be turned into a safe action.
 */
export function actionFromDecision(
  decision: DecisionLike,
  resolver: TargetResolver,
): ExecutorAction | null {
  switch (decision.intent) {
    case "write":
    case "dictate": {
      if (!decision.text) return null;
      return { type: "type", text: decision.text };
    }
    case "click": {
      if (!decision.target) return null;
      const at = resolver.resolve(decision.target);
      if (!at) return null;
      return { type: "click", x: at.x, y: at.y };
    }
    case "select": {
      // A bare "select X" resolves X and double-clicks it (select a word /
      // a chat row). Rectangle selection uses the `select` action directly.
      if (!decision.target) return null;
      const at = resolver.resolve(decision.target);
      if (!at) return null;
      return { type: "double_click", x: at.x, y: at.y };
    }
    case "open_app": {
      if (!decision.target) return null;
      return { type: "open_app", app: decision.target };
    }
    case "scroll": {
      const at = decision.target ? resolver.resolve(decision.target) : null;
      const down = decision.text !== "up";
      return {
        type: "scroll",
        x: at?.x ?? 0,
        y: at?.y ?? 0,
        deltaY: down ? -10 : 10,
      };
    }
    case "send": {
      const at = decision.target ? resolver.resolve(decision.target) : null;
      return {
        type: "send",
        x: at?.x,
        y: at?.y,
        confirmed: false,
      };
    }
    case "undo":
      return { type: "undo" };
    case "ask_clarification":
    case "call":
    case "pay":
    case "delete":
    case "share_location":
    case "change_settings":
      return null;
    default:
      // Unknown intent — Jev cannot invent actions, and neither can we.
      return null;
  }
}

/**
 * Executor-side safety gate. A platform executor calls this before touching
 * the screen; it returns a refusal reason, or null when the action may run.
 * This is a second line of defence behind the router — even a buggy or
 * malicious caller cannot get an unconfirmed `send` through the executor.
 */
export function refusalReason(action: ExecutorAction): string | null {
  switch (action.type) {
    case "send":
      return action.confirmed
        ? null
        : "send requires user confirmation first";
    case "type":
      return action.text.length === 0 ? "cannot type empty text" : null;
    case "open_app":
      return action.app.trim().length === 0
        ? "cannot open an app with an empty name"
        : null;
    case "click":
    case "double_click":
    case "move":
    case "scroll":
      return Number.isFinite(action.x) && Number.isFinite(action.y)
        ? null
        : "coordinates must be finite numbers";
    case "select":
      return [action.x, action.y, action.x2, action.y2].every(Number.isFinite)
        ? null
        : "selection coordinates must be finite numbers";
    default:
      return null;
  }
}

/** Screen bounds used to reject clicks outside the visible display. */
export interface ScreenBounds {
  width: number;
  height: number;
}

/** True when the point is on screen (0 ≤ x < width, 0 ≤ y < height). */
export function isOnScreen(
  x: number,
  y: number,
  bounds: ScreenBounds,
): boolean {
  return x >= 0 && y >= 0 && x < bounds.width && y < bounds.height;
}
