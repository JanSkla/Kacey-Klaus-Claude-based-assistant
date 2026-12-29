package cz.klaus.kacey

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.text.TextUtils
import android.util.Base64
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.ByteArrayOutputStream
import org.json.JSONObject
import org.json.JSONTokener

/**
 * Kacey's page in a WebView — the same page the desktop and the kiosk run,
 * served by kaceybody. Everything Kacey does, the page does; this only gives
 * it what a browser tab would have had:
 *
 *  - the microphone (getUserMedia → RECORD_AUDIO). A WebView has no
 *    SpeechRecognition, so dictation uses the server's Whisper
 *    (public/js/voice/server-stt.js), which needs just the microphone;
 *  - a file picker for the composer's paperclip;
 *  - downloads, saved to the phone's Downloads folder (Downloads.kt);
 *  - window.KaceyNative.takeShare() for a screenshot shared from another app;
 *  - back = the page's own history (its views are #hash routes);
 *  - the fingerprint before anything shows, once somebody signed in (AppLock.kt);
 *  - window.KaceyNative.setTheme(): the page says which look it wears, so the
 *    system bars, the offline page and the launcher screen wear it too (Look.kt).
 *
 * Only Kacey's own origin loads here. Any other link opens in the browser, so
 * the bridge is never handed to a page that is not Kacey's.
 */
abstract class WebHostActivity : Activity() {

    protected lateinit var web: WebView
    private lateinit var root: FrameLayout
    private var evening = false
    private var micRequest: PermissionRequest? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var backCallback: OnBackInvokedCallback? = null
    private var cover: View? = null
    private var asking: CancellationSignal? = null
    private var declined = false
    private var inFront = false

