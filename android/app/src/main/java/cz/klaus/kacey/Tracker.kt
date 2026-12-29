package cz.klaus.kacey

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.time.OffsetDateTime
import java.util.UUID
import java.util.concurrent.Executors

/**
 * The phone's side of Lokace a přesuny (plugins/location/README.md, "The
 * phone"): the queue of positions, POST /api/location, and what its answer
 * asks for. LocationService reads the position, LocationRules decides.
 *
 * Nothing is read until Kacey says `track: true`. `track: false` stops the
 * service and deletes what waits; from then on the app asks again when it is
 * opened or left, and every three hours. A position is never in the log.
 *
 * All alerts come in answers, so an alarm sends a report at `next_at` even when
 * the phone lies still. The foreground service keeps its network in Doze, and
 * the alarm is an exact one: a calendar's reminder is what USE_EXACT_ALARM is for.
 */
object Tracker {
    private const val TAG = "KaceyLocation"
    private const val QUEUE = "location-queue.jsonl"
    private const val RARE_MS = 3 * 60 * 60_000L
    private const val GONE_MS = 60 * 60_000L

    enum class Access { NONE, APPROXIMATE, IN_USE, ALWAYS }

    /** ASK: nobody has answered yet. LOGIN: signed out here. MISSING: a Kacey without this plugin. */
    enum class Track { ASK, ON, OFF, LOGIN, MISSING }

    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val lock = Any()

    /* Main thread only. */
    private var service: LocationService? = null
    private var busy = 0
    private var triedAt = 0L
    private var backoffMs = 0L
    private var retryAt: Long? = null
    private var tries = 0

    /* ---- what is remembered ------------------------------------------------ */

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("location", Context.MODE_PRIVATE)

    fun access(ctx: Context): Access {
        fun has(p: String) = ctx.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
        return when {
            has(Manifest.permission.ACCESS_FINE_LOCATION) -> if (has(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) Access.ALWAYS else Access.IN_USE
            has(Manifest.permission.ACCESS_COARSE_LOCATION) -> Access.APPROXIMATE
            else -> Access.NONE
        }
    }

    fun locationOn(ctx: Context) = ctx.getSystemService(LocationManager::class.java).isLocationEnabled

    fun track(ctx: Context): Track = Track.entries.firstOrNull { it.name == prefs(ctx).getString("track", null) } ?: Track.ASK
    fun error(ctx: Context): String? = prefs(ctx).getString("error", null)

    /** When a position last got through; 0 = never. */
    fun sentAt(ctx: Context): Long = prefs(ctx).getLong("sent_at", 0)
    fun lastFixAt(ctx: Context): Long = prefs(ctx).getLong("fix_at", 0)
    private fun nextAt(ctx: Context): Long? = prefs(ctx).getLong("next_at", 0).takeIf { it > 0 }
    private fun rung(ctx: Context): Set<String> = prefs(ctx).getStringSet("rung", null).orEmpty()

    private fun device(ctx: Context): String = prefs(ctx).getString("device", null)
        ?: UUID.randomUUID().toString().also { prefs(ctx).edit().putString("device", it).apply() }

    fun pending(ctx: Context): Int = synchronized(lock) { queue(ctx).takeIf { it.exists() }?.useLines { it.count() } ?: 0 }
    private fun queue(ctx: Context) = File(ctx.filesDir, QUEUE)

    /** Another address: what waits belongs to the Kacey it was read for. */
    fun forget(ctx: Context) {
        val app = ctx.applicationContext
        io.execute {
            synchronized(lock) { queue(app).delete() }
            prefs(app).edit().remove("track").remove("error").remove("next_at").remove("rung").remove("sent_at").remove("gone_since").apply()
            main.post { settle(app); check(app, force = true) }
        }
    }

    /* ---- when to report ----------------------------------------------------- */

    /** The app came to the front or is being left, or somebody signed in. */
    fun check(ctx: Context, force: Boolean = false, done: () -> Unit = {}) {
        val app = ctx.applicationContext
        if (access(app) != Access.ALWAYS) { settle(app); done(); return }
        // Switched on in the page a moment ago: the answer has to be fresh. While it runs, once a minute will do.
        val fresh = if (track(app) == Track.ON) 60_000 else 3_000
        val now = System.currentTimeMillis()
        if (!force && now - triedAt in 0 until fresh) { settle(app); done(); return }
        report(app, null, done)
    }

    /** Start first and ask later: without a network yet, the answer would come after the moment Android allows a start. */
    fun boot(ctx: Context) {
        settle(ctx)
        if (track(ctx) != Track.ON) check(ctx, force = true)
    }

    /** Sends what waits, or an empty report when nothing does. */
    fun report(ctx: Context, fix: Fix? = null, done: () -> Unit = {}) {
        val app = ctx.applicationContext
        val awake = awake(app)
        busy++
        triedAt = System.currentTimeMillis()
        io.execute {
            val ok = try {
                fix?.let { keep(app, it) }
                send(app)
            } catch (e: Exception) { Log.w(TAG, "report failed: ${e.javaClass.simpleName}"); false }
            main.post {
                busy--
                if (ok) { backoffMs = 0; retryAt = null } else {
                    backoffMs = Outbox.backoff(backoffMs)
                    retryAt = System.currentTimeMillis() + backoffMs
                }
                tries = if (ok && (nextAt(app) ?: Long.MAX_VALUE) <= System.currentTimeMillis()) tries + 1 else 0
                settle(app)
                done()
                release(awake)
            }
        }
    }

    /** Awake until the answer is here; the timeout is for a report that hangs. */
    fun awake(ctx: Context): PowerManager.WakeLock = ctx.getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "kacey:location").apply { setReferenceCounted(false); acquire(90_000) }

