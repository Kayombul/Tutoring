package com.peertute.peertute

import android.content.pm.ApplicationInfo
import android.os.Bundle
import android.view.WindowManager
import io.flutter.embedding.android.FlutterActivity

/**
 * TEMPORARY — screenshot blocking is off for the testing window. See URGENT_BUGS item 15.
 *
 * Testers cannot report what they cannot show: with FLAG_SECURE on, every screenshot of a bug
 * comes out a solid black frame, and release builds are not debuggable so the existing
 * debuggable-only exemption does not help them.
 *
 * Set back to true before the app is in front of real students. While this is false the app
 * does NOT prevent screen capture, and web/privacy.html must not claim that it does — the two
 * were changed together and must be changed back together.
 */
private const val SCREENSHOT_PROTECTION_ENABLED = false

class MainActivity : FlutterActivity() {
    /**
     * Blocks screenshots and screen recording across the whole app (URGENT_BUGS item 6a).
     *
     * PeerTute carries private chats between students and tutors, meetup locations, phone
     * numbers and agreed prices, and none of that should be trivially capturable and
     * forwarded. FLAG_SECURE is the platform's only real answer: the OS refuses the
     * screenshot, screen recorders and casts capture a black frame, and the window is
     * excluded from non-secure displays.
     *
     * Applied to the single Activity rather than per-screen on purpose — Flutter runs the
     * entire app inside this one Activity, so there is no per-route window to flag, and a
     * partial rule would only invite gaps.
     *
     * Two limits worth stating rather than discovering later:
     *  - The app's entry in the recents switcher becomes a blank thumbnail. That is
     *    inherent to the flag and is, for this app, the desired behaviour anyway.
     *  - It protects the Android build only. There is no equivalent on the web build, and
     *    no platform offers one — a browser page cannot prevent its own capture. Nothing
     *    stops a photograph of the screen either, on any platform.
     *
     * Skipped in debuggable builds so QA and automated runs can capture the screen at all —
     * with the flag on, `adb screencap` returns a solid black frame and every screenshot in a
     * bug report is useless. Keyed off FLAG_DEBUGGABLE rather than BuildConfig.DEBUG because
     * it is exactly the bit Play requires to be off in an uploaded artifact: a release build
     * cannot accidentally ship unprotected.
     */
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val debuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        if (SCREENSHOT_PROTECTION_ENABLED && !debuggable) {
            window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        }
    }
}
