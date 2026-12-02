import type { Decision, JevState } from "./types.js";

/**
 * DecisionProvider: the System One interface.
 *
 * Jev is the preferred implementation (see jev-client.ts), but any provider
 * that returns a typed Decision fits here — a local classifier, an
 * open-weights System One clone, or an LLM constrained to the same JSON
 * schema. Swapping providers is one file, not a rewrite.
 */
export interface DecisionProvider {
  readonly name: string;
  decide(state: JevState): Promise<Decision>;
}
