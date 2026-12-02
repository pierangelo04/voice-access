package org.voiceaccess.android

/**
 * Action model for the Android executor.
 *
 * This mirrors the decision-core intent schema exactly
 * (packages/decision-core/src/types.ts, INTENTS) so a typed decision can
 * only ever become one of these actions — Jev cannot invent an action, and
 * neither can this executor.
 *
 * Mapping from decision-core intents to [VoiceAction]:
 *
 * | decision-core intent | VoiceAction            | notes                          |
 * |----------------------|------------------------|--------------------------------|
 * | open_app             | OpenApp                | launch by app name             |
 * | click                | TapAt / TapNamed       | real gesture (see below)       |
 * | write                | TypeText(append=false) | replaces field content         |
 * | dictate              | TypeText(append=true)  | appends to field content       |
 * | scroll               | Scroll                 | swipe gesture                  |
 * | select               | Select                 | tap on a named option          |
 * | send                 | Send                   | HIGH RISK — needs confirmation |
 * | undo                 | Undo                   | reverses last action (30 s)    |
 * | ask_clarification    | (no action)            | handled by the UI layer        |
 * | back / home          | Back / Home            | extra navigation actions       |
 * | long-press           | LongPressAt/Named      | extra, gesture only            |
 * | pinch                | Pinch                  | extra, gesture only            |
 *
 * High-risk intents with NO action here — call, pay, delete,
 * share_location, change_settings — are refused by construction: there is
 * no [VoiceAction] that can express them, so they can never be executed
 * by this executor. [Send] exists (tapping a send button is a real,
 * legitimate step) but [Executor.execute] refuses it unless
 * `confirmed = true`, i.e. only after the router asked the user and the
 * user said yes (ARCHITECTURE.md §2, §7).
 */

/** Directions for [VoiceAction.Scroll] and [VoiceAction.Swipe]. */
enum class ScrollDirection { UP, DOWN, LEFT, RIGHT }

sealed interface VoiceAction {
    /** Launch an app by its display name, e.g. "WhatsApp". */
    data class OpenApp(val appName: String) : VoiceAction

    /** Real tap at screen coordinates, as if a finger touched there. */
    data class TapAt(val x: Float, val y: Float) : VoiceAction

    /** Real tap on the node whose text / content description matches [label]. */
    data class TapNamed(val label: String) : VoiceAction

    /**
     * Type text into the focused editable field.
     * [append]=false replaces the content (write), true appends (dictate).
     */
    data class TypeText(val text: String, val append: Boolean = false) : VoiceAction

    /** Scroll the screen by swiping in [direction]. */
    data class Scroll(val direction: ScrollDirection) : VoiceAction

    /** Long-press at screen coordinates (context menus, selection). */
    data class LongPressAt(val x: Float, val y: Float) : VoiceAction

    /** Long-press on the node matching [label]. */
    data class LongPressNamed(val label: String) : VoiceAction

    /** Tap the named option (a choice in a list, a chip, a tab). */
    data class Select(val label: String) : VoiceAction

    /** Tap the send button. HIGH RISK: requires confirmed=true. */
    data object Send : VoiceAction

    /** Reverse the last executed action, if still within the undo window. */
    data object Undo : VoiceAction

    /** System back. */
    data object Back : VoiceAction

    /** System home. */
    data object Home : VoiceAction

    /** Two-finger pinch, e.g. to zoom a photo or a map. */
    data class Pinch(
        val centerX: Float,
        val centerY: Float,
        /** Finger distance at the start, in pixels. */
        val startGapPx: Float,
        /** Finger distance at the end, in pixels. */
        val endGapPx: Float,
    ) : VoiceAction
}

/** Result of one [Executor.execute] call. Never throws for a refused action. */
sealed interface ActionResult {
    data class Ok(val detail: String) : ActionResult
    data class Failed(val reason: String) : ActionResult

    /** The action was refused by the safety policy (never a crash). */
    data class Refused(val reason: String) : ActionResult
}

/**
 * The executor contract. One implementation exists today ([AndroidExecutor]);
 * the desktop executors (Windows UI Automation, macOS Accessibility) will
 * implement the same interface against the same [VoiceAction] set.
 *
 * Only actions the router has already approved reach this interface. The
 * [confirmed] flag is a second, local check: high-risk actions ([VoiceAction.Send])
 * are refused unless the user confirmed them out loud.
 */
interface Executor {
    suspend fun execute(action: VoiceAction, confirmed: Boolean = false): ActionResult
}
