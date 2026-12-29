package cz.klaus.kacey

import android.app.Activity
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG
import android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import android.os.SystemClock

/**
 * The fingerprint in front of Kacey (docs/redesign/ZABEZPECENI-NAVRH.md, part A).
 *
 * Once somebody has signed in here, every opening asks for the finger; when it
 * is not recognised, the phone's own PIN, pattern or password does the same, so
 * a wet finger never locks the owner out. Moving between the bubble, the full
 * window and another app for up to [GRACE_MS] does not ask again.
 *
 * It guards what is on the screen. Kacey's session itself is a cookie in the
 * app's private storage, and a lost phone is signed out in Nastavení →
 * Přihlášení from another device. A phone without any screen lock cannot ask.
 */
object AppLock {
    private const val GRACE_MS = 60_000L
    private const val WAYS = BIOMETRIC_STRONG or DEVICE_CREDENTIAL

    private var open = false
    private var inFront = 0
    private var leftAt = 0L

    fun possible(ctx: Context): Boolean =
        ctx.getSystemService(BiometricManager::class.java)?.canAuthenticate(WAYS) == BiometricManager.BIOMETRIC_SUCCESS

    fun wanted(ctx: Context): Boolean = Prefs.relayKey(ctx) != null && possible(ctx)

    fun locked(ctx: Context): Boolean {
        if (open && inFront == 0 && SystemClock.elapsedRealtime() - leftAt > GRACE_MS) open = false
        return !open && wanted(ctx)
    }

    /** A window of Kacey is on the screen, unlocked. */
    fun entered() { inFront++ }
    fun left() { if (inFront > 0) inFront--; leftAt = SystemClock.elapsedRealtime() }

    /** Signed in with the password just now: that was proof enough. */
    fun opened() { open = true; leftAt = SystemClock.elapsedRealtime() }

    fun ask(activity: Activity, cancel: CancellationSignal, done: (Boolean) -> Unit) {
        BiometricPrompt.Builder(activity)
            .setTitle(activity.getString(R.string.lock_title))
            .setAllowedAuthenticators(WAYS)
            .setConfirmationRequired(false)
            .build()
            .authenticate(cancel, activity.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { opened(); done(true) }
                override fun onAuthenticationError(code: Int, message: CharSequence) { done(false) }
            })
    }
}
