package org.voiceaccess.android

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * The Android [Executor]: turns a [VoiceAction] into something that really
 * happens on screen.
 *
 * ## Gestures vs node actions — the distinction matters
 *
 * REAL TOUCH (a finger, via [AccessibilityService.dispatchGesture]):
 * tap, long-press, swipe/scroll and pinch. The system and the target app
 * see a genuine touch event, exactly as if the user had touched the
 * screen. This is the default for everything that is a touch.
 *
 * NODE ACTIONS ([AccessibilityNodeInfo.performAction]) — used ONLY where a
 * gesture cannot do the job:
 * - typing: a gesture cannot produce characters, so text is set with
 *   ACTION_SET_TEXT on the focused editable field;
 * - fallback: if a gesture is rejected (dispatchGesture returns false or
 *   onCancelled), a tap falls back to the node's ACTION_CLICK, so the
 *   command still has a chance instead of failing outright.
 *
 * Scrolling is a swipe gesture first; only if the gesture fails do we try
 * ACTION_SCROLL_FORWARD / ACTION_SCROLL_BACKWARD on a scrollable node.
 *
 * Nothing here takes a screenshot and nothing records audio.
 */
class AndroidExecutor(private val service: AccessibilityService) : Executor {

    /** Undo window, same as decision-core safety.ts UNDO_WINDOW_MS (30 s). */
    private val undoWindowMs = 30_000L

    /** Last executed action, for [VoiceAction.Undo]. One entry is enough. */
    private var lastAction: ExecutedAction? = null

    private data class ExecutedAction(
        val action: VoiceAction,
        val executedAtMs: Long,
        /** Field content before a TypeText, so undo can restore it. */
        val previousText: String? = null,
    )

    override suspend fun execute(action: VoiceAction, confirmed: Boolean): ActionResult {
        // High-risk gate (defence in depth — the router already asks first).
        if (action is VoiceAction.Send && !confirmed) {
            return ActionResult.Refused("send needs explicit user confirmation")
        }
        if (action is VoiceAction.Undo) return undo()

        val result: ActionResult = when (action) {
            is VoiceAction.OpenApp -> openApp(action.appName)
            is VoiceAction.TapAt -> tap(action.x, action.y)
            is VoiceAction.TapNamed -> tapNamed(action.label)
            is VoiceAction.TypeText -> typeText(action.text, action.append)
            is VoiceAction.Scroll -> scroll(action.direction)
            is VoiceAction.LongPressAt -> longPress(action.x, action.y)
            is VoiceAction.LongPressNamed -> longPressNamed(action.label)
            is VoiceAction.Select -> tapNamed(action.label)
            is VoiceAction.Send -> tapNamed(SEND_LABELS.firstOrNull() ?: "Send")
            is VoiceAction.Back -> globalAction(AccessibilityService.GLOBAL_ACTION_BACK, "back")
            is VoiceAction.Home -> globalAction(AccessibilityService.GLOBAL_ACTION_HOME, "home")
            is VoiceAction.Pinch -> pinch(action)
            is VoiceAction.Undo -> error("unreachable") // handled above
        }

        if (result is ActionResult.Ok) {
            lastAction = ExecutedAction(action, System.currentTimeMillis(), (result as? OkWithPrevious)?.previousText)
        }
        return result
    }

    // -- undo ---------------------------------------------------------------

    private suspend fun undo(): ActionResult {
        val last = lastAction ?: return ActionResult.Failed("nothing to undo")
        if (System.currentTimeMillis() - last.executedAtMs > undoWindowMs) {
            lastAction = null
            return ActionResult.Failed("undo window (30 s) has expired")
        }
        lastAction = null
        return when (val a = last.action) {
            is VoiceAction.TypeText -> {
                // Restore the field to what it contained before typing.
                typeText(last.previousText ?: "", append = false)
            }
            is VoiceAction.OpenApp -> globalAction(AccessibilityService.GLOBAL_ACTION_BACK, "back")
            is VoiceAction.Scroll -> scroll(opposite(a.direction))
            // Tap / select / send: nothing to reverse precisely — go back.
            else -> globalAction(AccessibilityService.GLOBAL_ACTION_BACK, "back")
        }
    }

    private fun opposite(direction: ScrollDirection) = when (direction) {
        ScrollDirection.UP -> ScrollDirection.DOWN
        ScrollDirection.DOWN -> ScrollDirection.UP
        ScrollDirection.LEFT -> ScrollDirection.RIGHT
        ScrollDirection.RIGHT -> ScrollDirection.LEFT
    }

    // -- open app -----------------------------------------------------------

