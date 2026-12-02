/**
 * Resolving named targets ("search box", "send button") to coordinates.
 *
 * `executor-core`'s `TargetResolver.resolve` is synchronous, but a live
 * UI Automation lookup is async — so the Windows executor resolves
 * against a *snapshot*: the text-only screen context fetched just before
 * the decision (ARCHITECTURE.md §5: the same context Jev already saw).
 * The caller flow is:
 *
 *   const ctx = await executor.screenContext();
 *   const resolver = resolverFromContext(ctx);
 *   await executor.executeDecision(decision, resolver, { confirmed });
 *
 * A snapshot also means the coordinates never come from a stale guess:
 * if the element is not in the snapshot, `resolve` returns null and the
 * decision maps to nothing — the caller must ask the user, never click
 * at a guessed point.
 */
import type { TargetResolver } from "@voice-access/executor-core";
import type { ScreenContext } from "./executor.js";
import type { ScreenElement } from "./adapter.js";

/** Centre point of an element — where a click should land. */
export function centerOf(element: ScreenElement): { x: number; y: number } {
  return {
    x: Math.round(element.x + element.width / 2),
    y: Math.round(element.y + element.height / 2),
  };
}

/**
 * Build a resolver over a screen-context snapshot. Exact name match
 * first, then case-insensitive substring ("send" matches "send button").
 */
export function resolverFromContext(context: ScreenContext): TargetResolver {
  return {
    resolve(target: string): { x: number; y: number } | null {
      const needle = target.trim().toLowerCase();
      if (needle.length === 0) return null;
      const exact = context.elements.find(
        (e) => e.name.toLowerCase() === needle,
      );
      if (exact) return centerOf(exact);
      const partial = context.elements.find((e) =>
        e.name.toLowerCase().includes(needle),
      );
      return partial ? centerOf(partial) : null;
    },
  };
}
