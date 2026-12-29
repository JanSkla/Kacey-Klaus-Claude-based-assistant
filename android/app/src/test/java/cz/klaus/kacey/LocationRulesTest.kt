package cz.klaus.kacey

import cz.klaus.kacey.Pace.Mode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** When the phone reads, what it sends, and that an alert rings once (LocationRules.kt). */
class LocationRulesTest {
    private val s = 1000L
    private val min = 60_000L
    private val t0 = 1_000_000_000L
    /** `north` metres from a point in the sea. */
    private fun fix(north: Double, at: Long, accuracy: Double = 20.0) = Fix(10.0 + north / 111_195, 0.0, accuracy, at)

    /** Lying still at 0, everything the server needs already sent. */
    private fun still(): Pair<Pace, Long> {
        val p = Pace().apply { start(t0) }
        var t = t0
        repeat(5) { t += 45 * s; p.fix(fix(0.0, t), t) }
        assertEquals(Mode.STILL, p.mode)
        return p to t
    }

    @Test fun aStartSendsAtLeastThreeAndRests() {
        val p = Pace().apply { start(t0) }
        var sent = 0; var t = t0
        while (p.mode != Mode.STILL) { t += 45 * s; if (p.fix(fix(0.0, t), t)) sent++ }
        assertTrue(sent >= 3 && t - t0 <= 5 * min)
    }

    @Test fun stillSendsTwiceAnHour() {
        val (p, from) = still()
        var sent = 0
        for (i in 1..36) { val t = from + i * 5 * min; if (p.fix(fix(10.0 * (i % 3), t), t)) sent++ }
        assertEquals(6, sent)
        assertEquals(Mode.STILL, p.mode)
        assertNull(p.deadline())
    }

    @Test fun aWalkAwayIsConfirmedSoon() {
        val (p, from) = still()
        assertTrue(p.motion(from))
        assertEquals(Mode.CHECK, p.mode)
        // 80 m a minute; outside a 100 m circle from 75 s on.
        val outside = mutableListOf<Long>()
        var t = from
        while (outside.size < 2) {
            t += if (p.mode == Mode.CHECK) 45 * s else 60 * s
            val north = (t - from) / 60_000.0 * 80
            if (p.fix(fix(north, t), t) && north > 120) outside += t
        }
        assertEquals(Mode.MOVE, p.mode)
        assertTrue("known after ${(t - from) / s} s", t - from <= 4 * min)
    }

    @Test fun anArrivalGetsItsSecondReading() {
        val (p, from) = still()
        p.motion(from)
        var t = from
        for (i in 1..10) { t += min; p.fix(fix(i * 800.0, t), t) }
        assertEquals(Mode.MOVE, p.mode)
        var there = 0
        while (p.mode != Mode.STILL) { t += min; if (p.fix(fix(8000.0, t), t)) there++ }
        assertTrue(there >= 2)
    }

    @Test fun walkingRoundTheOfficeKeepsTheGpsOff() {
        val (p, from) = still()
        p.motion(from)
        var t = from
        while (p.mode != Mode.STILL) { t += 45 * s; p.fix(fix(if (t % 2 == 0L) 40.0 else 0.0, t), t); assertTrue(p.mode != Mode.MOVE) }
        assertTrue(t - from <= 4 * min)
    }

    @Test fun aJumpWhileStillIsFollowedUp() {
        val (p, from) = still()
        val t = from + 5 * min
        assertTrue(p.fix(fix(400.0, t), t))
        assertEquals(Mode.MOVE, p.mode)
    }

    @Test fun aCoarseReadingIsNeverSentAndTurnsTheGpsOn() {
        val p = Pace().apply { start(t0) }
        assertFalse(p.fix(fix(0.0, t0 + s, 900.0), t0 + s))
        assertEquals(Mode.MOVE, p.mode)
        assertFalse(p.fix(fix(0.0, t0 + 30 * s, Double.NaN), t0 + 30 * s))
        assertTrue(p.fix(fix(0.0, t0 + 31 * s, 200.0), t0 + 31 * s))
    }