    fun release(lock: PowerManager.WakeLock) { if (lock.isHeld) lock.release() }

    fun attach(s: LocationService) { service = s }
    fun detach(s: LocationService) { if (service === s) service = null }

    /** The service runs exactly while it should, and the next alarm is set. Main thread. */
    fun settle(ctx: Context) {
        val app = ctx.applicationContext
        val on = access(app) == Access.ALWAYS && track(app) == Track.ON
        if (on && service == null) start(app)
        else if (!on && service != null) app.stopService(Intent(app, LocationService::class.java))
        plan(app)
    }

    private fun start(ctx: Context) {
        try { ctx.startForegroundService(Intent(ctx, LocationService::class.java)) } catch (e: IllegalStateException) { refused(ctx) }
    }

    /** Android lets this service start from the background only right after a boot, an update or an exact alarm: use one. */
    fun refused(ctx: Context) {
        Log.i(TAG, "start refused, trying again from an alarm")
        retryAt = System.currentTimeMillis() + if (backoffMs == 0L) 10_000 else backoffMs
        backoffMs = Outbox.backoff(backoffMs)
        plan(ctx)
    }

    fun plan(ctx: Context) {
        val app = ctx.applicationContext
        val alarms = app.getSystemService(AlarmManager::class.java)
        val pi = PendingIntent.getBroadcast(app, 4, Intent(app, LocationAlarm::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        if (access(app) != Access.ALWAYS) { alarms.cancel(pi); return }
        val now = System.currentTimeMillis()
        val at = if (track(app) != Track.ON) triedAt.coerceAtLeast(now - RARE_MS) + RARE_MS
            else listOfNotNull(reportAt(app, now), service?.deadline(), service?.lookAt() ?: (now + Pace.HEARTBEAT_MS)).min()
        // A second in the future at least: an alarm for the past fires at once, over and over.
        val time = at.coerceAtLeast(now + 1_000)
        if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, time, pi)
        else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, time, pi)
    }

    /** null while a report is on its way: its end plans again. */
    private fun reportAt(ctx: Context, now: Long): Long? =
        if (busy > 0) null else listOfNotNull(retryAt, Outbox.askAt(nextAt(ctx), maxOf(now, triedAt), tries).takeIf { retryAt == null }).minOrNull()

    /** The alarm went off. */
    fun wake(ctx: Context, done: () -> Unit) {
        val app = ctx.applicationContext
        val s = service
        val now = System.currentTimeMillis()
        if (s == null) {
            // The rare check, or a service Android has ended: this moment may start it again.
            if (track(app) == Track.ON && access(app) == Access.ALWAYS) { retryAt = null; settle(app); done() } else check(app, force = true, done = done)
            return
        }
        s.wake(now)
        val next = nextAt(app)
        val due = retryAt?.let { it <= now } ?: (next != null && next <= now && tries < 5)
        if (due && busy == 0) report(app, null, done) else { plan(app); done() }
    }

    /* ---- the queue and the wire (the io thread) ------------------------------ */

    private fun keep(ctx: Context, f: Fix) {
        if (track(ctx) != Track.ON) return            // switched off while the reading was on its way
        val line = JSONObject().put("lat", f.lat).put("lon", f.lon).put("accuracy", f.accuracy).put("at", f.at).toString()
        synchronized(lock) {
            val q = queue(ctx)
            q.appendText(line + "\n")
            val lines = q.readLines()
            if (lines.size > Outbox.CAP) write(q, Outbox.trim(lines))
        }
        prefs(ctx).edit().putLong("fix_at", f.at).apply()
    }

    private fun write(q: File, lines: List<String>) {
        if (lines.isEmpty()) q.delete() else q.writeText(lines.joinToString("\n", postfix = "\n"))
    }

