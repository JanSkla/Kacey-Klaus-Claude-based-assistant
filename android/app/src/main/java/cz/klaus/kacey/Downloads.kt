package cz.klaus.kacey

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLDecoder
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * Saving a file from Kacey's page into the phone's Downloads (Stažené).
 *
 * A WebView saves nothing by itself: without this a tap on Stáhnout does
 * nothing at all. The app fetches the file itself, over the very connection
 * the page came by, rather than handing it to the system's DownloadManager:
 * that one is another app, and the way to kaceybody (Tailscale, the local
 * network permission) is only known to be open to this one.
 *
 * A notification shows how far it is and opens the file when it is done.
 */
object Downloads {
    private const val CHANNEL = "kacey_downloads"
    private const val EVERY_MS = 500L
    private val ids = AtomicInteger(100)          // 1 is the bubble's
    private val pool = Executors.newFixedThreadPool(2)
    private val main by lazy { Handler(Looper.getMainLooper()) }

    fun createChannel(ctx: Context) {
        val ch = NotificationChannel(CHANNEL, ctx.getString(R.string.downloads_name), NotificationManager.IMPORTANCE_LOW)
        ch.description = ctx.getString(R.string.downloads_desc)
        ctx.getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
    }

    /** [pageName] is the link's own download="…", [open] shows the file once it is here (a PDF, which a WebView cannot draw). */
    fun fetch(context: Context, url: String, agent: String?, pageName: String?, open: Boolean) = run(context, nameOf(null, pageName, url), open) { progress ->
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 15_000
            conn.readTimeout = 30_000
            conn.setRequestProperty("Accept-Encoding", "identity")      // the length is then the file's own
            agent?.let { conn.setRequestProperty("User-Agent", it) }
            CookieManager.getInstance().getCookie(url)?.let { conn.setRequestProperty("Cookie", it) }
            if (conn.responseCode == 404) throw IOException("soubor už v Kacey není")
            if (conn.responseCode != 200) throw IOException("Kacey odpověděla ${conn.responseCode}")
            save(context, nameOf(conn.getHeaderField("Content-Disposition"), pageName, url), conn.inputStream, conn.contentLengthLong, progress)
        } finally { conn.disconnect() }
    }

    /** A file the page made itself (a blob: link, the journal's export). */
    fun keep(context: Context, name: String, base64: String) = run(context, nameOf(null, name, ""), false) { progress ->
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        if (bytes.isEmpty()) throw IOException("stránka soubor nepředala")
        save(context, nameOf(null, name, ""), bytes.inputStream(), bytes.size.toLong(), progress)
    }

    private fun run(context: Context, firstName: String, open: Boolean, work: ((Int) -> Unit) -> Pair<Uri, String>) {
        val ctx = context.applicationContext
        val id = ids.incrementAndGet()
        val note = { title: String, text: String -> NotificationCompat.Builder(ctx, CHANNEL).setSmallIcon(R.drawable.ic_stat).setColor(ctx.getColor(R.color.icon))
            .setOnlyAlertOnce(true).setAutoCancel(true).setContentTitle(title).setContentText(text) }
        show(ctx, id, note(firstName, "Stahuji…").setOngoing(true).setProgress(0, 0, true))
        say(ctx, "Stahuji $firstName")
        pool.execute {
            try {
                val (uri, name) = work { percent ->
                    show(ctx, id, note(firstName, "Stahuji… $percent %").setOngoing(true).setProgress(100, percent, false))
                }
                val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mimeOf(name)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                show(ctx, id, note(name, "Ve složce Stažené. Klepnutím otevřeš.")
                    .setContentIntent(PendingIntent.getActivity(ctx, id, view, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)))
                if (open) main.post { try { ctx.startActivity(view) } catch (_: ActivityNotFoundException) { say(ctx, "Staženo: $name. Nemáš aplikaci, která ho otevře.") } }
                else say(ctx, "Staženo: $name")
            } catch (e: Exception) {
                val why = if (e is IOException && e.javaClass == IOException::class.java) e.message else "spojení s Kacey vypadlo"
                show(ctx, id, note(firstName, "Nestaženo: $why"))
                say(ctx, "Nestaženo: $why")
            }
        }
    }

    /** Into Downloads; no permission is needed for a file the app makes. Hidden until it is whole. */
    private fun save(ctx: Context, name: String, from: InputStream, total: Long, progress: (Int) -> Unit): Pair<Uri, String> {
        val cr = ctx.contentResolver
        val uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, mimeOf(name))
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }) ?: throw IOException("do složky Stažené nejde zapsat")
        try {
            var got = 0L
            var told = System.currentTimeMillis()
            (cr.openOutputStream(uri) ?: throw IOException("do složky Stažené nejde zapsat")).use { out ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = from.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                    got += n
                    val now = System.currentTimeMillis()
                    if (total > 0 && now - told >= EVERY_MS) { told = now; progress((got * 100 / total).toInt()) }
                }
            }
            if (total >= 0 && got != total) throw IOException("soubor nedorazil celý")
            cr.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) {
            cr.delete(uri, null, null)
            throw e
        }
        // A second file of the same name is "name (1)".
        val kept = cr.query(uri, arrayOf(MediaStore.Downloads.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
        return uri to (kept ?: name)
    }

    private fun show(ctx: Context, id: Int, n: NotificationCompat.Builder) {
        try { NotificationManagerCompat.from(ctx).notify(id, n.build()) } catch (_: SecurityException) { /* notifications not allowed: the toasts say it */ }
    }

    /* One toast at a time: several files would otherwise queue up a minute of them. */
    private var toast: Toast? = null
    private fun say(ctx: Context, text: String) { main.post { toast?.cancel(); toast = Toast.makeText(ctx, text, Toast.LENGTH_SHORT).apply { show() } } }

    private fun mimeOf(name: String): String =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"

    /** The server's name for the file, else the link's, else the address's; safe as a file name. */
    fun nameOf(disposition: String?, pageName: String?, url: String): String {
        val d = disposition ?: ""
        val coded = Regex("filename\\*\\s*=\\s*utf-8''([^;]+)", RegexOption.IGNORE_CASE).find(d)?.groupValues?.get(1)?.let(::decode)
        val plain = Regex("filename\\s*=\\s*(?:\"((?:[^\"\\\\]|\\\\.)*)\"|([^;\"]+))", RegexOption.IGNORE_CASE).find(d)
            ?.let { m -> m.groupValues[1].replace(Regex("\\\\(.)"), "$1").ifEmpty { m.groupValues[2] } }
        val last = decode(url.substringBefore('?').substringBefore('#').substringAfterLast('/'))
        val name = listOf(coded, plain, pageName, last).firstNotNullOfOrNull { s -> s?.let(::clean)?.ifEmpty { null } } ?: "soubor"
        if (name.length <= 120) return name
        val ext = name.substringAfterLast('.', "").take(10)
        return if (ext.isEmpty()) name.take(120) else name.take(119 - ext.length) + "." + ext
    }

    private fun clean(s: String) = s.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trim().trimStart('.')

    private fun decode(s: String): String = try { URLDecoder.decode(s.trim().replace("+", "%2B"), "UTF-8") } catch (_: IllegalArgumentException) { s }
}
