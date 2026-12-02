/**
 * Platform adapter interface for the macOS executor.
 *
 * The executor (`executor.ts`) only talks to this interface, so unit tests
 * run against `MockAdapter` with no screen, and the real macOS work lives
 * in exactly one place: `QuartzAdapter`, which shells out to
 * `scripts/macos-input.py` (Quartz CGEvent / AppKit — the macOS
 * accessibility and input APIs). A future Swift/CGEvent native adapter
 * would implement this same interface.
 */
import type { Modifier, MouseButton } from "@voice-access/executor-core";

export interface ScreenSize {
  width: number;
  height: number;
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
   * down (Quartz wheel convention); same for `deltaX` (right/left).
   */
  scroll(x: number, y: number, deltaX?: number, deltaY?: number): Promise<void>;
  /** Press, drag to a second point, release (rectangle / text selection). */
  drag(x: number, y: number, x2: number, y2: number): Promise<void>;
  /** Open (or bring to front) an app by name, e.g. "WhatsApp", "Safari". */
  openApp(app: string): Promise<void>;
  /** Main display size, for on-screen coordinate checks. */
  screenSize(): Promise<ScreenSize>;
}