    /** True = Kacey has it all. */
    private fun send(ctx: Context): Boolean {
        val p = prefs(ctx)
        while (true) {
            val batch = synchronized(lock) { queue(ctx).takeIf { it.exists() }?.useLines { it.take(Outbox.BATCH).toList() }.orEmpty() }
            val fixes = JSONArray()
            for (line in batch) try { fixes.put(JSONObject(line)) } catch (e: Exception) { /* a line cut short by a crash */ }
            val before = rung(ctx)
            val body = JSONObject().put("device", device(ctx)).put("name", Build.MODEL.take(80)).put("fixes", fixes).put("got", JSONArray(before))

            val (code, text) = try { Relay.post(Prefs.url(ctx) + "/api/location", body.toString(), Prefs.relayKey(ctx)) } catch (e: Exception) {
                Log.i(TAG, "kaceybody unreachable (${e.javaClass.simpleName}); ${batch.size} waiting")
                p.edit().putString("error", "nedostupná").apply()
                return false
            }
            val answer = if (code in 200..299) try { JSONObject(text ?: "").takeIf { it.has("track") } } catch (e: Exception) { null } else null
            if (answer == null) {
                if (code == 401 || code == 403) {
                    // Signed out from another device, perhaps because the phone is lost: stop reading, keep what waits.
                    p.edit().putString("track", Track.LOGIN.name).putString("error", "přihlas se v Kacey").apply()
                    return true
                }
                if (code == 404) {
                    // A Kacey without the plugin, or one just starting. Only an hour of it means the first.
                    val since = p.getLong("gone_since", 0).takeIf { it > 0 } ?: System.currentTimeMillis()
                    val gone = track(ctx) != Track.ON || System.currentTimeMillis() - since > GONE_MS
                    p.edit().putLong("gone_since", since).putString("error", "server ji zatím neumí").apply()
                    if (gone) stop(ctx, Track.MISSING)
                    return gone
                }
                if (code in 400..499 && code != 408 && code != 429 && batch.isNotEmpty()) {
                    // Would be refused for ever: dropped, so it does not block the rest.
                    Log.w(TAG, "server refused ${batch.size} positions ($code); dropped")
                    synchronized(lock) { write(queue(ctx), Outbox.rest(queue(ctx).takeIf { it.exists() }?.readLines().orEmpty(), batch)) }
                }
                p.edit().putString("error", if (code in 200..299) "server odpověděl nesrozumitelně" else "chyba serveru $code").apply()
                return false
            }

            synchronized(lock) { write(queue(ctx), Outbox.rest(queue(ctx).takeIf { it.exists() }?.readLines().orEmpty(), batch)) }
            p.edit().apply {
                remove("error"); remove("gone_since")
                putLong("next_at", time(answer.opt("next_at")))
                if (batch.isNotEmpty()) putLong("sent_at", System.currentTimeMillis())
            }.apply()
            val rang = ring(ctx, answer.optJSONArray("alerts") ?: JSONArray(), before)
            if (!answer.optBoolean("track")) { stop(ctx, Track.OFF); return true }
            p.edit().putString("track", Track.ON.name).apply()
            // Once more after a ring, so the server knows at once; the radio is awake anyway.
            if (!rang && pending(ctx) == 0) return true
        }
    }

    private fun stop(ctx: Context, why: Track) {
        prefs(ctx).edit().putString("track", why.name).remove("next_at").apply()
        synchronized(lock) { queue(ctx).delete() }
    }

    /** ISO or epoch ms; 0 = nothing expected. */
    private fun time(v: Any?): Long = when (v) {
        is Number -> v.toLong()
        is String -> try { OffsetDateTime.parse(v).toInstant().toEpochMilli() } catch (e: Exception) { 0 }
        else -> 0
    }

    /** True = something new rang. What Android would not show stays unconfirmed, and comes again. */
    private fun ring(ctx: Context, alerts: JSONArray, before: Set<String>): Boolean {
        val offered = (0 until alerts.length()).mapNotNull { alerts.optJSONObject(it) }.filter { it.optString("id").isNotEmpty() }
        val ids = offered.map { it.getString("id") }
        val rang = Outbox.toRing(ids, before).filter { id ->
            val a = offered.first { it.getString("id") == id }
            Watch.ringPlace(ctx, id, a.optString("title", "Kacey"), a.optString("text", ""))
        }
        prefs(ctx).edit().putStringSet("rung", Outbox.stillRung(ids, before) + rang).commit()   // now: a second ring is worse than a wait
        return rang.isNotEmpty()
    }
}

/** Tracker.plan's alarm: the next expected alert, a retry, or the rare check while switched off. */
class LocationAlarm : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val hold = goAsync()
        Tracker.wake(ctx) { hold.finish() }
    }
}