    private fun openApp(appName: String): ActionResult {
        val pm = service.packageManager
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val activities = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.queryIntentActivities(launcher, PackageManager.ResolveInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            pm.queryIntentActivities(launcher, 0)
        }
        val query = appName.trim()
        val match = activities.firstOrNull {
            it.loadLabel(pm).toString().equals(query, ignoreCase = true)
        } ?: activities.firstOrNull {
            it.loadLabel(pm).toString().contains(query, ignoreCase = true)
        } ?: return ActionResult.Failed("no app named \"$appName\" found")

        val pkg = match.activityInfo.packageName
        val intent = pm.getLaunchIntentForPackage(pkg)
            ?: return ActionResult.Failed("cannot launch \"$appName\"")
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        service.startActivity(intent)
        return ActionResult.Ok("opened $appName")
    }

    // -- gestures (real touch) ----------------------------------------------

    /** A tap is a short stroke that starts and ends at the same point. */
    private suspend fun tap(x: Float, y: Float): ActionResult {
        val path = Path().apply { moveTo(x, y) }
        val ok = dispatch(path, startTimeMs = 0, durationMs = TAP_DURATION_MS)
        return if (ok) ActionResult.Ok("tapped at $x,$y")
        else ActionResult.Failed("tap gesture was rejected")
    }

