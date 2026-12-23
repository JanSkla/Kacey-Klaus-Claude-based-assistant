package cz.klaus.kacey

import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Sun.kt against the page's own sum (public/js/core/sun.js), whose results these are. */
class SunTest {
    private class Case(val date: LocalDate, val lat: Double, val lon: Double, val rise: Long, val set: Long)

    private val cases = listOf(
        Case(LocalDate.of(2026, 3, 29), 50.08, 14.42, 1774759630238L, 1774805354602L), // Praha: 04:47 to 17:29 UTC
        Case(LocalDate.of(2026, 6, 21), 50.08, 14.42, 1782010419179L, 1782069400473L), // Praha: 02:53 to 19:16 UTC
        Case(LocalDate.of(2026, 10, 25), 50.08, 14.42, 1792906859186L, 1792943635329L), // Praha: 05:40 to 15:53 UTC
        Case(LocalDate.of(2026, 12, 23), 50.08, 14.42, 1798009236654L, 1798038247432L), // Praha: 07:00 to 15:04 UTC
        Case(LocalDate.of(2026, 3, 29), -33.87, 151.21, 1774728337529L, 1774771002422L), // Sydney: 20:05 to 07:56 UTC
        Case(LocalDate.of(2026, 6, 21), -33.87, 151.21, 1781989262178L, 1782024888997L), // Sydney: 21:01 to 06:54 UTC
        Case(LocalDate.of(2026, 10, 25), -33.87, 151.21, 1792868620509L, 1792916219936L), // Sydney: 19:03 to 08:16 UTC
        Case(LocalDate.of(2026, 12, 23), -33.87, 151.21, 1797964966318L, 1798016836605L), // Sydney: 18:42 to 09:07 UTC
    )

    @Test fun sameAsThePage() = cases.forEach { c ->
        val (rise, set) = Sun.times(c.date, c.lat, c.lon)!!
        // A second of slack for the arithmetic; the page's own is good to a minute or two.
        assertEquals("rise ${c.date} ${c.lat}", c.rise.toDouble(), rise.toDouble(), 1000.0)
        assertEquals("set ${c.date} ${c.lat}", c.set.toDouble(), set.toDouble(), 1000.0)
    }

    @Test fun dayThenEveningAtTheMinute() {
        val c = cases[3]
        val zone = ZoneId.of("Europe/Prague")
        assertEquals(Sun.Light(false, c.rise), Sun.light(c.rise - 60_000, c.lat, c.lon, zone).near(c.rise))
        assertEquals(Sun.Light(true, c.set), Sun.light(c.rise + 60_000, c.lat, c.lon, zone).near(c.set))
        assertEquals(false, Sun.light(c.set + 60_000, c.lat, c.lon, zone).day)
    }

    /** After midnight the last sunset was yesterday's: still evening, until this morning. */
    @Test fun afterMidnight() {
        val midnight = LocalDate.of(2026, 12, 23).atTime(0, 30).atZone(ZoneId.of("Europe/Prague")).toInstant().toEpochMilli()
        val light = Sun.light(midnight, 50.08, 14.42, ZoneId.of("Europe/Prague"))
        assertEquals(false, light.day)
        assertEquals(cases[3].rise.toDouble(), light.next!!.toDouble(), 1000.0)
    }

    /** A phone in another time zone than the place gets the place's sun. */
    @Test fun anotherTimeZone() {
        val c = cases[3]
        for (z in listOf("Pacific/Auckland", "America/Los_Angeles"))
            assertTrue(z, Sun.light((c.rise + c.set) / 2, c.lat, c.lon, ZoneId.of(z)).day)
    }

    @Test fun whereItCannotBeDoneItIsDay() {
        assertNull(Sun.times(LocalDate.of(2026, 12, 23), 78.22, 15.65))
        assertEquals(Sun.Light(true, null), Sun.light(cases[3].rise, 78.22, 15.65))
        assertEquals(Sun.Light(true, null), Sun.light(cases[3].rise, Double.NaN, 0.0))
        assertNotNull(Sun.times(LocalDate.of(2026, 3, 29), 78.22, 15.65))
    }

    private fun Sun.Light.near(t: Long) = if (next != null && kotlin.math.abs(next!! - t) <= 1000) copy(next = t) else this
}
