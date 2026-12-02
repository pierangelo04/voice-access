import type { DecisionProvider } from "./decision-provider.js";
import { JevClient, type JevClientOptions } from "./jev-client.js";
import { MockDecisionProvider } from "./mock-provider.js";

/**
 * Pick the System One provider from the environment.
 *
 * - API key set (TYPESAFE_API_KEY, OPENJEV_API_KEY, or legacy JEV_API_KEY)
 *   → JevClient against OpenJev (Codiv hosted by default, or a local
 *   server via TYPESAFE_BASE_URL).
 * - No key → MockDecisionProvider. Deterministic, no network, no cost.
 *   The mock is the fallback, not a failure: the playground, the tests,
 *   and any demo run on it.
 */
export function createDecisionProvider(
  options: JevClientOptions = {},
): DecisionProvider {
  const hasKey =
    options.apiKey ??
    process.env.TYPESAFE_API_KEY ??
    process.env.OPENJEV_API_KEY ??
    process.env.JEV_API_KEY;
  if (!hasKey) return new MockDecisionProvider();
  return new JevClient({ ...options, apiKey: hasKey });
}
