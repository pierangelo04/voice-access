# Voice Access — Android app

The Android executor for voice-access: an `AccessibilityService` that reads
the screen as text and performs **real touch** — taps, long-presses, swipes
and pinches — as if a finger touched the screen.

It does not decide anything and never talks to the network. Voice →
speech-to-text → decision-core (Jev) → router hands it one approved action
at a time; this app only reads the screen and performs it.

## What is here

| File | What it does |
|---|---|
| `app/src/main/java/org/voiceaccess/android/VoiceAccessService.kt` | The `AccessibilityService`: rebuilds the screen context on every window change, exposes `runAction()` |
| `.../GestureExecutor.kt` | The `Executor`: gestures, typing, open-app, undo, high-risk gate |
| `.../Action.kt` | `VoiceAction` model + `Executor` interface — the same action set as decision-core |
| `.../ScreenContext.kt` | Accessibility-tree → text-only screen context (no screenshots) |
| `.../MainActivity.kt` | Setup screen: shows service status, opens Accessibility settings |
| `app/src/main/AndroidManifest.xml` | Service + `BIND_ACCESSIBILITY_SERVICE`, package-visibility `<queries>` |
| `app/src/main/res/xml/accessibility_service_config.xml` | Service config (`canPerformGestures=true`) |
| `build.gradle.kts`, `settings.gradle.kts`, `app/build.gradle.kts` | Gradle build (AGP 8.5.2, Kotlin 2.0.0, minSdk 26, targetSdk 34) |

## Setup (on a real phone)

1. Install the app (`./gradlew installDebug` or from Android Studio).
2. Open **Voice Access** → tap **Open Accessibility settings**.
3. In **Settings → Accessibility → Installed services → Voice Access**,
   turn it **on** and confirm the dialog.
4. No other permission is needed: opening apps by name works through the
   launcher-intent `<queries>` block, no `QUERY_ALL_PACKAGES`.

To turn it off again: same switch, or force-stop the app.

## Gestures vs node actions — the distinction

**Real touch** (`dispatchGesture`, the system sees a genuine finger):

| Action | How |
|---|---|
| Tap at coordinates / on a named element | short stroke at the point / at the node's centre |
| Long-press | same point held ~600 ms |
| Scroll / swipe | swipe from the middle of the screen |
| Pinch (zoom) | two strokes moving apart / together |

**Node actions** (`AccessibilityNodeInfo.performAction`) — only where a
gesture cannot do the job:

| Action | Why a gesture cannot do it |
|---|---|
| Type / dictate text (`ACTION_SET_TEXT`) | a gesture cannot produce characters |
| Tap fallback (`ACTION_CLICK`) | only if the gesture was rejected, so the command still has a chance |
| Scroll fallback (`ACTION_SCROLL_FORWARD/BACKWARD`) | only if the swipe gesture failed |

## Action set (matches decision-core)

`VoiceAction` mirrors the intents in `packages/decision-core/src/types.ts`:

| decision-core intent | `VoiceAction` |
|---|---|
| `open_app` | `OpenApp(appName)` — launcher lookup, exact match then contains |
| `click` | `TapAt(x, y)` / `TapNamed(label)` |
| `write` / `dictate` | `TypeText(text, append=false/true)` |
| `scroll` | `Scroll(direction)` |
| `select` | `Select(label)` |
| `send` | `Send` — **high risk**: refused unless `confirmed=true` |
| `undo` | `Undo` — reverses the last action within 30 s (text restored, app closed, scroll reversed; tap → back as best effort) |
| `back` / `home` | `Back` / `Home` (system global actions) |
| (extra) long-press, pinch | `LongPressAt/Named`, `Pinch` |

**Refused by construction:** `call`, `pay`, `delete`, `share_location`,
`change_settings` have no `VoiceAction` at all, so this executor can never
perform them. `send` exists (tapping a send button is legitimate) but is
refused unless the user confirmed out loud — the router asks first
(ARCHITECTURE.md §2, §7), and this is a second, local check.

## Screen context (privacy)

The service sends the decision layer text only: app package, focused
element, and up to 20 visible labels (buttons, fields, contacts) — what can
be pressed, not pixels. No screenshots, no audio, no message content.
Password fields are skipped entirely: never read, never listed.

## Build

```bash
cd apps/android
# first time: create local.properties with one line:
#   sdk.dir=/path/to/Android/Sdk
./gradlew assembleDebug
```

Or open the `apps/android` folder in Android Studio (Hedgehog or newer)
and press Run. Requires JDK 17 and Android SDK 34.

## Build status — read this

**This code has NOT been compiled.** The machine it was written on has no
Android SDK, no Java and no Kotlin compiler, so no Gradle build was
possible. What was verified instead:

- structure review against the Android AccessibilityService API
  (`dispatchGesture`, `GestureDescription.StrokeDescription`,
  `ACTION_SET_TEXT`, global actions, service config XML);
- the action set was checked line-by-line against decision-core
  (`types.ts` intents, `safety.ts` high-risk list and 30 s undo window);
- decision-core was not touched — its 51 tests still pass (see below).

Before first use on a phone, build it in Android Studio and check:
`dispatchGesture` callbacks, tap-on-named-element accuracy, and the
`ACTION_SET_TEXT` path on a real keyboard app.

## Known limits (MVP)

- Voice input (STT) and the Jev/decision-core call are not wired in yet:
  `VoiceAccessService.runAction()` is the entry point the app layer will
  call. The service only executes; it does not listen or decide.
- `screen` in `ScreenContext` is null: Android does not reliably expose a
  window title; the app package + visible actions identify the screen.
- Undo of a tap is best-effort (system back), not a true reversal.
- Send-button labels are a small list (`Send`, `Invia`, …); apps with a
  custom label need the label added in `GestureExecutor.SEND_LABELS`.
- No TalkBack-style spoken feedback yet; the router's spoken confirmation
  is the feedback channel.
