package org.voiceaccess.android

import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

/**
 * Setup screen — the only UI in the app. It shows whether the
 * VoiceAccessService is enabled and opens the system Accessibility settings
 * so the user can turn it on. The service does the real work; this activity
 * never reads the screen and never performs actions.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var statusText: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        statusText = findViewById(R.id.statusText)
        findViewById<Button>(R.id.enableButton).setOnClickListener {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
    }

    override fun onResume() {
        super.onResume()
        // The user may have just enabled/disabled the service in Settings.
        statusText.setText(
            if (VoiceAccessService.isRunning()) R.string.status_enabled
            else R.string.status_disabled,
        )
    }
}
