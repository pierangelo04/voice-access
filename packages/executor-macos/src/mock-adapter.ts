/**
 * In-memory adapter for tests (and dry runs): records every call instead
 * of touching a screen. No platform code, runs on any OS.
 */
import type { Modifier, MouseButton } from "@voice-access/executor-core";
import type { PlatformAdapter, ScreenSize } from "./adapter.js";

export type AdapterCall =
  | { op: "move"; x: number; y: number }
  | { op: "click"; x: number; y: number; button: MouseButton; clicks: number }
  | { op: "typeText"; text: string }
  | { op: "keyPress"; key: string; modifiers: Modifier[] }
  | { op: "scroll"; x: number; y: number; deltaX: number; deltaY: number }
  | { op: "drag"; x: number; y: number; x2: number; y2: number }
  | { op: "openApp"; app: string }
  | { op: "screenSize" };

export class MockAdapter implements PlatformAdapter {
  readonly calls: AdapterCall[] = [];
  /** Screen size `screenSize()` reports. Defaults to 1920×1080. */
  size: ScreenSize = { width: 1920, height: 1080 };
  /** When set, every call throws this error (failure-path tests). */
  failWith: Error | null = null;

  private guard(): void {
    if (this.failWith) throw this.failWith;
  }

  async move(x: number, y: number): Promise<void> {
    this.guard();
    this.calls.push({ op: "move", x, y });
  }

  async click(
    x: number,
    y: number,
    button: MouseButton = "left",
    clicks = 1,
  ): Promise<void> {
    this.guard();
    this.calls.push({ op: "click", x, y, button, clicks });
  }

  async typeText(text: string): Promise<void> {
    this.guard();
    this.calls.push({ op: "typeText", text });
  }

  async keyPress(key: string, modifiers: Modifier[] = []): Promise<void> {
    this.guard();
    this.calls.push({ op: "keyPress", key, modifiers });
  }

  async scroll(
    x: number,
    y: number,
    deltaX = 0,
    deltaY = 0,
  ): Promise<void> {
    this.guard();
    this.calls.push({ op: "scroll", x, y, deltaX, deltaY });
  }

  async drag(x: number, y: number, x2: number, y2: number): Promise<void> {
    this.guard();
    this.calls.push({ op: "drag", x, y, x2, y2 });
  }

  async openApp(app: string): Promise<void> {
    this.guard();
    this.calls.push({ op: "openApp", app });
  }

  async screenSize(): Promise<ScreenSize> {
    this.guard();
    this.calls.push({ op: "screenSize" });
    return this.size;
  }

  /** Calls of one operation, in order. */
  ofType<T extends AdapterCall["op"]>(
    op: T,
  ): Extract<AdapterCall, { op: T }>[] {
    return this.calls.filter((c) => c.op === op) as Extract<
      AdapterCall,
      { op: T }
    >[];
  }

  clear(): void {
    this.calls.length = 0;
  }
}