    private suspend fun tapNamed(label: String): ActionResult {
        val node = findNodeByLabel(service.rootInActiveWindow, label)
            ?: return ActionResult.Failed("no element named \"$label\" on screen")
        val bounds = Rect().also { node.getBoundsInScreen(it) }
        val centerX = bounds.exactCenterX()
        val centerY = bounds.exactCenterY()
        val ok = dispatch(Path().apply { moveTo(centerX, centerY) }, 0, TAP_DURATION_MS)
        if (ok) return ActionResult.Ok("tapped \"$label\"")
        // Fallback only: the gesture failed, try the node action instead.
        return if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
            ActionResult.Ok("tapped \"$label\" (node click fallback)")
        } else {
            ActionResult.Failed("could not tap \"$label\"")
        }
    }

    /** Long-press: same point, held for ~600 ms. */
    private suspend fun longPress(x: Float, y: Float): ActionResult {
        val ok = dispatch(Path().apply { moveTo(x, y) }, 0, LONG_PRESS_DURATION_MS)
        return if (ok) ActionResult.Ok("long-pressed at $x,$y")
        else ActionResult.Failed("long-press gesture was rejected")
    }

    private suspend fun longPressNamed(label: String): ActionResult {
        val node = findNodeByLabel(service.rootInActiveWindow, label)
            ?: return ActionResult.Failed("no element named \"$label\" on screen")
        val bounds = Rect().also { node.getBoundsInScreen(it) }
        val ok = dispatch(
            Path().apply { moveTo(bounds.exactCenterX(), bounds.exactCenterY()) },
            0, LONG_PRESS_DURATION_MS,
        )
        return if (ok) ActionResult.Ok("long-pressed \"$label\"")
        else ActionResult.Failed("could not long-press \"$label\"")
    }

    /** Scroll = a swipe from the middle of the screen towards [direction]. */
    private suspend fun scroll(direction: ScrollDirection): ActionResult {
        val (width, height) = screenSize()
        val cx = width / 2f
        val cy = height / 2f
        val dx = width * SCROLL_FRACTION
        val dy = height * SCROLL_FRACTION
        val (fromX, fromY, toX, toY) = when (direction) {
            // To scroll content DOWN, the finger swipes UP, and vice versa.
            ScrollDirection.DOWN -> Quadruple(cx, cy + dy, cx, cy - dy)
            ScrollDirection.UP -> Quadruple(cx, cy - dy, cx, cy + dy)
            ScrollDirection.RIGHT -> Quadruple(cx + dx, cy, cx - dx, cy)
            ScrollDirection.LEFT -> Quadruple(cx - dx, cy, cx + dx, cy)
        }
        val path = Path().apply { moveTo(fromX, fromY); lineTo(toX, toY) }
        if (dispatch(path, 0, SWIPE_DURATION_MS)) {
            return ActionResult.Ok("scrolled ${direction.name.lowercase()}")
        }
        // Fallback only: ask a scrollable node to scroll itself.
        val root = service.rootInActiveWindow
        val scrollable = root?.let { findScrollable(it) }
        val nodeAction = when (direction) {
            ScrollDirection.DOWN, ScrollDirection.RIGHT ->
                AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
            ScrollDirection.UP, ScrollDirection.LEFT ->
                AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
        }
        return if (scrollable?.performAction(nodeAction) == true) {
            ActionResult.Ok("scrolled ${direction.name.lowercase()} (node scroll fallback)")
        } else {
            ActionResult.Failed("could not scroll ${direction.name.lowercase()}")
        }
    }

    /** Two-finger pinch: two strokes moving apart (zoom in) or together. */
    private suspend fun pinch(action: VoiceAction.Pinch): ActionResult {
        val halfStart = action.startGapPx / 2f
        val halfEnd = action.endGapPx / 2f
        val finger1 = Path().apply {
            moveTo(action.centerX - halfStart, action.centerY)
            lineTo(action.centerX - halfEnd, action.centerY)
        }
        val finger2 = Path().apply {
            moveTo(action.centerX + halfStart, action.centerY)
            lineTo(action.centerX + halfEnd, action.centerY)
        }
        val description = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(finger1, 0, PINCH_DURATION_MS))
            .addStroke(GestureDescription.StrokeDescription(finger2, 0, PINCH_DURATION_MS))
            .build()
        val ok = dispatch(description)
        return if (ok) ActionResult.Ok("pinched") else ActionResult.Failed("pinch gesture was rejected")
    }

    // -- typing (node action: a gesture cannot produce characters) -----------

    private fun typeText(text: String, append: Boolean): ActionResult {
        val root = service.rootInActiveWindow
            ?: return ActionResult.Failed("no active window")
        val field = findEditable(root) ?: return ActionResult.Failed("no text field focused")
        val previous = field.text?.toString().orEmpty()
        val newText = if (append) previous + text else text
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, newText)
        }
        return if (field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
            OkWithPrevious(if (append) "typed text" else "wrote text", previous)
        } else {
            ActionResult.Failed("could not set text")
        }
    }

    // -- global actions -------------------------------------------------------

    private fun globalAction(action: Int, name: String): ActionResult =
        if (service.performGlobalAction(action)) ActionResult.Ok(name)
        else ActionResult.Failed("system action \"$name\" failed")

    // -- gesture plumbing ------------------------------------------------------

    private suspend fun dispatch(path: Path, startTimeMs: Long, durationMs: Long): Boolean =
        dispatch(
            GestureDescription.Builder()
                .addStroke(GestureDescription.StrokeDescription(path, startTimeMs, durationMs))
                .build(),
        )

    private suspend fun dispatch(gesture: GestureDescription): Boolean =
        suspendCancellableCoroutine { cont ->
            val dispatched = service.dispatchGesture(
                gesture,
                object : AccessibilityService.GestureResultCallback() {
                    override fun onCompleted(gestureDescription: GestureDescription?) {
                        if (cont.isActive) cont.resume(true)
                    }

                    override fun onCancelled(gestureDescription: GestureDescription?) {
                        if (cont.isActive) cont.resume(false)
                    }
                },
                null, // null handler: callbacks arrive on the main thread
            )
            if (!dispatched && cont.isActive) cont.resume(false)
        }

    // -- node search -----------------------------------------------------------

    /** First node whose text or content description contains [label]. */
    private fun findNodeByLabel(root: AccessibilityNodeInfo?, label: String): AccessibilityNodeInfo? {
        if (root == null) return null
        val nodeLabel = root.text?.toString().orEmpty()
            .ifEmpty { root.contentDescription?.toString().orEmpty() }
        if (nodeLabel.contains(label, ignoreCase = true) && root.isClickable) return root
        for (i in 0 until root.childCount) {
            val found = findNodeByLabel(root.getChild(i), label)
            if (found != null) return found
        }
        return null
    }

    /** The focused editable field, or the first editable field on screen. */
    private fun findEditable(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (root.isEditable && !root.isPassword) {
            if (root.isFocused) return root
        }
        for (i in 0 until root.childCount) {
            val child = root.getChild(i) ?: continue
            val found = findEditable(child)
            if (found != null) return found
        }
        // Second pass: no focused field — take the first editable one.
        if (root.isEditable && !root.isPassword) return root
        return null
    }

    private fun findScrollable(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (root.isScrollable) return root
        for (i in 0 until root.childCount) {
            val found = root.getChild(i)?.let { findScrollable(it) }
            if (found != null) return found
        }
        return null
    }

    private fun screenSize(): Pair<Float, Float> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val windowManager = service.getSystemService(WindowManager::class.java)
            val bounds = windowManager.currentWindowMetrics.bounds
            bounds.width().toFloat() to bounds.height().toFloat()
        } else {
            @Suppress("DEPRECATION")
            val metrics = service.resources.displayMetrics
            metrics.widthPixels.toFloat() to metrics.heightPixels.toFloat()
        }
    }

    /** Ok result that also carries the field content before typing (for undo). */
    private class OkWithPrevious(detail: String, val previousText: String?) : ActionResult.Ok(detail)

    private data class Quadruple(val x1: Float, val y1: Float, val x2: Float, val y2: Float)

    companion object {
        private const val TAP_DURATION_MS = 80L
        private const val LONG_PRESS_DURATION_MS = 600L
        private const val SWIPE_DURATION_MS = 300L
        private const val PINCH_DURATION_MS = 400L
        private const val SCROLL_FRACTION = 0.35f

        /** Labels tried for the send button, in order. Localised later. */
        private val SEND_LABELS = listOf("Send", "Invia", "Send message", "Invia messaggio")
    }
}
