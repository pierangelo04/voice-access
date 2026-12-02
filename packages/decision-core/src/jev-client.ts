import type { DecisionProvider } from "./decision-provider.js";
import type { Decision, JevState } from "./types.js";
import { validateDecision } from "./types.js";

/**
 * Jev client (System One, preferred provider).
 *
 * POSTs the text-only state to a Jev-compatible System One API and returns
 * the typed decision.
 * - 600 ms timeout (AbortController): a slow decision is worse than no
 *   decision — on timeout it falls back to asking for clarification.
 * - Any network error, non-2xx status, or response outside the fixed schema
 *   falls back the same way. It never invents an action.
 *
 * The client talks the TypeSafe Jev wire format, so it works unchanged
 * against two backends:
 *
 * - **OpenJev on Codiv (default, hosted, free):** sign up at
 *   https://api.codiv.ai — 100M input tokens, no card required. The same
 *   wire API as TypeSafe Jev, so the TypeSafe SDK and this client work
 *   unchanged. Default base URL https://api.codiv.ai, endpoint
 *   https://api.codiv.ai/v1/systemone, default model `openjev-latest`.
 * - **Local OpenJev:** run the open-source server yourself (vLLM on an
 *   NVIDIA GPU, or MLX on Apple silicon) and point TYPESAFE_BASE_URL at it,
 *   e.g. http://127.0.0.1:8080. Light models for local use: `laya-1.0`
 *   (421M, text, CPU/GPU) and `verdict-1.4` (151M, text, CPU).
 *
 * Configuration (env, in order of precedence):
 * - API key: TYPESAFE_API_KEY, OPENJEV_API_KEY, or legacy JEV_API_KEY.
 *   No key is bundled here, and no key means: use the mock provider
 *   (see create-provider.ts) — this client throws without one.
 * - Base URL: TYPESAFE_BASE_URL, OPENJEV_BASE_URL (default
 *   https://api.codiv.ai). The endpoint is `${baseUrl}/v1/systemone`.
 * - Full endpoint override (legacy, TypeSafe early access):
 *   JEV_API_URL.
 * - Model: OPENJEV_MODEL, TYPESAFE_MODEL (default `openjev-latest`).
 *
 * Tests never call this client against a live endpoint — they use injected
 * mock fetches.
 */
export interface JevClientOptions {
  /** Falls back to TYPESAFE_API_KEY / OPENJEV_API_KEY / JEV_API_KEY. */
  apiKey?: string;
  /** Full endpoint override. Falls back to JEV_API_URL, else ${baseUrl}/v1/systemone. */
  endpoint?: string;
  /** Base URL. Falls back to TYPESAFE_BASE_URL / OPENJEV_BASE_URL. Default https://api.codiv.ai. */
  baseUrl?: string;
  /** Model id sent in the request body. Falls back to OPENJEV_MODEL / TYPESAFE_MODEL. Default openjev-latest. */
  model?: string;
  /** Default 600 ms, per ARCHITECTURE.md. */
  timeoutMs?: number;
  /** Injectable fetch, for tests. Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

export const OPENJEV_DEFAULT_BASE_URL = "https://api.codiv.ai";
export const OPENJEV_DEFAULT_MODEL = "openjev-latest";
/** Light local models: laya-1.0 (421M, text, CPU/GPU), verdict-1.4 (151M, text, CPU). */
export const OPENJEV_LOCAL_MODELS = ["laya-1.0", "verdict-1.4"] as const;

export const FALLBACK_DECISION: Decision = {
  intent: "ask_clarification",
  target: null,
  text: null,
  confidence: 0,
  risk: "low",
};

export class JevClient implements DecisionProvider {
  readonly name = "openjev";
  private readonly apiKey: string;
  private readonly endpoint: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: JevClientOptions = {}) {
    const apiKey =
      options.apiKey ??
      process.env.TYPESAFE_API_KEY ??
      process.env.OPENJEV_API_KEY ??
      process.env.JEV_API_KEY;
    if (!apiKey) {
      throw new Error(
        "JevClient needs an API key (TYPESAFE_API_KEY, OPENJEV_API_KEY, or JEV_API_KEY). " +
          "Without one, use the mock provider (createDecisionProvider).",
      );
    }
    this.apiKey = apiKey;
    const baseUrl =
      options.baseUrl ??
      process.env.TYPESAFE_BASE_URL ??
      process.env.OPENJEV_BASE_URL ??
      OPENJEV_DEFAULT_BASE_URL;
    this.endpoint =
      options.endpoint ??
      process.env.JEV_API_URL ??
      `${baseUrl.replace(/\/$/, "")}/v1/systemone`;
    this.model =
      options.model ??
      process.env.OPENJEV_MODEL ??
      process.env.TYPESAFE_MODEL ??
      OPENJEV_DEFAULT_MODEL;
    this.timeoutMs = options.timeoutMs ?? 600;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** The endpoint this client posts to (base URL + /v1/systemone, or the JEV_API_URL override). */
  get url(): string {
    return this.endpoint;
  }

  /** The model id sent in the request body. */
  get modelId(): string {
    return this.model;
  }

  async decide(state: JevState): Promise<Decision> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({ state, model: this.model }),
        signal: controller.signal,
      });
      if (!response.ok) return { ...FALLBACK_DECISION };
      const raw: unknown = await response.json();
      return validateDecision(raw) ?? { ...FALLBACK_DECISION };
    } catch {
      // Timeout, network error, bad JSON: ask again, never guess.
      return { ...FALLBACK_DECISION };
    } finally {
      clearTimeout(timer);
    }
  }
}