    /** Whether this window is the bubble — the page may want to know. */
    protected abstract val inBubble: Boolean

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        evening = Look.wear(this)
        super.onCreate(savedInstanceState)

        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)

        web = WebView(this)
        root = FrameLayout(this)
        paint()
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)

        /* Edge to edge is enforced from targetSdk 35: keep the page clear of
           the status bar, the navigation bar and the keyboard by padding. */
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.displayCutout(),
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false      // Kacey speaks without a tap first
            allowFileAccess = false
            allowContentAccess = false
            userAgentString = "$userAgentString KaceyAndroid/1.0"
        }
        web.addJavascriptInterface(Bridge(), "KaceyNative")
        web.webViewClient = Client()
        web.webChromeClient = Chrome()
        web.setDownloadListener { url, agent, disposition, _, _ -> download(url, agent, disposition) }

        if (AppLock.locked(this)) showCover()
        if (savedInstanceState != null) web.restoreState(savedInstanceState)
        else web.loadUrl(Prefs.url(this) + "/#" + (page(intent) ?: "main"))
    }

    /** The page a notification asks for. Another app may send this too, so only a plain name counts. */
    protected fun page(i: Intent?): String? = i?.getStringExtra(PAGE)?.takeIf { it.matches(Regex("[a-z]{1,30}")) }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onDestroy() {
        asking?.cancel()
        web.destroy()
        super.onDestroy()
    }

    /* Back in front (the app reopened, the bubble expanded, the phone woke):
       a WebView does not always tell its page it was hidden, so say so — the
       page checks the date then (public/js/core/clock.js). */
    override fun onResume() {
        super.onResume()
        followLook()
        if (AppLock.locked(this)) { showCover(); if (!declined) unlock() } else enter()
        web.evaluateJavascript("window.dispatchEvent(new Event('kacey-resume'))", null)
        Tracker.check(this)
    }

    override fun onPause() {
        super.onPause()
        if (inFront) { inFront = false; AppLock.left() }
        CookieManager.getInstance().flush()          // a sign-in must survive the app being swept away
        Tracker.check(this)                          // the position may have been switched on or off in the page just now
    }

    override fun onStop() {
        super.onStop()
        declined = false                             // the next opening asks by itself again
    }

    /* ---- the fingerprint (AppLock.kt) --------------------------------------- */

    private fun enter() {
        cover?.let { root.removeView(it) }
        cover = null
        web.visibility = View.VISIBLE
        if (!inFront) { inFront = true; AppLock.entered() }
    }

    private fun unlock() {
        if (asking != null) return
        val signal = CancellationSignal().also { asking = it }
        AppLock.ask(this, signal) { ok ->
            asking = null
            if (isDestroyed) return@ask
            if (ok) enter() else declined = true
        }
    }

    /** Nothing of the page behind it, not even in the list of recent apps. */
    private fun showCover() {
        web.visibility = View.INVISIBLE
        if (cover != null) return
        val dp = { n: Int -> (n * resources.displayMetrics.density).toInt() }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Look.color(this@WebHostActivity, evening, R.attr.kBg))
            isClickable = true
            setPadding(dp(24), dp(24), dp(24), dp(24))
        }
        box.addView(ImageView(this).apply { setImageResource(R.drawable.logo); contentDescription = getString(R.string.app_name) }, LinearLayout.LayoutParams(dp(135), dp(30)))
        box.addView(Button(this).apply {
            text = getString(R.string.lock_open)
            isAllCaps = false
            typeface = Typeface.create(typeface, 600, false)
            setBackgroundResource(R.drawable.btn_main)
            setTextColor(Look.color(this@WebHostActivity, evening, R.attr.kAcc))
            setOnClickListener { declined = false; unlock() }
        }, LinearLayout.LayoutParams(dp(220), dp(48)).apply { topMargin = dp(40) })
        root.addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        cover = box
    }

    /* Behind the page and under the system bars: the page's own black, so
       nothing else flashes before it is drawn. */
    private fun paint() {
        val bg = Look.color(this, evening, R.attr.kBg)
        web.setBackgroundColor(bg)
        root.setBackgroundColor(bg)
        @Suppress("DEPRECATION") // Below API 35; from there the bars show the root.
        run { window.statusBarColor = bg; window.navigationBarColor = bg }
    }

    private fun followLook() {
        val now = Look.evening(this)
        if (now != evening) { evening = now; paint() }
    }

    /** Tell an open page a share is waiting; a page still loading takes it on start. */
    protected fun offerShare() {
        web.evaluateJavascript("window.dispatchEvent(new Event('kacey-share'))", null)
    }

    /* ---- back: the page's history first ------------------------------------ */

    private fun syncBack() {
        if (Build.VERSION.SDK_INT < 33) return
        val want = web.canGoBack()
        if (want && backCallback == null) {
            backCallback = OnBackInvokedCallback { if (web.canGoBack()) web.goBack() }.also {
                onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, it)
            }
        } else if (!want && backCallback != null) {
            onBackInvokedDispatcher.unregisterOnBackInvokedCallback(backCallback!!)
            backCallback = null
        }
    }

    @Deprecated("Below API 33 only; 33+ uses OnBackInvokedDispatcher (syncBack).")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else @Suppress("DEPRECATION") super.onBackPressed()
    }

    /* ---- the microphone and the file picker -------------------------------- */

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_MIC) return
        val req = micRequest ?: return
        micRequest = null
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) req.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
        else req.deny()
    }

    @Deprecated("The platform Activity has no ActivityResult API without androidx.activity.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_FILE) return
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
        fileCallback = null
    }

    private fun isKacey(uri: Uri?): Boolean = uri != null && TextUtils.equals(uri.host, Prefs.host(this))

    /* ---- downloads --------------------------------------------------------- */

    private fun download(url: String, agent: String?, disposition: String?) {
        val blob = url.startsWith("blob:")
        val uri = Uri.parse(url.removePrefix("blob:"))
        if (!isKacey(uri)) {
            if (!blob) try { startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: ActivityNotFoundException) { }
            return
        }
        if (blob) { web.evaluateJavascript("($BLOB_JS)(${JSONObject.quote(url)})", null); return }
        // "inline" is something to look at that the WebView cannot draw: a PDF. It opens when it is here.
        val open = disposition?.trimStart()?.startsWith("inline", ignoreCase = true) == true
        web.evaluateJavascript("window.kaceyDownloadName?kaceyDownloadName(${JSONObject.quote(url)}):''") { answer ->
            Downloads.fetch(this, url, agent, JSONTokener(answer ?: "\"\"").nextValue() as? String, open)
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) {
            runOnUiThread {
                val mic = PermissionRequest.RESOURCE_AUDIO_CAPTURE
                if (!isKacey(request.origin) || !request.resources.contains(mic)) { request.deny(); return@runOnUiThread }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(arrayOf(mic))
                } else {
                    micRequest?.deny()
                    micRequest = request
                    requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC)
                }
            }
        }

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            return try {
                @Suppress("DEPRECATION") startActivityForResult(params.createIntent(), REQ_FILE)
                true
            } catch (_: ActivityNotFoundException) {
                fileCallback = null
                false
            }
        }
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (isKacey(request.url)) return false
            try { startActivity(Intent(Intent.ACTION_VIEW, request.url)) } catch (_: ActivityNotFoundException) { }
            return true
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            syncBack()
        }

        override fun onPageFinished(view: WebView, url: String?) {
            if (isKacey(Uri.parse(url ?: ""))) view.evaluateJavascript("($NAMES_JS)()", null)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            followLook()
            // The base lets the page read the app's own fonts; there is no server to give it any.
            view.loadDataWithBaseURL("file:///android_res/", offlinePage(error.description?.toString() ?: ""), "text/html", "utf-8", null)
        }
    }

    /**
     * No Kacey (no Tailscale, kaceybody asleep): the red window with the
     * address and the error, what to check, and one button at the bottom, in
     * thumb's reach. The colours are those of the look in force (Look.kt).
     */
    private fun offlinePage(why: String): String {
        val url = Prefs.url(this)
        val esc = { s: String -> s.replace("&", "&amp;").replace("<", "&lt;").replace("\"", "&quot;").replace("'", "&#39;") }
        val c = { attr: Int -> Look.css(this, evening, attr) }
        return """<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kacey není k zastižení</title>
<style>
@font-face{font-family:"Instrument Sans";src:url("font/instrument_vf.ttf");font-weight:400 700}
@font-face{font-family:Handjet;src:url("font/handjet_vf.ttf");font-weight:100 900}
:root{color-scheme:dark;--bg:${c(R.attr.kBg)};--line:${c(R.attr.kLine)};--ink:${c(R.attr.kInk)};--ink3:${c(R.attr.kInk3)};--acc:${c(R.attr.kAcc)};--err:${c(R.attr.kErr)};--on-err:${c(R.attr.kOnErr)}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;padding:0 14px 16px;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font:13px/18px "Instrument Sans",system-ui,sans-serif}
header{flex:none;min-height:52px;display:flex;align-items:center;font-weight:500;font-size:12px}
header span{margin-left:auto;display:flex;align-items:center;gap:7px}
i{flex:none;width:8px;height:8px;background:var(--err)}
section{margin-top:28px;border:2px solid var(--err)}
h1{margin:0;padding:0 12px;background:var(--err);color:var(--on-err);font:600 19px/28px Handjet,sans-serif;text-transform:uppercase}
dl{margin:0;padding:12px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 20px;font-size:12px;line-height:17px}
dt{color:var(--ink3)}dd{margin:0;overflow-wrap:anywhere}
h2{margin:22px 0 2px;font-size:13px;font-weight:600}
ul{margin:0;padding:0;list-style:none}
li{min-height:40px;display:flex;align-items:center;gap:10px;border-bottom:1px solid var(--line)}
li i{background:none;border:1.5px solid var(--ink3)}
.gap{flex:1;min-height:24px}
button{flex:none;width:100%;min-height:48px;padding:0;border:0;border-radius:0;background:var(--ink);color:var(--acc);font:inherit;font-weight:600}
button:focus-visible{outline:3px solid var(--acc);outline-offset:-6px}
</style></head><body>
<header>${logoImg()}<span><i></i>nedostupná</span></header>
<section><h1>Kacey není k zastižení</h1>
<dl><dt>Adresa</dt><dd>${esc(url)}</dd><dt>Chyba</dt><dd>${esc(why.ifBlank { "neznámá" })}</dd></dl></section>
<h2>Zkontroluj</h2>
<ul><li><i></i>Tailscale v telefonu je zapnutý</li><li><i></i>kaceybody běží</li></ul>
<div class="gap"></div>
<button onclick="location.href='${esc(url)}/#main'">Zkusit znovu</button>
</body></html>"""
    }

    /** The same drawing as the launcher screen's, as a picture in the page. */
    private fun logoImg(): String {
        val m = resources.displayMetrics
        val w = (92 * m.density).toInt()
        val h = (20.6f * m.density).toInt()
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        ContextThemeWrapper(this, Look.style(evening)).getDrawable(R.drawable.logo)!!.apply { setBounds(0, 0, w, h); draw(Canvas(bmp)) }
        val png = ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        return "<img alt=\"Kacey\" width=\"92\" height=\"20.6\" src=\"data:image/png;base64,${Base64.encodeToString(png, Base64.NO_WRAP)}\">"
    }

    /** window.KaceyNative — what public/js/ui/share.js and theme.js look for. */
    private inner class Bridge {
        @JavascriptInterface fun takeShare(): String = ShareStore.take() ?: ""
        @JavascriptInterface fun isBubble(): Boolean = inBubble

        /** public/js/login.js, after the password was right: this phone's key for passing notifications on. */
        @JavascriptInterface fun setRelayKey(key: String) {
            Prefs.setRelayKey(this@WebHostActivity, key)
            AppLock.opened()
            CookieManager.getInstance().flush()
            Relay.flush(this@WebHostActivity)
            runOnUiThread { Tracker.check(this@WebHostActivity, force = true) }
        }

        /** BLOB_JS below: a file the page made itself, on its way to Downloads. */
        @JavascriptInterface fun saveFile(name: String, base64: String) = Downloads.keep(this@WebHostActivity, name, base64)

        /** public/js/ui/theme.js: the owner's choice and the place whose sun decides. */
        @JavascriptInterface fun setTheme(mode: String, lat: Double, lon: Double) {
            Prefs.setTheme(this@WebHostActivity, mode, lat, lon)
            runOnUiThread { followLook() }
        }
    }

    companion object {
        const val PAGE = "page"
        private const val REQ_MIC = 7
        private const val REQ_FILE = 8

        /* The download listener gets an address but not the link's download="…"
           name, and a blob: is often let go of right after the click. So the page
           remembers the names, and keeps such a blob for another ten seconds. */
        private const val NAMES_JS = """function(){
  if (window.kaceyDownloadName) return;
  var names = {}, note = function (a) { if (a && a.download && a.href) names[a.href] = a.download; };
  window.kaceyDownloadName = function (url) { return names[url] || ''; };
  document.addEventListener('click', function (ev) { note(ev.target.closest && ev.target.closest('a[download]')); }, true);
  HTMLAnchorElement.prototype.click = function () { note(this); return HTMLElement.prototype.click.call(this); };
  var revoke = URL.revokeObjectURL.bind(URL);
  URL.revokeObjectURL = function (url) { if (names[url]) setTimeout(revoke, 10000, url); else revoke(url); };
}"""
        private const val BLOB_JS = """function(url){
  var give = function (data) { KaceyNative.saveFile(kaceyDownloadName(url), data); };
  fetch(url).then(function (r) { return r.blob(); }).then(function (b) {
    var f = new FileReader();
    f.onload = function () { give(String(f.result).split(',')[1] || ''); };
    f.readAsDataURL(b);
  }).catch(function () { give(''); });
}"""
    }
}
