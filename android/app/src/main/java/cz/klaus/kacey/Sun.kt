package cz.klaus.kacey

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Sunrise and sunset, the same sum as the page's public/js/core/sun.js, so the
 * phone's own screens change with the page. Pure: no Android in it (SunTest).
 */
object Sun {
    private const val DAY = 86_400_000.0

    data class Light(val day: Boolean, val next: Long?)

    private fun sinD(d: Double) = sin(d * PI / 180)
    private fun cosD(d: Double) = cos(d * PI / 180)

    fun validPlace(lat: Double, lon: Double) = lat.isFinite() && lon.isFinite() && abs(lat) <= 90 && abs(lon) <= 180

    /** Rise and set of a calendar day as epoch ms; null where the sun does not rise or set that day. */
    fun times(date: LocalDate, lat: Double, lon: Double): Pair<Long, Long>? {
        if (!validPlace(lat, lon)) return null
        val noon = date.atTime(12, 0).toInstant(ZoneOffset.UTC).toEpochMilli()
        val js = noon / DAY + 2440587.5 - 2451545 + 0.0008 - lon / 360
        val m = 357.5291 + 0.98560028 * js
        val l = m + 1.9148 * sinD(m) + 0.02 * sinD(2 * m) + 0.0003 * sinD(3 * m) + 282.9372
        val transit = 2451545 + js + 0.0053 * sinD(m) - 0.0069 * sinD(2 * l)
        val sd = sinD(l) * sinD(23.4397)
        val cw = (sinD(-0.833) - sinD(lat) * sd) / (cosD(lat) * sqrt(1 - sd * sd))
        if (!(cw >= -1 && cw <= 1)) return null
        val w = acos(cw) * 180 / PI / 360
        fun ms(jd: Double) = Math.round((jd - 2440587.5) * DAY)
        return ms(transit - w) to ms(transit + w)
    }

    /**
     * Is it light now, and when does that change? Yesterday and tomorrow are
     * asked too: the phone may sit in another time zone than the place. When
     * the sum cannot be done it is day.
     */
    fun light(now: Long, lat: Double, lon: Double, zone: ZoneId = ZoneId.systemDefault()): Light {
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        val days = (-1L..1L).map { times(today.plusDays(it), lat, lon) ?: return Light(true, null) }
        return Light(
            day = days.any { now >= it.first && now < it.second },
            next = days.flatMap { listOf(it.first, it.second) }.filter { it > now }.minOrNull(),
        )
    }
}
