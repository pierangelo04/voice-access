package org.voiceaccess.android

import android.view.accessibility.AccessibilityNodeInfo

/**
 * Screen context from the accessibility tree — the Android side of
 * decision-core's ScreenContext (packages/decision-core/src/types.ts).
 *
 * Text only, never screenshots: the app name, the current screen, the
 * focused element, and the visible things that can be acted on. This is
 * everything Jev needs to decide, and nothing it must not see (no message
 * content, no passwords).
 *
 * Password fields are skipped on purpose: their text is never read, and
 * they never appear in [visibleActions].
 */
data class ScreenContext(
    val app: String?,
    val screen: String?,
    val focusedElement: String?,
    val visibleActions: List<String>,
)

/**
 * Walks an [AccessibilityNodeInfo] tree and builds a compact [ScreenContext].
 * Cap the list: Jev stays fast and cheap on a few hundred tokens
 * (decision-core caps visible actions at 20 too).
 */
class ScreenContextBuilder(private val maxVisibleActions: Int = 20) {

    fun build(root: AccessibilityNodeInfo?): ScreenContext {
        if (root == null) {
            return ScreenContext(app = null, screen = null, focusedElement = null, visibleActions = emptyList())
        }
        val actions = ArrayList<String>(maxVisibleActions)
        var focused: String? = null
        collect(root, actions) { label, isFocused ->
            if (isFocused && focused == null) focused = label
        }
        return ScreenContext(
            app = root.packageName?.toString(),
            // The window title is not reliably exposed; the focused app
            // package plus the visible actions identify the screen.
            screen = null,
            focusedElement = focused,
            visibleActions = actions,
        )
    }

    private fun collect(
        node: AccessibilityNodeInfo,
        out: MutableList<String>,
        onLabel: (label: String, isFocused: Boolean) -> Unit,
    ) {
        if (out.size >= maxVisibleActions) return
        // Never read password fields.
        if (node.isPassword) return

        val label = node.text?.toString()?.trim().orEmpty()
            .ifEmpty { node.contentDescription?.toString()?.trim().orEmpty() }
        val actionable = node.isClickable || node.isEditable || node.isScrollable || node.isCheckable
        if (actionable && label.isNotEmpty()) {
            if (out.none { it.equals(label, ignoreCase = true) }) out.add(label)
            onLabel(label, node.isFocused)
        }
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            collect(child, out, onLabel)
            child.recycle()
        }
    }
}
