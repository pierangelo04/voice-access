# executor-windows

Windows executor for voice-access: real mouse + keyboard control of the
whole screen, driven by voice decisions.

It implements the shared `Executor` interface from
`@voice-access/executor-core` (the same contract the macOS and Android
executors implement — same action set, same decision mapping, same
safety gate). The only Windows-specific parts are the platform adapter
and the UI Automation element lookup.

## How it works

```
Decision (decision-core)            Executor (this package)
  { intent: "click",                    actionFromDecision()  (shared)
    target: "send button" }    →        { type: "click", x: 740, y: 620 }
                                              ↓
                                   WindowsExecutor.execute()
                                              ↓
                                   PowerShellAdapter
                                              ↓
                          powershell.exe ──► user32 SendInput (mouse/keys)
                                            UI Automation (find elements)
```

- **Input:** `powershell/input.ps1` — `SendInput` via `Add-Type`
  (mouse move/click/double-click/scroll/drag, Unicode typing, virtual
  keys). No third-party tools, no admin rights for normal apps.
- **Finding things:** `powershell/uia.ps1` — UI Automation: find an
  element by name, list visible elements, foreground app/window.
  Named targets are resolved against a text-only screen snapshot
  (the same context Jev already saw), never by guessing coordinates.
- **Opening apps:** `powershell/open-app.ps1` — `Start-Process`, then
  Start-menu / Store apps via `Get-StartApps`.

TypeScript, zero runtime dependencies. It builds and tests on Linux;
the Windows-only code is isolated behind the `PlatformAdapter`
interface and is exercised with a mock everywhere else.

## Layout (ARCHITECTURE.md §4)

The architecture lists `packages/executor-desktop/` as the desktop
umbrella; this package is the Windows half of it (the sibling of
`executor-android`, mirroring `executor-macos`). The shared contract
lives in `packages/executor-core/` — if you build another executor,
implement `Executor` from there and match the `PlatformAdapter`
method-for-method (the macOS adapter in `executor-macos/src/adapter.ts`
is the reference for the eight core methods).

```
packages/executor-windows/
├── package.json            # file: dep on @voice-access/executor-core
├── src/
│   ├── executor.ts         # WindowsExecutor: Executor + safety + undo
│   ├── adapter.ts          # PlatformAdapter + MockPlatformAdapter
│   ├── powershell-adapter.ts # real Windows adapter (powershell.exe)
│   ├── resolver.ts         # named target → coordinates, via snapshot
│   ├── keymap.ts           # key names → Win32 virtual-key codes
│   ├── demo.ts             # npm run demo (mock, no Windows needed)
│   └── index.ts
├── powershell/
│   ├── input.ps1           # SendInput mouse/keyboard/scroll/drag
│   ├── uia.ps1             # UI Automation queries (JSON out)
│   └── open-app.ps1        # open app by name
├── scripts/copy-powershell.mjs  # build step: powershell/ → dist/powershell/
└── tests/executor-windows.test.ts
```

## Setup

On Linux / macOS (development, tests, dry runs):

```bash
cd packages/executor-windows
npm install
npm test        # 38 tests, mock adapter only
npm run demo    # full decision flow against the mock
```

On Windows 10/11 (real control):

```powershell
cd packages\executor-windows
npm install
npm run build   # tsc + copies powershell/ into dist/powershell/
```

Requirements: Node.js 20+, PowerShell 5.1+ (`powershell.exe` on PATH;
the adapter passes `-ExecutionPolicy Bypass`, so no policy change is
needed). No admin rights for normal apps — but UI Automation cannot
see into elevated windows unless this process is elevated too, and
`SendInput` is blocked by UAC prompts and the lock screen.

## Usage

```ts
import { WindowsExecutor, PowerShellAdapter, resolverFromContext } from "voice-access-executor-windows";
import { route } from "voice-access-decision-core"; // or any DecisionProvider

const executor = new WindowsExecutor(new PowerShellAdapter());

// 1. Screen context (text only) — the same context Jev decides on.
const ctx = await executor.screenContext();
const resolver = resolverFromContext(ctx);

// 2. Decide (elsewhere) and route; only run what the router allows.
const decision = await provider.decide(state);
const routing = route(decision);
if (routing.outcome === "execute" || routing.outcome === "execute_with_confirmation") {
  // 3. `confirmed: true` only after the user said yes (high-risk: send).
  await executor.executeDecision(decision, resolver, { confirmed: userConfirmed });
}
```

Direct actions (same `ExecutorAction` union as macOS/Android):

```ts
await executor.execute({ type: "open_app", app: "WhatsApp" });
await executor.execute({ type: "click", x: 740, y: 620 });            // left, single
await executor.execute({ type: "double_click", x: 250, y: 130 });
await executor.execute({ type: "type", text: "Arrivo tra 10 minuti" });
await executor.execute({ type: "scroll", x: 960, y: 540, deltaY: -10 }); // down
await executor.execute({ type: "select", x: 10, y: 20, x2: 300, y2: 40 });
await executor.execute({ type: "key", key: "z", modifiers: ["ctrl"] });  // undo keys
await executor.execute({ type: "back" });   // Alt+Left
await executor.execute({ type: "home" });   // Win key (opens Start)
await executor.execute({ type: "undo" });   // Ctrl+Z, within 30 s of last action
await executor.execute({ type: "send", confirmed: true }); // Enter, or click x/y if given

// Validate without touching the screen:
const dry = new WindowsExecutor(new PowerShellAdapter(), { dryRun: true });
```

