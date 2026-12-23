package cz.klaus.kacey

import android.content.Context
import android.net.Uri

/**
 * What the app remembers: where Kacey is, whether the owner wants the bubble
 * (so it comes back after a reboot or an update), and the look the page chose.
 *
 * The default is kaceybody on the tailnet, behind `tailscale serve`: a real
 * certificate, which the WebView needs before it will hand the page the
 * microphone (README, "HOST and the microphone").
 */
object Prefs {
    const val DEFAULT_URL = "https://kaceybody.tail87ce53.ts.net"

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("kacey", Context.MODE_PRIVATE)

    fun url(ctx: Context): String =
        (prefs(ctx).getString("url", null) ?: DEFAULT_URL).trimEnd('/')

    /** Saves a cleaned URL, or returns null when it is not an http(s) address. */
    fun setUrl(ctx: Context, raw: String): String? {
        var s = raw.trim().trimEnd('/')
        if (s.isEmpty()) s = DEFAULT_URL
        if (!s.contains("://")) s = "https://$s"
        val u = Uri.parse(s)
        if ((u.scheme != "https" && u.scheme != "http") || u.host.isNullOrEmpty()) return null
        prefs(ctx).edit().putString("url", s).apply()
        return s
    }

    fun host(ctx: Context): String? = Uri.parse(url(ctx)).host

    /** The notification relay's last attempt, for the launcher's status row. */
    fun noteRelay(ctx: Context, ok: Boolean, error: String?) {
        prefs(ctx).edit().putString("relay_error", if (ok) null else error).apply()
    }

    fun relayError(ctx: Context): String? = prefs(ctx).getString("relay_error", null)

    /** The look, as the page last told it (Look.kt): auto, day or evening, and the place whose sun decides. */
    fun themeMode(ctx: Context): String = prefs(ctx).getString("theme", null) ?: "auto"

    fun place(ctx: Context): Pair<Double, Double> {
        val p = prefs(ctx).getString("place", null)?.split(",")?.mapNotNull { it.toDoubleOrNull() }
        return if (p?.size == 2 && Sun.validPlace(p[0], p[1])) p[0] to p[1] else 50.08 to 14.42
    }

    fun setTheme(ctx: Context, mode: String, lat: Double, lon: Double) {
        prefs(ctx).edit().apply {
            putString("theme", if (mode == "day" || mode == "evening") mode else "auto")
            if (Sun.validPlace(lat, lon)) putString("place", "$lat,$lon")
        }.apply()
    }

    var Context.bubbleWanted: Boolean
        get() = prefs(this).getBoolean("bubble", false)
        set(v) { prefs(this).edit().putBoolean("bubble", v).apply() }
}
