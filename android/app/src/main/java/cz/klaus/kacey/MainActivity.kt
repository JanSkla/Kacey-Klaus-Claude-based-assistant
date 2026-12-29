package cz.klaus.kacey

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * The launcher screen (Signál, "Android"). The bubble leads, as the panel on
 * top: hidden, on, or a window saying why it cannot be shown. Under it the
 * state of five things, each with a square, a word and the button that fixes
 * or opens it, then the server address. Kacey herself is BubbleActivity /
 * KaceyActivity.
 */
class MainActivity : Activity() {

    private enum class Dot(val drawable: Int) { OK(R.drawable.dot_ok), ERR(R.drawable.dot_err), WAIT(R.drawable.dot_wait) }

    private lateinit var url: EditText
    private var evening = false
    private val hideToast = Runnable { findViewById<View>(R.id.toast).visibility = View.GONE }
    private val sunMoved = Runnable { followSun() }

    override fun onCreate(savedInstanceState: Bundle?) {
        evening = Look.wear(this)
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.root)) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        url = findViewById(R.id.url)
        url.setText(Prefs.url(this))
        url.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun afterTextChanged(s: Editable?) { renderServer() }
        })

        findViewById<Button>(R.id.save).setOnClickListener {
            val saved = Prefs.setUrl(this, url.text.toString())
            if (saved == null) toast("To není adresa (https://…).")
            else { url.setText(saved); url.clearFocus(); toast("Uloženo. Otevřená okna Kacey načti znovu.") }
            renderServer()
        }

        findViewById<Button>(R.id.bubble).setOnClickListener {
            if (Bubble.isShowing(this)) Bubble.hide(this) else Bubble.show(this, expand = true)
            // The notification lands a moment later; draw again once it has.
            it.postDelayed({ refresh() }, 400)
            refresh()
        }
        findViewById<Button>(R.id.open).setOnClickListener {
            startActivity(Intent(this, KaceyActivity::class.java))
        }
    }

    override fun onResume() {
        super.onResume()
        refresh()
        followSun()
        Tracker.check(this) { if (!isDestroyed) refresh() }
    }

    /* The bubble folded away over this screen: it was never paused, but what it shows may be old. */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) refresh()
    }

    override fun onPause() {
        super.onPause()
        url.removeCallbacks(sunMoved)
    }

    /** The other look once its time comes, or once the page has chosen it. */
    private fun followSun() {
        url.removeCallbacks(sunMoved)
        if (Look.evening(this) != evening) { recreate(); return }
        url.postDelayed(sunMoved, Look.lastsMs(this))
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_LOCATION) {
            val enough = Tracker.access(this)
            if (enough == Tracker.Access.ALWAYS) Tracker.check(this, force = true) { if (!isDestroyed) refresh() }
            // Android does not ask a third time, it answers no by itself: then only its settings help.
            else if (enough == askedWith && SystemClock.elapsedRealtime() - askedAt < 500) openAppSettings()
        }
        refresh()
    }

    /* ---- the position: precise first, then always (Android asks for them one at a time) ---- */

    private var askedAt = 0L
    private var askedWith: Tracker.Access? = null

    private fun askLocation() {
        askedAt = SystemClock.elapsedRealtime()
        askedWith = Tracker.access(this)
        requestPermissions(
            if (askedWith == Tracker.Access.IN_USE) arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
            REQ_LOCATION,
        )
    }

    private fun openAppSettings() = startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))

    private fun openPlaces() = startActivity(KaceyActivity.at(this, KaceyActivity.LOCATION))

    private fun locationRow() {
        val name = "Poloha"
        val allow = "Povolit" to { askLocation() }
        val waiting = Tracker.pending(this)
        val error = Tracker.error(this)
        val sent = Tracker.sentAt(this)
        val send = { Tracker.check(this, force = true) { if (!isDestroyed) refresh() } }
        when (Tracker.access(this)) {
            Tracker.Access.NONE -> return row(R.id.rowLocation, name, Dot.ERR, "chybí · Kacey podle ní pozná odchod a příchod", allow)
            Tracker.Access.APPROXIMATE -> return row(R.id.rowLocation, name, Dot.ERR, "jen přibližná · místo se pozná až z přesné", allow)
            Tracker.Access.IN_USE -> return row(R.id.rowLocation, name, Dot.ERR,
                "jen při otevřené aplikaci · zvol „${packageManager.backgroundPermissionOptionLabel}“, ať funguje i v kapse", allow)
            Tracker.Access.ALWAYS -> {}
        }
        when (Tracker.track(this)) {
            Tracker.Track.OFF -> row(R.id.rowLocation, name, Dot.WAIT, "vypnutá v Kacey", "Otevřít" to { openPlaces() })
            Tracker.Track.LOGIN -> row(R.id.rowLocation, name, Dot.ERR, "přihlas se v Kacey", "Otevřít" to { openPlaces() })
            Tracker.Track.MISSING, Tracker.Track.ASK -> row(R.id.rowLocation, name, Dot.WAIT, error ?: "ptám se Kacey", "Zkusit" to send)
            Tracker.Track.ON -> when {
                !Tracker.locationOn(this) -> row(R.id.rowLocation, name, Dot.ERR, "v telefonu vypnutá",
                    "Zapnout" to { startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)) })
                waiting > 0 || error != null -> row(R.id.rowLocation, name, Dot.WAIT,
                    listOfNotNull("čeká $waiting".takeIf { waiting > 0 }, error).joinToString(" · "), "Odeslat" to send)
                sent == 0L -> row(R.id.rowLocation, name, Dot.WAIT, "čeká na první polohu", "Otevřít" to { openPlaces() })
                else -> row(R.id.rowLocation, name, Dot.OK, "posílá do Kacey · naposledy ${at(sent)}", "Otevřít" to { openPlaces() })
            }
        }
    }

    /** 14:05 today, 28. 12. 14:05 any other day. */
    private fun at(ms: Long): String {
        val t = Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault())
        return t.format(DateTimeFormatter.ofPattern(if (t.toLocalDate() == LocalDate.now()) "H:mm" else "d. M. H:mm"))
    }

    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    private fun openBubbleSettings() {
        startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_BUBBLE_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
    }

    /* Straight to Kacey's switch where Android allows it (11+), else the list.
       A sideloaded app may first need "Allow restricted settings" in its App
       info (README, "Notifications"). */
    private fun openRelaySettings() {
        val detail = Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
            .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, Relay.component(this).flattenToString())
        try { startActivity(detail) } catch (e: android.content.ActivityNotFoundException) {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }
    }

    private fun refreshSoon() = findViewById<View>(R.id.root).postDelayed({ refresh() }, 1500)

    /* ---- drawing ----------------------------------------------------------- */

    private fun refresh() {
        val notif = granted(Manifest.permission.POST_NOTIFICATIONS)
        val mic = granted(Manifest.permission.RECORD_AUDIO)
        val bubbles = Bubble.canBubble(this)
        val showing = Bubble.isShowing(this)

        row(R.id.rowNotif, "Oznámení", if (notif) Dot.OK else Dot.ERR, if (notif) "povoleno" else "chybí",
            if (notif) null else "Povolit" to { requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1) })
        row(R.id.rowMic, "Mikrofon", if (mic) Dot.OK else Dot.ERR, if (mic) "povolen" else "chybí",
            if (mic) null else "Povolit" to { requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 2) })
        row(R.id.rowBubbles, "Bubliny v systému", if (bubbles) Dot.OK else Dot.ERR, if (bubbles) "zapnuté" else "vypnuté",
            (if (bubbles) "Otevřít" else "Nastavit") to { openBubbleSettings() })
        /* The notification relay: access first, then whether the queue is
           getting through to kaceybody. */
        val relay = Relay.granted(this)
        val waiting = if (relay) Relay.pending(this) else 0
        val relayError = Prefs.relayError(this)
        when {
            !relay -> row(R.id.rowRelay, "Čtení oznámení", Dot.ERR, "vypnuté", "Povolit" to { openRelaySettings() })
            waiting > 0 -> row(R.id.rowRelay, "Čtení oznámení", Dot.WAIT,
                "čeká $waiting" + (relayError?.let { " · $it" } ?: ""), "Odeslat" to { Relay.flush(this); refreshSoon() })
            else -> row(R.id.rowRelay, "Čtení oznámení", Dot.OK, "posílá do Kacey", "Nastavit" to { openRelaySettings() })
        }

        locationRow()

        // Showing needs bubbles on (and notifications, which they live in); hiding never does.
        val canShow = showing || (bubbles && notif)
        findViewById<View>(R.id.bubblePanel).visibility = if (canShow) View.VISIBLE else View.GONE
        findViewById<View>(R.id.bubbleOff).visibility = if (canShow) View.GONE else View.VISIBLE
        setText(R.id.bubbleTitle, if (showing) "Bublina je zobrazená" else "Bublina je skrytá")
        setText(R.id.bubbleSub, if (showing) "Klepni na ni nad jakoukoli aplikací." else "Zobraz ji a budeš mít Kacey po ruce všude.")
        setText(R.id.bubbleNote, if (notif) "Nejdřív zapni bubliny v systému." else "Nejdřív povol oznámení a zapni bubliny v systému.")
        findViewById<Button>(R.id.bubble).apply {
            text = if (showing) "Skrýt bublinu" else "Zobrazit bublinu"
            main(this, !showing)
        }

        renderServer()
    }

    /** Only what changed: a live region reads out every text it is given. */
    private fun setText(id: Int, s: String) = findViewById<TextView>(id).run { if (text.toString() != s) text = s }

    private fun row(id: Int, name: String, dot: Dot, state: String, action: Pair<String, () -> Unit>?) {
        val r = findViewById<View>(id)
        r.findViewById<TextView>(R.id.name).text = name
        r.findViewById<View>(R.id.dot).setBackgroundResource(dot.drawable)
        r.findViewById<TextView>(R.id.state).apply {
            text = state
            setTextColor(color(if (dot == Dot.ERR) R.attr.kErr else R.attr.kInk3))
        }
        r.findViewById<Button>(R.id.action).apply {
            if (action == null) { visibility = View.GONE; return@apply }
            visibility = View.VISIBLE
            text = action.first
            contentDescription = "${action.first}: $name"
            // White when something is missing, a quiet edge otherwise.
            val side = paddingLeft // an inset drawable brings its own padding
            setBackgroundResource(if (dot == Dot.ERR) R.drawable.btn_row_main else R.drawable.btn_row)
            setPadding(side, 0, side, 0)
            setTextColor(color(if (dot == Dot.ERR) R.attr.kAcc else R.attr.kInk))
            setOnClickListener { action.second() }
        }
    }

    /** The main button is white, any other is an outline. */
    private fun main(b: Button, on: Boolean) {
        b.setBackgroundResource(if (on) R.drawable.btn_main else R.drawable.btn)
        b.setTextColor(color(if (on) R.attr.kAcc else R.attr.kInk))
    }

    private fun color(attr: Int) = Look.color(this, evening, attr)

    /** "Uložit" is the main button only while the field differs from the saved address. */
    private fun renderServer() {
        val changed = url.text.toString().trim().trimEnd('/') != Prefs.url(this)
        main(findViewById(R.id.save), changed)
        setText(R.id.urlNote, if (changed) "Změněno. Otevřená okna Kacey po uložení načti znovu." else "Adresa kaceybody v tailnetu, https.")
    }

    private fun toast(s: String) {
        findViewById<TextView>(R.id.toast).apply {
            text = s
            visibility = View.VISIBLE
            removeCallbacks(hideToast)
            postDelayed(hideToast, 4000)
        }
    }

    private companion object { const val REQ_LOCATION = 3 }
}