`execute()` never throws: safety refusals come back as
`{ status: "refused", detail }`, platform errors as `{ status: "failed", detail }`.

## Action mapping (decision → executor)

Shared mapping, from `executor-core`'s `actionFromDecision` — identical
on every platform:

| Decision intent | Executor action |
|---|---|
| `open_app` (target = name) | `open_app` |
| `click` (target = name) | `click` at the element's centre (via snapshot resolver) |
| `write` / `dictate` (text) | `type` |
| `scroll` (text `up` / default down) | `scroll`, ±10 units at the target, or screen centre when unknown |
| `select` (target = name) | `double_click` at the element's centre; rectangle `select` is a direct action |
| `send` | `send`, `confirmed: false` — caller sets it only after confirmation |
| `undo` | `undo` (Ctrl+Z) |
| `ask_clarification` | nothing (null) |
| `call`, `pay`, `delete`, `share_location`, `change_settings` | nothing (null) — no executor action exists for them |

`back` and `home` have no Jev intent of their own; they are direct
executor actions. On Windows `back` is Alt+Left and `home` opens the
Start menu — Windows has no home screen, Start is the equivalent.

Scroll units: 1 executor unit = 12 wheel units (`WHEEL_DELTA` is 120
per notch), so the mapping's ±10 is about one wheel notch. A full-page
scroll is a future tuning, not a correctness issue.

Key names are platform-neutral (`enter`, `escape`, `arrowleft`, `f5`,
`a`–`z`, `0`–`9`, `win`, …). The shared `cmd` modifier means the OS
key — Command on macOS, the Windows key here. `fn` has no Windows
equivalent and is refused.

## Safety (second line of defence, behind the router)

- `send` runs only with `confirmed: true`. `executeDecision` refuses
  an unconfirmed `send` before the adapter is ever called.
- High-risk intents (`call`, `pay`, `delete`, `share_location`,
  `change_settings`) map to no action at all — they can never reach
  the screen through this executor, confirmed or not.
- Clicks outside the screen are refused, never silently clamped.
- A named target that is not visible resolves to null — the caller
  must ask the user, never click at a guessed point.
- `undo` (Ctrl+Z) works for 30 s after the last action, then expires.
- The audit trail is the `ExecutionResult` (`status` + action type +
  reason). Typed text is never logged: `MockPlatformAdapter.calls`
  is a test aid, not an audit log — do not ship it.

## What was verified here vs what needs a real Windows machine

Verified on this Linux VM (Node 24, `npm run typecheck` / `build` /
`test` / `demo` — all passing, see below):

- TypeScript compiles clean; `npm run build` emits `dist/` and copies
  the three `.ps1` scripts to `dist/powershell/`; the built package
  imports and runs from `dist/`.
- 38 unit tests against `MockPlatformAdapter`: every action mapping,
  safety refusals, undo window, out-of-screen rejection, dry-run,
  and the `failed` path — no screen needed.
- `PowerShellAdapter` fails fast on Linux with a clear error
  (`PowerShellAdapter runs only on Windows: powershell.exe is not
  available on linux`) instead of an obscure spawn failure.
- `decision-core` untouched and still passing (66 tests).

**NOT verified — needs a real Windows 10/11 machine:**

- The three PowerShell scripts have never run. They were written and
  reviewed on Linux only. First-run checklist on Windows:
  1. `powershell -File powershell\input.ps1 screensize` → `{"width":…,"height":…}`
  2. `powershell -File powershell\input.ps1 move 500 500` → pointer moves
  3. `powershell -File powershell\input.ps1 click 500 500 left 1` → clicks
  4. `powershell -File powershell\uia.ps1 foreground` → foreground app JSON
  5. `powershell -File powershell\uia.ps1 list 5` → visible elements
  6. `powershell -File powershell\open-app.ps1 <base64 UTF-16LE of "Notepad">`
  7. Then `npm run demo` with the real adapter (edit `demo.ts` to use it).
- Known risks in the scripts: the `SendInput` P/Invoke struct layout
  (`WinInput+INPUT` nested types in PowerShell), UIA `FindAll` speed on
  windows with huge trees, and DPI scaling — coordinates are physical
  pixels as reported by UI Automation; per-monitor DPI above 100% has
  not been tested.
- Performance: every action spawns a fresh `powershell.exe` and
  `Add-Type` compiles the P/Invoke each time (~200–500 ms per call).
  That eats most of the <500 ms end-to-end budget for a simple command.
  A persistent PowerShell session (one process, scripts loaded once) is
  the planned fix; the adapter interface already hides the transport,
  so the executor does not change.

## Note on `executor-core` (fixed while wiring this up)

`@voice-access/executor-core`'s `package.json` pointed at
`dist/index.js` / `dist/index.d.ts`, but its `tsconfig` (`rootDir: "."`)
emits `dist/src/index.js`. The package could not be imported by any
consumer, including the macOS executor's `import type … from
"@voice-access/executor-core"`. I corrected only those two paths in
`packages/executor-core/package.json` (`main` →
`dist/src/index.js`, `types` → `dist/src/index.d.ts`) and built it
(`npm install && npm run build` in that package); no source file was
changed. If that package is restructured later (e.g. `rootDir: "src"`),
those paths need updating again.
