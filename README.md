# Voice Access

**Open voice control for phone and computer — for people who can't use a touchscreen or a keyboard.**

Speak. In ~100 ms the system understands what to do — write, click, open, scroll, send — and does it. It never invents an action, and it never does a dangerous action without asking.

> *Not a chatbot. Access to the device itself.*

## Why this exists

Voice assistants can chat. They are slow, expensive, and unreliable when you ask them to *do* something on your phone: they hallucinate clicks, take seconds per command, and cost too much to listen all day.

Voice Access splits the problem in two, inspired by Kahneman's System 1 / System 2 and by TypeSafe AI's Jev:

- **System One (fast, always on):** Jev decides the intent in ~100 ms, as a typed decision with a calibrated confidence. Cheap enough to run on every voice event.
- **System Two (slow, rarely):** a frontier LLM steps in only when Jev is unsure, or when the task needs real writing.

The result: fast, safe, cheap voice control — open source, so any person, school, or association can use it and self-host it.

## How it works

```
You speak: "Open WhatsApp and write to Mario that I'm coming"
        ↓
Speech-to-text (on-device where possible)
        ↓
Jev (System One) — 70–500 ms
  → { intent: "write", target: "Mario Rossi", text: "I'm coming", confidence: 0.96 }
        ↓
Router (deterministic code, no AI)
  confidence ≥ 0.90 + low risk → execute now
  confidence 0.70–0.89       → execute + speak confirmation
  high risk (send / call / pay / delete) → ask first, always
  confidence < 0.70          → escalate to System Two or ask again
        ↓
Executor — Android AccessibilityService / Windows UI Automation / macOS Accessibility
        ↓
Spoken feedback + undo ("undo", "go back")
```

## What it can do (MVP)

- Open an app by name
- Click a named button / contact / field
- Dictate and write text
- Scroll, go back, go home
- Send a message — only after confirmation
- Undo the last action by voice

What it will **never** do alone: send, call, pay, delete, share location, change settings.

## Quick start

> MVP status: `decision-core` is built (30 scenarios, mock provider, tests pass). Android prototype next.
> System One runs on **OpenJev** — the open-source System One server with the same wire API as TypeSafe Jev, so the TypeSafe SDKs work unchanged. Hosted free on Codiv, or self-hosted. TypeSafe Jev itself is still in early access; the code talks to a `DecisionProvider` interface, so you can swap providers without rewriting anything.

```bash
git clone https://github.com/pierangelo04/voice-access.git
cd voice-access/packages/decision-core
npm install

# 1. Copy the example env and add your OpenJev API key (or skip it: without
#    a key the playground and tests use the built-in mock provider)
cp .env.example .env

# 2. Run the decision-core tests (30 scenarios, no phone needed)
npm test

# 3. Run the playground: type a command, see the System One decision
npm run playground
# > "open WhatsApp"
# → { intent: "open_app", target: "WhatsApp", confidence: 0.97 } → execute
```

### Getting a free OpenJev key (Codiv hosted)

1. Sign up at https://api.codiv.ai — **100M input tokens free, no card required**.
2. Copy your key into `.env` as `TYPESAFE_API_KEY=<redacted>`.
3. Done — the default endpoint is `https://api.codiv.ai/v1/systemone`, model `openjev-latest`.

### Running OpenJev locally (self-hosted, private)

Run the open-source server on your own machine, then point the client at it:

```bash
TYPESAFE_BASE_URL=http://127.0.0.1:8080
TYPESAFE_API_KEY=local   # local servers usually need no key; any non-empty value works
```

- **vLLM on an NVIDIA GPU** — for the full `openjev-latest` model (26B, text + images).
- **MLX on Apple silicon** — for the light models: `laya-1.0` (421M, text, CPU/GPU) or `verdict-1.4` (151M, text, CPU), set with `OPENJEV_MODEL=laya-1.0`.

See [`packages/decision-core/README.md`](packages/decision-core/README.md) for the full configuration table.

### Testing on Modal (no Codiv)

For testing without the Codiv hosted API, OpenJev runs on Modal GPUs — see [`modal/README.md`](modal/README.md). Full model on L4 (chosen, `openjev-latest`); light model on T4 (`laya-1.0`) kept only as a cheap fallback. Deploy with `modal deploy modal/app.py` after `modal setup`, then point `TYPESAFE_BASE_URL` at the Modal URL.

### Android prototype

```bash
# Open apps/android in Android Studio
# Enable Accessibility for "Voice Access" in Settings → Accessibility
# Speak a command — start with: "open WhatsApp", "scroll down", "go back"
```

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full design: the two brains, the confidence × risk router, screen context (accessibility tree, no screenshots), privacy, safety, and the MVP roadmap.

## Privacy

- Audio is processed on-device when possible.
- Jev receives **text state only** — never audio, never screenshots, never passwords.
- No message content is logged. The audit log stores actions, not contents.
- Cloud is used only for the decision, with the minimum state needed.

## Safety

- The output schema is fixed: Jev cannot invent a new action.
- High-risk actions always need confirmation.
- Every action is reversible by voice for 30 seconds.

## Contributing

This project is for the people who need it. If you use a screen reader, a switch, or voice control every day, your feedback matters more than code.

- Open an issue with a scenario that doesn't work for you
- Add a scenario to `examples/scenarios.yaml`
- Translate the voice prompts into your language

See [CONTRIBUTING.md](CONTRIBUTING.md) (coming soon).

## Roadmap

- [x] Architecture + README
- [x] `decision-core` in TypeScript (OpenJev client, router, safety) — 66 tests passing
- [x] 30 test scenarios
- [x] Android prototype — AccessibilityService, real touch via `dispatchGesture` (code-ready, **not yet compiled**: no Android SDK on the build VM)
- [x] Desktop executors macOS + Windows — real mouse/keyboard, whole screen (code-ready, **not yet run on a real Mac/Windows machine**; 36 + 38 tests passing with mocked adapters)
- [ ] Live test of OpenJev on Modal (full model `openjev-latest` on L4, `modal/`)
- [ ] Live-device testing on Mac, Windows and Android
- [ ] Pilot with 3–5 users with motor disabilities
- [ ] Browser extension
- [ ] System Two drafting (long messages, emails)

## License

MIT — free for everyone, including commercial use. If it helps someone, tell us.

## Acknowledgements

- TypeSafe AI — Jev and the System One Models idea: https://typesafe.ai/blog/introducing-system-one-models-and-jev
- Daniel Kahneman — *Thinking, Fast and Slow*
