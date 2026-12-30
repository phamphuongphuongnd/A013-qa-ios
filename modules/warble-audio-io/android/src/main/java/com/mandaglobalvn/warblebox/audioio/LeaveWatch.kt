package com.mandaglobalvn.warblebox.audioio

/**
 * When "the person left the app" (product.md §3.2: the recording stops and is kept). Android-free so the rule is JVM-tested.
 *
 * Only the app's activity STOPPING counts (home, another app, screen off). A pause alone does not: a system window over
 * the app pauses it while it is still on screen — on a Samsung phone connecting a Bluetooth headset shows such a window,
 * and the recording stopped instead of pausing with "Paused — your microphone changed" (B-330; Expo's
 * OnActivityEntersBackground is onHostPause). A stop for a configuration change (rotation) is not leaving either.
 */
class LeaveWatch(private val onLeft: () -> Unit) {
    var paused = false
        private set

    fun activityPaused() { paused = true }

    fun activityResumed() { paused = false }

    fun activityStopped(ours: Boolean, changingConfigurations: Boolean) {
        if (!ours || changingConfigurations) return
        paused = false
        onLeft()
    }
}
