/**
 * Platform adapter interface for the Windows executor.
 *
 * The executor (`executor.ts`) only talks to this interface, so unit tests
 * run against `MockPlatformAdapter` with no screen, and the real Windows
 * work lives in exactly one place: `PowerShellAdapter`, which shells out
 * to `powershell/input.ps1` (user32 SendInput), `powershell/uia.ps1`
 * (UI Automation) and `powershell/open-app.ps1`.
 *
 * The eight core methods mirror the macOS executor's adapter
 * (`executor-macos/src/adapter.ts`) method for method, including the
 * scroll sign convention (positive `deltaY` = up, negative = down).
 * The last three methods are Windows-only: UI Automation element lookup,
 * which is how named targets ("send button") become coordinates.
 * `MockPlatformAdapter` also implements them, so target resolution is
 * testable without Windows.
 */
import type { Modifier, MouseButton } from "@voice-access/executor-core";

export interface ScreenSize {
  width: number;
  height: number;
}

/** One visible UI element, from UI Automation. Text only, no screenshot. */
export interface ScreenElement {
  name: string;
  controlType: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ForegroundApp {
  app: string | null;
  windowTitle: string | null;
}

export interface PlatformAdapter {
  /** Move the pointer to absolute screen coordinates. */
  move(x: number, y: number): Promise<void>;
  /** Click at absolute screen coordinates. `clicks`: 1 = single, 2 = double. */
  click(
    x: number,
    y: number,
    button?: MouseButton,
    clicks?: number,
  ): Promise<void>;
  /** Type text as Unicode keystrokes (handles accents, emoji, etc.). */
  typeText(text: string): Promise<void>;
  /** Press one key by name, e.g. "enter", "escape", "arrowleft", "a". */
  keyPress(key: string, modifiers?: Modifier[]): Promise<void>;
  /**
   * Scroll at a point. Positive `deltaY` scrolls up, negative scrolls
   * down; same for `deltaX` (right/left). Units are executor units:
   * the PowerShell adapter converts them to wheel deltas
   * (1 unit = 12 wheel units; WHEEL_DELTA is 120 per notch).
   */
  scroll(x: number, y: number, deltaX?: number, deltaY?: number): Promise<void>;
  /** Press, drag to a second point, release (rectangle / text selection). */
  drag(x: number, y: number, x2: number, y2: number): Promise<void>;
  /** Open (or bring to front) an app by name, e.g. "WhatsApp", "Notepad". */
  openApp(app: string): Promise<void>;
  /** Virtual screen size, for on-screen coordinate checks. */
  screenSize(): Promise<ScreenSize>;
  /**
   * Find a visible element by name (UI Automation, exact match first,
   * then case-insensitive substring). Null when not visible — the caller
   * must then ask the user, never guess coordinates.
   */
  findElement(name: string): Promise<ScreenElement | null>;
  /** Visible named elements in the foreground window (at most `max`). */
  listElements(max?: number): Promise<ScreenElement[]>;
  /** Foreground application and window title (text only). */
  foregroundApp(): Promise<ForegroundApp>;
  /** Free adapter resources (no-op unless the adapter holds a process). */
  dispose?(): void | Promise<void>;
}

/** In-memory adapter for tests and dry runs. Records every call. */
export class MockPlatformAdapter implements PlatformAdapter {
  readonly name = "mock";
  readonly calls: Array<{ method: string; args: unknown[] }> = [];
  elements: ScreenElement[] = [];
  foreground: ForegroundApp = { app: null, windowTitle: null };
  size: ScreenSize = { width: 1920, height: 1080 };
  /** Set a method name to make it throw (tests the `failed` path). */
  failOn: string | null = null;

  private record(method: string, args: unknown[]): void {
    this.calls.push({ method, args });
    if (this.failOn === method) throw new Error(`mock failure: ${method}`);
  }

  callsOf(method: string): unknown[][] {
    return this.calls.filter((c) => c.method === method).map((c) => c.args);
  }

  async move(x: number, y: number): Promise<void> {
    this.record("move", [x, y]);
  }

  async click(
    x: number,
    y: number,
    button: MouseButton = "left",
    clicks = 1,
  ): Promise<void> {
    this.record("click", [x, y, button, clicks]);
  }

  async typeText(text: string): Promise<void> {
    this.record("typeText", [text]);
  }

  async keyPress(key: string, modifiers?: Modifier[]): Promise<void> {
    this.record("keyPress", [key, modifiers ?? []]);
  }

  async scroll(
    x: number,
    y: number,
    deltaX = 0,
    deltaY = 0,
  ): Promise<void> {
    this.record("scroll", [x, y, deltaX, deltaY]);
  }

  async drag(x: number, y: number, x2: number, y2: number): Promise<void> {
    this.record("drag", [x, y, x2, y2]);
  }

  async openApp(app: string): Promise<void> {
    this.record("openApp", [app]);
  }

  async screenSize(): Promise<ScreenSize> {
    this.record("screenSize", []);
    return this.size;
  }

  async findElement(name: string): Promise<ScreenElement | null> {
    this.record("findElement", [name]);
    const needle = name.toLowerCase();
    return (
      this.elements.find((e) => e.name.toLowerCase() === needle) ??
      this.elements.find((e) => e.name.toLowerCase().includes(needle)) ??
      null
    );
  }

  async listElements(max = 50): Promise<ScreenElement[]> {
    this.record("listElements", [max]);
    return this.elements.slice(0, max);
  }

  async foregroundApp(): Promise<ForegroundApp> {
    this.record("foregroundApp", []);
    return this.foreground;
  }
}
