/**
 * OpenJev provider tests (Codiv hosted + local self-host).
 * Injected mock fetches only — NEVER a live call, no key exists.
 * Run: npm test
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  JevClient,
  OPENJEV_DEFAULT_BASE_URL,
  OPENJEV_DEFAULT_MODEL,
  createDecisionProvider,
  buildState,
  type Decision,
  type JevState,
} from "../src/index.js";

const FALLBACK: Decision = {
  intent: "ask_clarification",
  target: null,
  text: null,
  confidence: 0,
  risk: "low",
};

const STATE: JevState = buildState({ transcript: "apri WhatsApp" });

interface CapturedCall {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  signal: AbortSignal | undefined;
}

/** A fetch stub that records the request and answers with `response`. */
function captureFetch(response: unknown, ok = true) {
  const calls: CapturedCall[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({
      url,
      method: init?.method,
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      signal: init?.signal as AbortSignal | undefined,
    });
    return { ok, json: async () => response };
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const VALID_RESPONSE = {
  intent: "open_app",
  target: "WhatsApp",
  text: null,
  confidence: 0.97,
  risk: "low",
};

/** Run `fn` with the given env vars set, restoring the previous env after. */
async function withEnv<T>(vars: Record<string, string>, fn: () => T | Promise<T>): Promise<T> {
  const saved: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) {
    saved[key] = process.env[key];
    process.env[key] = vars[key];
  }
  try {
    return await fn();
  } finally {
    for (const key of Object.keys(vars)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

describe("openjev endpoint (Codiv hosted, default)", () => {
  test("default base URL is https://api.codiv.ai/v1/systemone", async () => {
    const { calls, fetchImpl } = captureFetch(VALID_RESPONSE);
    const client = new JevClient({ apiKey: "test-key", fetchImpl });
    assert.equal(client.url, "https://api.codiv.ai/v1/systemone");
    await client.decide(STATE);
    assert.equal(calls[0].url, "https://api.codiv.ai/v1/systemone");
  });

  test("TYPESAFE_BASE_URL overrides the base URL", async () => {
    await withEnv({ TYPESAFE_BASE_URL: "https://example.invalid" }, async () => {
      const { calls, fetchImpl } = captureFetch(VALID_RESPONSE);
      const client = new JevClient({ apiKey: "test-key", fetchImpl });
      await client.decide(STATE);
      assert.equal(calls[0].url, "https://example.invalid/v1/systemone");
    });
  });

  test("local server: http://127.0.0.1:8080 -> /v1/systemone, trailing slash tolerated", async () => {
    const { calls, fetchImpl } = captureFetch(VALID_RESPONSE);
    const client = new JevClient({
      apiKey: "local",
      baseUrl: "http://127.0.0.1:8080/",
      fetchImpl,
    });
    await client.decide(STATE);
    assert.equal(calls[0].url, "http://127.0.0.1:8080/v1/systemone");
  });

  test("JEV_API_URL still overrides the full endpoint (legacy TypeSafe)", async () => {
    await withEnv({ JEV_API_URL: "https://api.typesafe.ai/v1/jev/decide" }, async () => {
      const { calls, fetchImpl } = captureFetch(VALID_RESPONSE);
      const client = new JevClient({ apiKey: "test-key", fetchImpl });
      await client.decide(STATE);
      assert.equal(calls[0].url, "https://api.typesafe.ai/v1/jev/decide");
    });
  });
});

describe("openjev request (headers, body, model)", () => {
  test("sends Bearer key, JSON content type, POST with state + default model openjev-latest", async () => {
    const { calls, fetchImpl } = captureFetch(VALID_RESPONSE);
    const client = new JevClient({ apiKey: "codiv-key-123", fetchImpl });
    const d = await client.decide(STATE);
    assert.deepEqual(d, VALID_RESPONSE);
    const call = calls[0];
    assert.equal(call.method, "POST");
    assert.equal(call.headers.Authorization, "Bearer codiv-key-123");
    assert.equal(call.headers["Content-Type"], "application/json");
    assert.equal(call.body.model, OPENJEV_DEFAULT_MODEL);
    assert.equal(call.body.model, "openjev-latest");
    assert.deepEqual(call.body.state, JSON.parse(JSON.stringify(STATE)));
  });

  test("model is configurable: laya-1.0 via option, verdict-1.4 via OPENJEV_MODEL env", async () => {
    const { calls, fetchImpl } = captureFetch(VALID_RESPONSE);
    const client = new JevClient({ apiKey: "k", model: "laya-1.0", fetchImpl });
    assert.equal(client.modelId, "laya-1.0");
    await client.decide(STATE);
    assert.equal(calls[0].body.model, "laya-1.0");

    await withEnv({ OPENJEV_MODEL: "verdict-1.4" }, async () => {
      const { calls: calls2, fetchImpl: fetch2 } = captureFetch(VALID_RESPONSE);
      const client2 = new JevClient({ apiKey: "k", fetchImpl: fetch2 });
      assert.equal(client2.modelId, "verdict-1.4");
      await client2.decide(STATE);
      assert.equal(calls2[0].body.model, "verdict-1.4");
    });
  });

  test("OPENJEV_DEFAULT_BASE_URL is https://api.codiv.ai", () => {
    assert.equal(OPENJEV_DEFAULT_BASE_URL, "https://api.codiv.ai");
  });
});

describe("openjev API key env resolution", () => {
  test("TYPESAFE_API_KEY wins over OPENJEV_API_KEY and JEV_API_KEY", async () => {
    await withEnv(
      { TYPESAFE_API_KEY: "typesafe", OPENJEV_API_KEY: "openjev", JEV_API_KEY: "legacy" },
      async () => {
        const { calls, fetchImpl } = captureFetch(VALID_RESPONSE);
        const client = new JevClient({ fetchImpl });
        await client.decide(STATE);
        assert.equal(calls[0].headers.Authorization, "Bearer typesafe");
      },
    );
  });

  test("OPENJEV_API_KEY works when TYPESAFE_API_KEY is absent", async () => {
    await withEnv({ OPENJEV_API_KEY: "openjev-key" }, async () => {
      const { calls, fetchImpl } = captureFetch(VALID_RESPONSE);
      const client = new JevClient({ fetchImpl });
      await client.decide(STATE);
      assert.equal(calls[0].headers.Authorization, "Bearer openjev-key");
    });
  });

  test("throws without any key (mock provider is the fallback, not this client)", () => {
    assert.throws(
      () => new JevClient({}),
      /API key/,
    );
  });
});

describe("openjev timeout and errors fall back to ask_clarification", () => {
  test("slow server past timeoutMs -> aborted -> ask_clarification, confidence 0", async () => {
    const fetchImpl = ((_: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      })) as unknown as typeof fetch;
    const client = new JevClient({ apiKey: "k", timeoutMs: 20, fetchImpl });
    const d = await client.decide(STATE);
    assert.deepEqual(d, FALLBACK);
  });

  test("non-2xx status -> ask_clarification", async () => {
    const { fetchImpl } = captureFetch({ error: "unauthorized" }, false);
    const client = new JevClient({ apiKey: "bad-key", fetchImpl });
    assert.deepEqual(await client.decide(STATE), FALLBACK);
  });

  test("network error -> ask_clarification", async () => {
    const client = new JevClient({
      apiKey: "k",
      fetchImpl: (async () => {
        throw new Error("offline");
      }) as typeof fetch,
    });
    assert.deepEqual(await client.decide(STATE), FALLBACK);
  });
});

describe("createDecisionProvider (mock fallback)", () => {
  test("no key anywhere -> mock provider", async () => {
    const saved = {
      TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
      OPENJEV_API_KEY: process.env.OPENJEV_API_KEY,
      JEV_API_KEY: process.env.JEV_API_KEY,
    };
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.OPENJEV_API_KEY;
    delete process.env.JEV_API_KEY;
    try {
      const provider = createDecisionProvider();
      assert.equal(provider.name, "mock");
      const d = await provider.decide(STATE);
      assert.equal(d.intent, "open_app");
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  test("key set -> JevClient (openjev)", () => {
    const provider = createDecisionProvider({ apiKey: "k" });
    assert.equal(provider.name, "openjev");
    assert.ok(provider instanceof JevClient);
  });
});
