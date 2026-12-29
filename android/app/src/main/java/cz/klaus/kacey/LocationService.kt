package cz.klaus.kacey

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.location.LocationRequest
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.CancellationSignal
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.core.app.NotificationCompat
import cz.klaus.kacey.Pace.Mode

/**
 * Reads the position while Kacey wants it: a foreground service of type
 * location, with the quiet permanent notification Android asks for. When and
 * how precisely is Pace's decision (LocationRules.kt); this only carries it
 * out. It runs on the main thread, everything slow is Tracker's.
 *
 * Android's own LocationManager, no Play Services library: on a phone with
 * them, its FUSED_PROVIDER (Android 12+) is Google's anyway.
 */
class LocationService : Service() {
    private lateinit var pace: Pace
    private lateinit var places: LocationManager
    private lateinit var sensors: SensorManager
    private var motion: Sensor? = null
    private var applied: Mode? = null
    private var lookedAt = 0L
    private var looking: CancellationSignal? = null
    private val main = Handler(Looper.getMainLooper())

    private val listener = object : LocationListener {
        override fun onLocationChanged(l: Location) { got(l) }
        // Location switched off in the phone and on again: the requests stay, the launcher's row says it.
        override fun onProviderDisabled(provider: String) {}
        override fun onProviderEnabled(provider: String) {}
    }

    private val moved = object : TriggerEventListener() {
        override fun onTrigger(event: TriggerEvent?) { if (pace.motion(System.currentTimeMillis())) apply() }
    }

    /** Back on the network: what waits goes at once. */
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(n: Network) {
            main.post { if (applied != null && Tracker.pending(this@LocationService) > 0) Tracker.report(this@LocationService) }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try { startForeground(NOTIFICATION, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION) } catch (e: RuntimeException) {
            /* The permission was taken away meanwhile (SecurityException), or Android restarted the
               service at a moment it does not allow (IllegalStateException): try again from an alarm. */
            Log.w(TAG, "not allowed to run: ${e.javaClass.simpleName}")
            Tracker.refused(this)
            stopSelf()
            return START_NOT_STICKY
        }
        if (applied == null) begin()
        return START_STICKY
    }

