# executor-macos

Real mouse + keyboard control of the whole macOS screen, for
voice-access. It implements the shared `Executor` interface from
`../executor-core` (the same interface Windows and Android must match),
so a typed decision from `decision-core` becomes a real click, keystroke
or scroll — never an invented action.

This is the macOS half of the `executor-desktop` slot in
`ARCHITECTURE.md` §4 (the other half, Windows UI Automation, is not
built yet).

## How it works

```
Decision (decision-core) ──actionFromDecision──▶ ExecutorAction
        (executor-core, shared, platform-free)
                              │
                              ▼
                 MacOSExecutor (src/executor.ts)
                   safety gate + coordinate check
                              │
                              ▼
                 PlatformAdapter (src/adapter.ts)
                              │
              ┌───────────────┴───────────────┐
     QuartzAdapter (real Mac)      MockAdapter (tests / dry run)
     shells out to python3         records calls in memory
     scripts/macos-input.py
     Quartz CGEvent + AppKit
```

**Real input path:** `QuartzAdapter` spawns the system Python 3
(`scripts/macos-input.py`), which uses PyObjC — Quartz `CGEvent` for
mouse/keyboard and `open -a` for apps. Both ship with macOS; nothing
to install. Text is passed on stdin, never in argv, so it cannot leak
into process listings or break on quotes.

## Action set

| Action | macOS behaviour |
|---|---|
| `open_app` | `open -a "<name>"` (opens or brings to front) |
| `click` | mouse click at x/y (left/right/middle, 1–n clicks) |
| `double_click` | two left clicks at x/y |
| `move` | move pointer to x/y |
| `type` | Unicode keystrokes (accents, emoji work) |
| `key` | one key by name: `enter`, `escape`, `tab`, `arrowleft/right/up/down`, `f1`–`f12`, letters, digits — with modifiers `cmd`, `ctrl`, `alt`, `shift`, `fn` |
| `scroll` | scroll wheel at a point (deltaY > 0 = up) |
| `select` | press, drag to a second point, release |
| `send` | **only when `confirmed: true`** — clicks the send control, or presses Enter when no coordinates are known |
| `undo` | Cmd+Z |
| `back` | Escape |
| `home` | Fn+F11 (Show Desktop — the closest macOS "home" equivalent) |

## Safety

Enforced in the executor itself, as a second line of defence behind the
router (`ARCHITECTURE.md` §7):

- `send` with `confirmed: false` is **refused**, never executed.
- `call`, `pay`, `delete`, `share_location`, `change_settings` have no
  executor action at all — `actionFromDecision` maps them to `null`.
- Coordinates outside the known screen are refused.
- Unknown key names are refused, never guessed.
- The audit trail records action names only, never typed text.

## Setup (on a real Mac)

1. Node ≥ 20. Build: `npm install && npm run build` (also build
   `../executor-core` first — it is a `file:` dependency).
2. **Accessibility permission** (required — without it macOS silently
   drops the synthetic events):
   System Settings → Privacy & Security → Accessibility → add and
   enable the terminal / app that runs this code (e.g. Terminal,
   VS Code, or the voice-access app).
3. No other install: the helper uses the system Python 3 + PyObjC.

## Usage

```ts
import { MacOSExecutor, QuartzAdapter } from "@voice-access/executor-macos";
import { actionFromDecision } from "@voice-access/executor-core";

const executor = new MacOSExecutor(new QuartzAdapter());

// From a decision-core Decision + a resolver that maps target names
// ("send button") to screen coordinates from the accessibility tree:
const action = actionFromDecision(decision, resolver);
if (action) await executor.execute(action);

// Direct actions:
await executor.execute({ type: "open_app", app: "WhatsApp" });
await executor.execute({ type: "click", x: 640, y: 480 });
await executor.execute({ type: "type", text: "Ciao Mario, arrivo!" });
await executor.execute({ type: "key", key: "enter" });
await executor.execute({ type: "key", key: "c", modifiers: ["cmd"] });

// Send only AFTER the user confirmed ("Invio a Mario, confermi?" → yes):
await executor.execute({ type: "send", x: 1200, y: 900, confirmed: true });

// Undo the last action:
await executor.execute({ type: "undo" });
```

Every `execute()` returns `{ status: "ok" | "refused" | "failed",
action, detail?, finishedAt }` — it never throws.

## What was verified, and what was not

**Verified on this Linux VM** (`npm run typecheck`, `npm run build`,
`npm test`):

- TypeScript compiles clean; all unit tests pass (see below).
- Action mapping, safety refusals, coordinate checks, keycode table,
  and the exact `python3 macos-input.py …` invocations, all against
  `MockAdapter` — no real screen needed.
- `QuartzAdapter` fails fast with a clear "macOS only" error off macOS.

**NOT verified — needs a real Mac:**

- The Python helper actually moving the mouse / typing (Quartz
  `CGEvent` calls). The code follows the documented Quartz API, but no
  macOS was available in this VM to run it.
- The Accessibility permission grant flow (manual step, see Setup).
- Real-app behaviour: `open -a` with the user's installed apps,
  coordinates matching a real display, `Fn+F11` for Show Desktop on
  the user's keyboard layout.

To verify on a Mac: build, grant Accessibility, then run the helper
directly — `python3 scripts/macos-input.py move 100 100` should move
the pointer; `… click 100 100` should click; `echo ciao |
python3 scripts/macos-input.py type` should type.

## Tests

`npm test` — `tsx --test tests/*.test.ts`. Covers: decision→action
mapping, safety gate (unconfirmed send, high-risk intents, empty
text, off-screen coordinates, unknown keys), every executor dispatch
against `MockAdapter`, the keycode table, and Quartz command building.
