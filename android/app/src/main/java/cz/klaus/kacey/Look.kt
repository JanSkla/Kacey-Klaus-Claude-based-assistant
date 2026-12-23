package cz.klaus.kacey

import android.app.Activity
import android.content.Context
import android.util.TypedValue
import android.view.ContextThemeWrapper

/**
 * Day or evening for the screens that are not the page. The page keeps the
 * owner's choice (Podle času / Den / Večer) and the place from the weather
 * settings, and hands both over through KaceyNative.setTheme; until it has, it
 * is Podle času in Praha, as on the page. The system's dark mode has no say.
 */
object Look {
    const val HOUR = 3_600_000L

    fun evening(ctx: Context, now: Long = System.currentTimeMillis()): Boolean = when (Prefs.themeMode(ctx)) {
        "day" -> false
        "evening" -> true
        else -> Prefs.place(ctx).let { (lat, lon) -> !Sun.light(now, lat, lon).day }
    }

    /** How long this look lasts; at most an hour, so a changed clock is noticed. */
    fun lastsMs(ctx: Context, now: Long = System.currentTimeMillis()): Long {
        if (Prefs.themeMode(ctx) != "auto") return HOUR
        val next = Prefs.place(ctx).let { (lat, lon) -> Sun.light(now, lat, lon).next } ?: return HOUR
        return (next - now + 500).coerceIn(1000, HOUR)
    }

    fun style(evening: Boolean) = if (evening) R.style.Theme_Kacey_Evening else R.style.Theme_Kacey

    /** Call before super.onCreate. */
    fun wear(activity: Activity): Boolean = evening(activity).also { activity.setTheme(style(it)) }

    /** A colour of the look in force, whatever theme the context was made with. */
    fun color(ctx: Context, evening: Boolean, attr: Int): Int {
        val v = TypedValue()
        ContextThemeWrapper(ctx, style(evening)).theme.resolveAttribute(attr, v, true)
        return v.data
    }

    fun css(ctx: Context, evening: Boolean, attr: Int) = String.format("#%06X", color(ctx, evening, attr) and 0xFFFFFF)
}
