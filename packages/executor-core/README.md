# executor-core

Shared executor contract for voice-access — platform-free, no
dependencies.

- `ExecutorAction`: the action set every executor (macOS, Windows,
  Android, web) must implement — `open_app`, `click`, `double_click`,
  `move`, `type`, `key`, `scroll`, `select`, `send`, `undo`, `back`,
  `home`.
- `Executor`: the interface (`execute`, `lastAction`, `dispose?`).
- `actionFromDecision(decision, resolver)`: maps a decision-core
  `Decision` to an `ExecutorAction`. High-risk intents (`call`, `pay`,
  `delete`, `share_location`, `change_settings`) map to `null` — they
  have no executor action. `send` maps to an **unconfirmed** send; the
  caller must set `confirmed: true` only after the user confirmed.
- `refusalReason(action)`: the executor-side safety gate (unconfirmed
  send, empty text/app, non-finite coordinates).
- `isOnScreen(x, y, bounds)`: coordinate check helper.

`decision-core` is intentionally **not** a dependency: the mapping
takes a structural `DecisionLike`, so this package stays dependency-free
and the Windows/Android executors can reuse it without pulling in Jev.

Build: `npm run build`. Tests live with the executors that use it
(`executor-macos/tests/` covers the mapping and the safety gate).
