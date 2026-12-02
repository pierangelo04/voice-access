# decision-core

Fast System One decisions for voice-access: Jev-compatible client, confidence × risk router, safety policy. No phone needed.

```bash
npm install
npm test          # 66 tests, no network, no key needed
npm run playground
npm run typecheck
npm run build
```

## System One provider: OpenJev

`decision-core` talks to a Jev-compatible System One API through the
`DecisionProvider` interface (`src/decision-provider.ts`). The live
implementation is `JevClient` (`src/jev-client.ts`); it POSTs the text-only
state and gets back a typed `Decision`. It never invents an action: timeout
(600 ms), network error, non-2xx status, or a response outside the fixed
schema all fall back to `ask_clarification`.

OpenJev is the open-source System One decision server with the **same wire
API as TypeSafe Jev**, so the TypeSafe SDKs — and this client — work
unchanged against it. It also answers the OpenAI Decisions API.

### Option A — hosted on Codiv (free, no card)

1. Sign up at https://api.codiv.ai — free tier, **100M input tokens, no
   card required**.
2. Copy your API key into `.env` (see `.env.example`):
   ```bash
   cp .env.example .env
   # TYPESAFE_API_KEY=<redacted>
   ```
3. That's it. The default base URL is `https://api.codiv.ai` and the
   endpoint is `https://api.codiv.ai/v1/systemone`, default model
   `openjev-latest` (DiffusionGemma 26B-A4B, text + images).

### Option B — self-hosted OpenJev (local, private)

Run the open-source server yourself, then point the client at it:

```bash
TYPESAFE_BASE_URL=http://127.0.0.1:8080
TYPESAFE_API_KEY=local   # local servers usually need no key; any non-empty value works
```

- **vLLM on an NVIDIA GPU** — for the full `openjev-latest` model.
- **MLX on Apple silicon** — for the light models.

Light models for local use (set with `OPENJEV_MODEL=`):

| Model | Size | Input | Runs on |
| --- | --- | --- | --- |
| `openjev-latest` (default) | 26B-A4B | text + images | GPU (vLLM) |
| `laya-1.0` | 421M | text | CPU / GPU |
| `verdict-1.4` | 151M | text | CPU |

### No key? The mock provider

With no API key set, `createDecisionProvider()` (`src/provider-factory.ts`)
returns the deterministic `MockDecisionProvider` — no network, no cost.
The playground uses it by default; set a key and it switches to the live
OpenJev client automatically.

## Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `TYPESAFE_API_KEY` (or `OPENJEV_API_KEY`, legacy `JEV_API_KEY`) | API key | — (mock fallback) |
| `TYPESAFE_BASE_URL` (or `OPENJEV_BASE_URL`) | Server base URL | `https://api.codiv.ai` |
| `OPENJEV_MODEL` (or `TYPESAFE_MODEL`) | Model id sent in the request body | `openjev-latest` |
| `JEV_API_URL` | Full endpoint override (legacy TypeSafe early access) | `${baseUrl}/v1/systemone` |

The request is `POST ${baseUrl}/v1/systemone` with a `Bearer` key,
`Content-Type: application/json`, body `{ state, model }`, and a 600 ms
timeout (configurable per client via `timeoutMs`).

## Layout

| File | What it does |
| --- | --- |
| `src/types.ts` | Fixed intent schema + `validateDecision` |
| `src/jev-client.ts` | OpenJev/Jev client (Codiv default, local via base URL) |
| `src/provider-factory.ts` | `createDecisionProvider()`: live client or mock fallback |
| `src/mock-provider.ts` | Deterministic rule-based stand-in, no network |
| `src/state-builder.ts` | Transcript + accessibility tree → `JevState` (text only) |
| `src/router.ts` | Confidence × risk routing (deterministic) |
| `src/safety.ts` | Undo stack (30 s), audit log (actions, never contents) |
| `src/playground.ts` | Type a command, see the decision + routing |
| `tests/` | `decision-core.test.ts` (51 tests), `openjev.test.ts` (15 tests, mock fetches only — never a live call) |
