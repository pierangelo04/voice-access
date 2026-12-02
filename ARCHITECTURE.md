# Voice Access — Architecture

> Open voice control for phone and computer, for people with disabilities.
> Fast decisions with Jev (System One), slow reasoning only when needed (System Two).

## 1. The idea in one sentence

A person speaks. In ~100 ms the system understands **what to do** — write, click, open, scroll, send — and does it. It never invents an action, and it never does a dangerous action without asking.

Inspired by TypeSafe AI's Jev / System One Models: *unstructured state in, typed probabilistic decisions out* — Jev "gives up string generation" and is "optimized for structured outputs and can't hallucinate" (TypeSafe AI, *Introducing System One Models & Jev*).

## 2. The two brains

### System One — Jev (fast, always on)
- **Input:** `state` = transcribed voice + screen context + app state + history
- **Output:** typed decisions only, all in parallel, in one call:
  ```ts
  {
    intent: "write" | "click" | "open_app" | "scroll" | "select" | "send" | "dictate" | "undo" | "ask_clarification",
    target: string | null,        // e.g. "search box", "WhatsApp", "send button"
    text: string | null,          // only for write/dictate
    confidence: number,           // 0..1, calibrated
    risk: "low" | "medium" | "high"
  }
  ```
- **Speed/cost (vendor claims):** 70–500 ms end-to-end, $42 / 1B input tokens, output free.
- **Why it fits accessibility:** it can run on *every* voice event, continuously, because it is cheap and fast. A normal LLM cannot — it would cost too much and take 3–30 seconds per command.

### System Two — frontier LLM (slow, rarely)
Used only when Jev is unsure or the task needs generation:
- drafting a long message / email from a short voice prompt
- disambiguating ("which Anna? there are two")
- explaining what happened on screen
- planning a multi-step task

**Routing rule (the core of the system):**

| Jev confidence | Risk | What happens |
|---|---|---|
| ≥ 0.90 | low | Execute immediately |
| 0.70 – 0.89 | low/medium | Execute + speak a short confirmation ("Apro WhatsApp") |
| 0.70 – 0.89 | high | Ask for confirmation first ("Invio a Mario, confermi?") |
| < 0.70 | any | Escalate to System Two, or ask the user to repeat |
| high risk always | high | Never auto-execute: send, pay, delete, share, call |

High-risk actions are **never** executed on Jev alone.

## 3. End-to-end flow

```
Voice
  ↓  [1] Speech-to-text (on-device where possible)
Transcript ("apri WhatsApp e scrivi a Mario che arrivo")
  ↓  [2] Context builder
State = transcript + accessibility tree (visible buttons, fields, focused app)
        + last 5 actions + user profile (language, confirmation style)
  ↓  [3] Jev — System One (70–500 ms)
Typed decision + confidence
  ↓  [4] Router (deterministic code, no AI)
confidence / risk → execute | confirm | escalate to System Two | ask again
  ↓  [5] Executor (platform)
Android AccessibilityService / Windows UI Automation / macOS Accessibility / Browser extension
  ↓  [6] Feedback
Spoken + visual confirmation, undo always available ("annulla")
  ↓  Audit log (local only)
```

Total latency target for a simple command: **< 500 ms** from end of speech to action.

## 4. Components

```
voice-access/
├── apps/
│   ├── android/          # Android app + AccessibilityService (Kotlin)
│   ├── desktop/          # Windows / macOS app (Tauri / Electron)
│   └── web/              # Browser extension + demo playground
├── packages/
│   ├── decision-core/    # TypeScript: state builder, OpenJev client, router, confidence policy
│   │   ├── jev-client.ts     # POST to OpenJev/Codiv API, typed schema, timeout 600 ms, fallback
│   │   ├── router.ts         # confidence × risk table, no AI here
│   │   ├── state-builder.ts  # transcript + accessibility tree → Jev state
│   │   └── safety.ts         # high-risk list, undo, audit log
│   ├── system-two/       # Claude / GPT client, used only on escalation
│   ├── executor-core/    # Shared Executor interface + decision→action mapping + safety gate
│   ├── executor-macos/   # Real mouse/keyboard via Quartz (Python helper); macOS only at runtime
│   ├── executor-windows/ # Real mouse/keyboard via SendInput + UI Automation (PowerShell); Windows only at runtime
│   └── speech/           # STT + TTS adapters (on-device first, cloud fallback)
│   └── speech/           # STT + TTS adapters (on-device first, cloud fallback)
├── docs/
│   ├── ARCHITECTURE.md   # this file
│   ├── SAFETY.md         # what the system will never do alone
│   └── PRIVACY.md        # what leaves the device, what never does
└── examples/
    └── scenarios.yaml    # 30 test scenarios: "write a message", "open app", "call mum"
```

