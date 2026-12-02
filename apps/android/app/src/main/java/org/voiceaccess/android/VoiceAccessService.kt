package org.voiceaccess.android

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.view.accessibility.AccessibilityEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * The AccessibilityService at the heart of Voice Access.
 *
 * Two jobs, and only two:
 * 1. READ — on every window/content change, rebuild a text-only
 *    [ScreenContext] from the accessibility tree (no screenshots, no
 *    audio) so the decision layer knows what can be pressed.
 * 2. DO — run [VoiceAction]s through the [AndroidExecutor]: real touch
 *    gestures via dispatchGesture, text via ACTION_SET_TEXT.
 *
 * The service itself never decides anything and never talks to Jev or any
 * network: it only exposes the current screen context and executes actions
 * handed to it by the app layer (voice → STT → decision-core → router).
 * High-risk actions never reach it unconfirmed — see [Executor] and
 * decision-core safety.ts.
 *
 * Enable it in: Settings → Accessibility → Installed services → Voice Access.
 */
class VoiceAccessService : AccessibilityService() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val screenContextBuilder = ScreenContextBuilder()

    /** The executor other components use. Null until the service connects. */
    val executor: Executor by lazy { AndroidExecutor(this) }

    /** Latest text-only screen context; updated on accessibility events. */
    @Volatile
    var screenContext: ScreenContext = ScreenContext(null, null, null, emptyList())
        private set

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        refreshScreenContext()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        when (event.eventType) {
            AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED,
            AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED,
            AccessibilityEvent.TYPE_VIEW_FOCUSED,
            -> refreshScreenContext()
        }
    }

    override fun onInterrupt() {
        // The system calls this when the service is interrupted (e.g. a
        // gesture is cancelled). Nothing to clean up: each gesture is
        // independent and reports its own result.
    }

    override fun onUnbind(intent: Intent?): Boolean {
        instance = null
        serviceScope.cancel()
        return super.onUnbind(intent)
    }

    /** Run one approved action. Safe to call from anywhere; runs on Main. */
    fun runAction(action: VoiceAction, confirmed: Boolean = false, onResult: (ActionResult) -> Unit = {}) {
        serviceScope.launch {
            onResult(executor.execute(action, confirmed))
        }
    }

    private fun refreshScreenContext() {
        val root = rootInActiveWindow ?: return
        screenContext = screenContextBuilder.build(root)
    }

    companion object {
        /** Current service instance, or null when the service is off. */
        @Volatile
        var instance: VoiceAccessService? = null
            private set

        /** True when the user has enabled Voice Access in Accessibility settings. */
        fun isRunning(): Boolean = instance != null
    }
}