    private fun begin() {
        places = getSystemService(LocationManager::class.java)
        sensors = getSystemService(SensorManager::class.java)
        motion = sensors.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION)
        val now = System.currentTimeMillis()
        pace = Pace(lastAt = Tracker.lastFixAt(this)).apply { start(now) }
        lookedAt = now
        Tracker.attach(this)
        apply()
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
        Tracker.check(this)
    }

    override fun onDestroy() {
        if (applied != null) {
            places.removeUpdates(listener)
            motion?.let { sensors.cancelTriggerSensor(moved, it) }
            looking?.cancel()
            getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
            applied = null
        }
        Tracker.detach(this)
        super.onDestroy()
    }

    /* ---- for Tracker's alarm -------------------------------------------------- */

    fun deadline(): Long? = pace.deadline()

    /** Half an hour without a reading worth sending: ask for one. */
    fun lookAt(): Long = maxOf(lookedAt, pace.sentAt) + Pace.HEARTBEAT_MS

    fun wake(now: Long) {
        if (pace.time(now)) apply()
        if (now >= lookAt()) look(precise = !coarse())
    }

    /* ---- reading ---------------------------------------------------------------- */

    /** True = sent. */
    private fun got(l: Location): Boolean {
        val now = System.currentTimeMillis()
        // By the phone's clock whatever the provider: satellites and the phone need not agree on the time.
        val at = now - (SystemClock.elapsedRealtimeNanos() - l.elapsedRealtimeNanos) / 1_000_000
        val fix = Fix(l.latitude, l.longitude, if (l.hasAccuracy()) l.accuracy.toDouble() else Double.NaN, at)
        val send = pace.fix(fix, now)
        if (pace.mode != applied) { apply(); if (send && applied == Mode.MOVE) confirm() }
        if (send) Tracker.report(this, fix) else Tracker.plan(this)
        return send
    }

    /**
     * Just seen somewhere else: the server believes it after a second reading, and
     * Android gives a changed request its first one only after two whole intervals.
     */
    private fun confirm() {
        val awake = Tracker.awake(this)
        main.postDelayed({
            if (applied == Mode.MOVE) look(precise = true)
            Tracker.release(awake)
        }, CONFIRM_MS)
    }

    /** What Pace's mode means for the hardware. */
    private fun apply() {
        val mode = pace.mode
        applied = mode
        val every = when (mode) {
            // Without Wi-Fi and cells ("Přesnost polohy" off) every reading is the GPS: fewer of them.
            Mode.STILL -> if (motion != null) (if (coarse()) 5 else 10) * 60_000L else (if (coarse()) 2 else 3) * 60_000L
            Mode.CHECK -> 45_000L
            Mode.MOVE -> 60_000L
        }
        try {
            places.removeUpdates(listener)
            val precise = mode == Mode.MOVE || !coarse()
            for (p in providers(precise)) {
                if (Build.VERSION.SDK_INT >= 31) places.requestLocationUpdates(p, request(every, precise), mainExecutor, listener)
                else places.requestLocationUpdates(p, every, 0f, mainExecutor, listener)
            }
        } catch (e: SecurityException) { Log.w(TAG, "no permission to read the position") }
        // One shot: it fires once and has to be asked again.
        motion?.let { if (mode == Mode.STILL) sensors.requestTriggerSensor(moved, it) else sensors.cancelTriggerSensor(moved, it) }
        Log.i(TAG, "reading: $mode")
        // Google's provider waits a whole interval before the first reading of a new request.
        if (pace.blind) look(precise = mode == Mode.MOVE || !coarse())
        Tracker.plan(this)
    }

    @RequiresApi(31)
    private fun request(every: Long, precise: Boolean) = LocationRequest.Builder(every)
        .setQuality(if (precise) LocationRequest.QUALITY_HIGH_ACCURACY else LocationRequest.QUALITY_BALANCED_POWER_ACCURACY)
        .setMinUpdateIntervalMillis(every / 2)
        .build()

    /** Can the position be had without the GPS? */
    private fun coarse() = places.hasProvider(LocationManager.NETWORK_PROVIDER) && places.isProviderEnabled(LocationManager.NETWORK_PROVIDER)

    /** Android 12+ has one that picks for itself; before that, cells and Wi-Fi, and the GPS when it matters. */
    private fun providers(precise: Boolean): List<String> {
        if (Build.VERSION.SDK_INT >= 31 && places.hasProvider(LocationManager.FUSED_PROVIDER)) return listOf(LocationManager.FUSED_PROVIDER)
        val net = LocationManager.NETWORK_PROVIDER.takeIf { places.hasProvider(it) }
        val gps = LocationManager.GPS_PROVIDER.takeIf { places.hasProvider(it) }
        return if (precise || net == null) listOfNotNull(net, gps) else listOf(net)
    }

    /** One reading now: coarse first, precise when that brings nothing new. */
    private fun look(precise: Boolean) {
        lookedAt = System.currentTimeMillis()
        if (looking != null) return
        val p = providers(precise).lastOrNull() ?: return
        val awake = Tracker.awake(this)
        val signal = CancellationSignal().also { looking = it }
        val done = { l: Location? ->
            looking = null
            if (applied != null) { if ((l == null || !got(l)) && !precise) look(precise = true) else if (l == null) Tracker.report(this) }
            Tracker.release(awake)
        }
        try {
            if (Build.VERSION.SDK_INT >= 31) places.getCurrentLocation(p, request(30_000, precise), signal, mainExecutor, done)
            else places.getCurrentLocation(p, signal, mainExecutor, done)
        } catch (e: SecurityException) { looking = null; Tracker.release(awake) }
    }

    /* ---- the permanent notification ------------------------------------------------ */

    private fun notification() = run {
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.location_name), NotificationManager.IMPORTANCE_LOW).apply {
                description = getString(R.string.location_desc)
                setShowBadge(false)
            },
        )
        NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat)
            .setColor(getColor(R.color.icon))
            .setContentTitle(getString(R.string.location_title))
            .setContentText(getString(R.string.location_text))
            .setContentIntent(PendingIntent.getActivity(this, 3, KaceyActivity.at(this, KaceyActivity.LOCATION), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            .build()
    }

    companion object {
        private const val TAG = "KaceyLocation"
        private const val CHANNEL = "kacey_location"
        private const val NOTIFICATION = 3
        private const val CONFIRM_MS = 32_000L          // getCurrentLocation hands back anything under 30 s old
    }
}