### Why TypeScript for `decision-core`
Jev is a *typed* decision primitive. TypeScript gives us the same contract on our side: the schema of allowed intents is defined once, Jev can only return values from that schema, and the executor can only receive values from that schema. A type error is impossible by construction — on both sides.

## 5. Screen context — the accessibility tree

The system does **not** send screenshots to Jev. It sends a compact, text-only tree:

```json
{
  "app": "WhatsApp",
  "screen": "Chat list",
  "focused_element": "search field",
  "visible_actions": ["search", "new chat", "Mario Rossi", "Mamma", "back"],
  "last_action": "opened WhatsApp"
}
```

This is:
- **private** — no images, no message content unless the user is dictating it
- **small** — a few hundred tokens, so Jev stays fast and cheap
- **sufficient** — Jev needs to know *what can be clicked*, not what the screen looks like

On Android this comes from `AccessibilityNodeInfo`. On desktop from UI Automation / AX API. On web from the DOM + ARIA roles.

## 6. Privacy

- Voice audio: processed on-device when possible; sent to a cloud STT only with explicit opt-in.
- Jev receives **text state only**, never audio, never screenshots, never passwords.
- No message content is logged. The audit log stores *actions* ("opened WhatsApp", "sent message to Mario"), not *contents*.
- All personal data stays on the device by default. Cloud (Jev / System Two) is used only for the decision, with the minimum state needed.
- Full opt-out: the user can disable cloud decisions and use local rules only (slower, less smart, but fully offline).

## 7. Safety

- **Allow-list of actions:** the executor can only do what is in the allow-list. Anything else is refused.
- **Never alone:** send, call, pay, delete, share location, change settings.
- **Undo:** every action is reversible by voice ("annulla", "torna indietro") for 30 seconds.
- **Confirmation style is per-user:** some users want a confirmation for everything, others only for high-risk. It is a setting, not a guess.
- **No hallucinated tool calls:** Jev cannot invent a new action — the output schema is fixed. If Jev returns something outside the schema, it is rejected and escalated.

## 8. Fallbacks (when Jev is unavailable)

Jev is in early access. The architecture does not depend on it. **Update (2 Dec 2026): the default System One provider is now OpenJev** (https://github.com/razorback16/openjev) — same wire API as TypeSafe Jev, so the same client works unchanged. Hosted free on Codiv (https://api.codiv.ai/v1/systemone, 100M input tokens, no card), or self-hosted via vLLM / MLX (models: `openjev-latest`, `laya-1.0`, `verdict-1.4`). No key set → the mock provider runs instead. No live OpenJev call has been made yet — a Codiv key is still needed for the first live run.

1. **OpenJev (preferred, current default):** same typed decisions as Jev, hosted or self-hosted
2. **TypeSafe Jev:** fast, calibrated, ~100 ms, when early access opens
3. **Local classifier:** small on-device model for the 20 most common intents
4. **LLM-as-System-One:** a frontier LLM constrained to the same JSON schema (slower, ~3–10 s, more expensive — used only as a last resort)

`decision-core` talks to a `DecisionProvider` interface. Swapping Jev for another provider is one file, not a rewrite.

## 9. MVP — what we build first

**Week 1–2 — decision-core (TypeScript, no UI)**
- Jev client + schema + router + safety policy
- 30 scenarios in `examples/scenarios.yaml`, with expected intent + confidence
- Test harness: every scenario must route correctly

**Week 3–4 — Android prototype**
- Voice → STT → Jev → AccessibilityService
- 5 actions only: open app, click a named element, type/dictate text, scroll, go back
- Spoken feedback + undo

**Week 5–6 — pilot**
- 3–5 real users with motor disabilities, 1 week of daily use
- Metrics: success rate, latency, false actions, confirmations needed
- Publish results in the README

**Later:** desktop (Windows/macOS), browser extension, System Two drafting, multi-language.

## 10. Success metrics

- Simple command latency: p50 < 500 ms, p95 < 1 s
- Intent accuracy on the 30 scenarios: ≥ 95%
- Dangerous action executed without confirmation: **0**
- False action rate in pilot: < 2%
- Cost per user per day: < $0.10 (Jev pricing)

## 11. Why this matters for open source

Voice control exists, but it is closed, expensive, or tied to one vendor. A free, open, typed-decision voice layer — that any app, any association, any school can self-host — removes a barrier for people who cannot use a touchscreen or a keyboard. That is the social impact: not a chatbot, but *access to the phone and the computer itself*.

## References

- TypeSafe AI — *Introducing System One Models & Jev*: https://typesafe.ai/blog/introducing-system-one-models-and-jev
- Daniel Kahneman — *Thinking, Fast and Slow* (System 1 / System 2)
- Android AccessibilityService, Windows UI Automation, macOS Accessibility API
