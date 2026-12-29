package cz.klaus.kacey

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/** One reading. `at` is epoch ms by the phone's clock. */
data class Fix(val lat: Double, val lon: Double, val accuracy: Double, val at: Long)

/**
 * How often to read the position, and which readings are worth sending. No
 * Android here, so all of it runs in LocationRulesTest.
 *
 * The server (plugins/location/shared/engine.js) believes a departure or an
 * arrival after TWO readings in a row, and ignores one worse than 200 m. A
 * distance filter would send the first and then stay silent on arrival, so the
 * phone works in bursts instead:
 *
 *  - STILL: nearly nothing. The significant-motion sensor (its own low-power
 *    chip, no GPS, wakes the phone by itself) says when the phone sets off, and
 *    a coarse reading every few minutes is the second ear for it. A position
 *    goes out twice an hour, or at once when it is somewhere else.
 *  - CHECK: something moved. A reading every 45 s from Wi-Fi and cells: walking
 *    round an office never starts the GPS. Nothing new for [CHECK_MS], or a
 *    reading too coarse to use → MOVE.
 *  - MOVE: really on the way. A precise reading every minute, all of them sent.
 *
 * Back to STILL only after [STAY_SEEN] sent readings over [STAY_MS] within
 * [STAY_M] of each other: by then the server has its second one, and a third.
 */
class Pace(private var lastAt: Long = 0) {
    private var last: Fix? = null
    enum class Mode { STILL, CHECK, MOVE }

    var mode = Mode.CHECK
        private set
    private var anchor: Fix? = null   // where the phone is staying, or last was seen moving
    private var since = 0L            // the first reading there
    private var seen = 0
    private var quietFrom = 0L        // the last usable reading, or the start of the burst
    /** When a reading was last worth sending. */
    var sentAt = 0L
        private set

    /** The service starts (a boot, an update, switched on): look where we are. */
    fun start(now: Long) { mode = Mode.CHECK; burst(now) }

    /** The motion sensor fired. True = the mode changed. */
    fun motion(now: Long): Boolean {
        if (mode != Mode.STILL) return false
        start(now)
        return true
    }

    private fun burst(now: Long) { since = now; seen = 0; quietFrom = now }

    /** True = send it. The mode may have changed, whatever the answer. */
    fun fix(f: Fix, now: Long): Boolean {
        if (!(f.accuracy >= 0 && f.accuracy <= MAX_ACCURACY_M)) {
            if (mode == Mode.CHECK) mode = Mode.MOVE
            return false
        }
        if (!isNew(f.at, lastAt, now)) return false
        // Asked for a coarse one, Google's provider may date its old reading anew and only widen the
        // circle. Not so when a precise one was asked for: that is the best it knows now.
        if (mode != Mode.MOVE && aged(f)) return false
        lastAt = f.at
        last = f
        quietFrom = now
        val from = anchor
        val moved = from == null || metres(from, f) > max(STAY_M, f.accuracy)
        if (mode == Mode.STILL) {
            if (!moved) return (now - sentAt >= HEARTBEAT_MS).also { if (it) sentAt = now }
            mode = Mode.CHECK
        }
        if (moved) {
            if (from != null) mode = Mode.MOVE
            anchor = f; since = f.at; seen = 1
        } else {
            seen++
            if (seen >= STAY_SEEN && f.at - since >= STAY_MS) mode = Mode.STILL
        }
        sentAt = now
        return true
    }

    private fun aged(f: Fix) = last?.let { it.lat == f.lat && it.lon == f.lon && f.accuracy > it.accuracy } == true

    /** Nothing usable yet in this burst. */
    val blind: Boolean get() = mode != Mode.STILL && seen == 0

    /** When [time] has something to decide; null while still. */
    fun deadline(): Long? = when {
        mode == Mode.STILL -> null
        mode == Mode.CHECK -> quietFrom + CHECK_MS
        else -> quietFrom + QUIET_MS
    }

    /** Readings that never came (a cellar, the metro). True = the mode changed. */
    fun time(now: Long): Boolean {
        val before = mode
        if (mode != Mode.STILL) {
            if (now >= quietFrom + QUIET_MS) mode = Mode.STILL
            else if (mode == Mode.CHECK && now >= quietFrom + CHECK_MS) mode = Mode.MOVE
        }
        return mode != before
    }

    companion object {
        const val MAX_ACCURACY_M = 200.0            // engine.js drops anything worse
        const val STAY_M = 75.0                     // less than a place's 100 m
        const val STAY_MS = 3 * 60_000L
        const val STAY_SEEN = 3
        const val CHECK_MS = 90_000L
        const val QUIET_MS = 5 * 60_000L
        const val HEARTBEAT_MS = 30 * 60_000L       // the evening question needs one under 3 h old
        const val SPACING_MS = 20_000L

        /**
         * A provider hands out its last reading again (a new request, a restart),
         * and two providers see the same moment: neither is a second reading. A
         * `last` from the future means the clock was set back.
         */
        fun isNew(at: Long, last: Long, now: Long) = at >= last + SPACING_MS || last > now + 5_000

        fun metres(a: Fix, b: Fix): Double {
            val r = Math.PI / 180
            val h = sin((b.lat - a.lat) * r / 2).pow(2) + cos(a.lat * r) * cos(b.lat * r) * sin((b.lon - a.lon) * r / 2).pow(2)
            return 2 * 6_371_000 * asin(min(1.0, sqrt(h)))
        }
    }
}

/** What waits in the file, what has rung, and when to ask again. */
object Outbox {
    const val CAP = 1000                            // some 16 hours on the way without a signal
    const val BATCH = 500                           // the most the server takes at once
    private const val AFTER_MS = 2_000L
    private const val AGAIN_MS = 20_000L
    private const val LATE_TRIES = 5

    /** The oldest go first: what matters is where the phone was last. */
    fun trim(lines: List<String>): List<String> = lines.takeLast(CAP)

    /** What is left after `sent` got through; readings added meanwhile stay. */
    fun rest(lines: List<String>, sent: List<String>): List<String> = sent.toHashSet().let { gone -> lines.filter { it !in gone } }

    /**
     * The server repeats an alert until its id comes back in `got`. `rung` is
     * what has rung and the server has not let go of yet; returns what to ring now.
     */
    fun toRing(offered: List<String>, rung: Set<String>): List<String> = offered.distinct().filter { it !in rung }

    /** Let go of = not in an answer any more. The same id later is a new alert (a trip planned again). */
    fun stillRung(offered: List<String>, rung: Set<String>): Set<String> = rung.intersect(offered.toSet())

    /**
     * When to report for the alert the server expects at `nextAt`. Its clock
     * ticks every 30 s, so the first try may be early: then a few more, and
     * after those the usual pace. null = no reason to ask.
     */
    fun askAt(nextAt: Long?, now: Long, tries: Int): Long? = when {
        nextAt == null -> null
        nextAt > now -> nextAt + AFTER_MS
        tries < LATE_TRIES -> now + AGAIN_MS
        else -> null
    }

    /** 1 min, doubling to 15. A new reading or the network coming back tries again anyway. */
    fun backoff(before: Long): Long = if (before == 0L) 60_000 else min(before * 2, 15 * 60_000)
}