    @Test fun nothingToSeeEndsTheSearch() {
        val p = Pace().apply { start(t0) }
        assertEquals(t0 + 90 * s, p.deadline())
        assertTrue(p.time(t0 + 90 * s)); assertEquals(Mode.MOVE, p.mode)
        assertEquals(t0 + 5 * min, p.deadline())
        assertFalse(p.time(t0 + 4 * min))
        assertTrue(p.time(t0 + 5 * min)); assertEquals(Mode.STILL, p.mode)
    }

    @Test fun anOldReadingDatedAnewIsNotASecondOne() {
        val p = Pace().apply { start(t0) }
        assertTrue(p.fix(fix(0.0, t0 + s, 5.0), t0 + s))
        assertFalse(p.fix(fix(0.0, t0 + 46 * s, 68.0), t0 + 46 * s))
        assertFalse(p.fix(fix(0.0, t0 + 90 * s, 100.0), t0 + 90 * s))
        // So nothing new came: ask for a precise one, and take what that says.
        assertTrue(p.time(t0 + 91 * s)); assertEquals(Mode.MOVE, p.mode)
        assertTrue(p.fix(fix(0.0, t0 + 95 * s, 8.0), t0 + 95 * s))
    }

    @Test fun theSameReadingIsNotSentTwice() {
        val p = Pace().apply { start(t0) }
        assertTrue(p.fix(fix(0.0, t0), t0))
        assertFalse(p.fix(fix(0.0, t0), t0 + 5 * s))
        assertFalse(p.fix(fix(3.0, t0 + 2 * s), t0 + 5 * s))     // the other provider, the same moment
        assertFalse(p.fix(fix(0.0, t0 - min), t0 + 6 * s))       // older
        assertTrue(p.fix(fix(0.0, t0 + 25 * s), t0 + 25 * s))
        // After a restart: the provider's last reading, a few ms off.
        assertFalse(Pace(lastAt = t0).apply { start(t0 + s) }.fix(fix(0.0, t0 + 4), t0 + s))
        // The clock was set back an hour.
        assertTrue(Pace.isNew(t0 - 60 * min, t0, t0 - 60 * min))
    }

    @Test fun anAlertRingsOnce() {
        var rung = emptySet<String>()
        assertEquals(listOf("a", "b"), Outbox.toRing(listOf("a", "b", "a"), rung))
        rung = setOf("a", "b")
        assertEquals(emptyList<String>(), Outbox.toRing(listOf("a", "b"), rung))
        rung = Outbox.stillRung(listOf("b"), rung)               // the server took "a"
        assertEquals(setOf("b"), rung)
        assertEquals(listOf("a"), Outbox.toRing(listOf("a", "b"), rung)) // planned again
    }

    @Test fun theQueueKeepsTheNewestInOrder() {
        val lines = (1..1200).map { "$it" }
        val kept = Outbox.trim(lines)
        assertEquals(Outbox.CAP, kept.size); assertEquals("201", kept.first()); assertEquals("1200", kept.last())
        // The oldest were dropped and one added while the batch was on its way.
        assertEquals(listOf("4", "5"), Outbox.rest(listOf("3", "4", "5"), listOf("1", "2", "3")))
    }

    @Test fun asksWhenTheServerExpectsAnAlert() {
        assertNull(Outbox.askAt(null, t0, 0))
        assertEquals(t0 + min + 2 * s, Outbox.askAt(t0 + min, t0, 0))
        assertEquals(t0 + 20 * s, Outbox.askAt(t0 - s, t0, 0))   // its clock has not ticked yet
        assertNull(Outbox.askAt(t0 - s, t0, 5))                  // and never will
        assertEquals(listOf(1L, 2L, 4L, 8L, 15L, 15L), generateSequence(Outbox.backoff(0)) { Outbox.backoff(it) }.take(6).map { it / min }.toList())
    }
}
