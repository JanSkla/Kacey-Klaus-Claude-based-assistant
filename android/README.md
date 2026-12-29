# Kacey for Android

A floating bubble that opens Kacey over any app, like a Messenger chat head,
and **Share → Kacey** for screenshots. Built for the owner's Nothing Phone (3a),
Android 15, and works on any Android 11+ phone.

The app is a thin shell. Kacey herself is the same page as on the desktop and
the kiosk, served by kaceybody, shown in a WebView. So there is nothing to
update here when Kacey changes; only the shell's own features live in this
folder.

| Piece | File | What it does |
|---|---|---|
| Bubble | `Bubble.kt` | Android's Bubbles API: a conversation shortcut plus a notification with BubbleMetadata. The system draws the bubble, lets you drag it, and dismisses it at the bottom. |
| The page | `WebHostActivity.kt` | WebView with the microphone (server Whisper STT, since a WebView has no SpeechRecognition), the paperclip's file picker, back, an offline page, and `window.KaceyNative`. It only ever loads Kacey's origin. |
| Downloads | `Downloads.kt` | Stáhnout anywhere in the page (Úložiště, Galerie, a plugin's export, the journal's export) saves into the phone's Downloads folder, with a notification that opens the file. A PDF opens by itself. A WebView does none of this on its own. |
| Look | `Look.kt`, `Sun.kt` | Day or evening for the app's own screens. The page hands over the choice (Podle času / Den / Večer) and the place through `KaceyNative.setTheme`; the sun is the same sum as `public/js/core/sun.js`. Colours in `res/values/colors.xml`, the same as the page's. |
| Bubble window | `BubbleActivity` in `Activities.kt` | The page inside the bubble. |
| Full screen | `KaceyActivity` | The page full screen. A share goes here if bubbles are off. |
| Share | `ShareActivity`, `ShareStore.kt` | Takes images and text from the share sheet, shrinks each image to 1568 px PNG, and opens the bubble. The page picks the share up with `KaceyNative.takeShare()` ([public/js/ui/share.js](../public/js/ui/share.js)), puts it in the composer, and waits for your optional note. |
| Tile | `BubbleTileService` | The "Kacey bublina" Quick Settings tile brings back a bubble you dismissed. |
| Boot | `BootReceiver` | Brings the bubble back after a reboot or an update, if it was on, and the location service. |
| Notifications | `NotificationRelay.kt` | Copies every notification the phone shows to Kacey (`POST /api/notify`), one item per message for messaging apps. Queues to a file while kaceybody is out of reach. Never dismisses anything. |
| Location | `LocationService.kt`, `Tracker.kt`, `LocationRules.kt` | While tracking is on in Kacey: reads the position in the background and sends it (`POST /api/location`), and rings the alerts that come back ("Za 10 min vyraz."). Queues to a file like the notifications. The rules (when to read, what to send) are plain Kotlin without Android. |

## Requirements

- **Tailscale on the phone**, signed in to the same tailnet as kaceybody.
- **`tailscale serve --bg 8082` on kaceybody.** The WebView only grants the
  microphone on https, and this gives a real certificate. The app's default
  address is `https://kaceybody.tail87ce53.ts.net`; change it on the app's
  screen if yours differs.

## Build

The build uses Android Studio's bundled JDK and the SDK in `%LOCALAPPDATA%\Android\Sdk`.
`local.properties` (not committed) points at the SDK:

```
sdk.dir=C\:\\Users\\<you>\\AppData\\Local\\Android\\Sdk
```

```bash
cd android
JAVA_HOME="/c/Program Files/Android/Android Studio/jbr" ./gradlew assembleDebug
```

The APK is written to `app/build/outputs/apk/debug/app-debug.apk`.
`./gradlew testDebugUnitTest` checks the sunrise and sunset against the page's, the names
downloads are saved under, and when the position is read and sent.

## Install

With the phone plugged in and USB debugging on (Settings → System → Developer options):

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Without a cable, copy the APK to the phone and open it. Android asks once to
allow installs from that app.

## First run

1. Open **Kacey**. Under **Stav**, tap **Povolit** at Oznámení and at Mikrofon.
2. At **Bubliny v systému** tap **Nastavit** and choose **Všechny konverzace mohou
   vytvářet bubliny** (All conversations can bubble). If you choose
   "Selected", switch on the Kacey conversation instead.
3. Tap **Zobrazit bublinu**. Kacey's star floats over everything; tap it to
   open Kacey, and tap it again or swipe back to fold it away.
4. If Kacey is to follow where you are, tap **Povolit** at **Poloha** (below, "Location").
5. Optional: add the **Kacey bublina** tile to Quick Settings.

**Nothing OS battery optimisation** can end the bubble's process in the
background. The bubble itself stays, and the page reloads when you open it.
If that gets annoying, set Kacey to "Unrestricted" in Settings → Apps → Kacey
→ Battery.

## Signing in and the fingerprint

When Kacey has a password (README of the repo, "Signing in"), the first opening asks for it. From then on the
app asks for a fingerprint, or the phone's own PIN, each time it is opened after more than a minute away. This
holds for the full window and the bubble (`AppLock.kt`). A phone without a screen lock does not ask.

At the sign-in the app also gets a key that can only pass notifications on, so they keep coming while the app
is locked. If the row **Čtení oznámení** says **přihlas se v Kacey**, open Kacey and sign in; nothing waiting is lost.
A lost phone is signed out in Nastavení → Přihlášení on another device. Uninstalling the app or clearing its data
signs it out too. The app's data is left out of Android's cloud backup.

## Sending a screenshot

Take a screenshot, tap **Share**, pick **Kacey**. The bubble opens with the
image attached and the cursor in the message field. Write something like
"přidej do kalendáře s otazníkem", or just send it. With no text, Kacey
describes what she sees and offers to add it. An event she adds "with a
question mark" shows in the calendar with a dotted outline until you confirm
it.

Each window (the bubble, full screen, the desktop) has its own conversation
with Kacey, as each browser tab does. Memory and the calendar are shared.

## Notifications

Kacey gets a copy of every notification the phone shows: all apps on her
notifications page, and Instagram's DMs in a window of their own. That way
Instagram doesn't have to buzz, and you don't have to open it.

**Why this is safe for the Instagram account.** The relay is a notification
listener, the same mechanism a smartwatch uses. Instagram's own app receives
its notifications as usual, and Kacey only reads the phone's notification
shade. Nothing logs into the account and nothing talks to Instagram's servers.
Beeper was flagged for automation because its bridge *logged in* from its own
servers. This never does.

**Switching it on**

1. On the launcher screen, the **Čtení oznámení** row → **Povolit**, and switch
   Kacey on.
   - If Android greys the switch out with *Restricted setting*, the app was
     installed from a file. Open Settings → Apps → Kacey → ⋮ → **Allow
     restricted settings**, then try again. An `adb install` doesn't have this
     problem.
2. The row reads **posílá do Kacey** when everything is working. If it reads
   **čeká N**, kaceybody is out of reach (Tailscale off?). The queue is sent
   when it's back, or straight away with **Odeslat**.

**Instagram without the buzz.** An app whose notifications are *off* in
Android posts nothing, so there would be nothing for Kacey to read. Instead:

1. In Instagram: Settings → Notifications → **Messages** on. Switch off
   everything you don't want (likes, reels, suggestions).
2. In Android: Settings → Apps → Instagram → Notifications. Set the message
   categories to **Silent** and switch off showing them on the lock screen.
   Switch the other categories off.

The DMs then arrive quietly in the shade, and Kacey has them. Reading a
notification preview doesn't mark the message as seen.

**What gets through.** Ongoing notifications (music, navigation, downloads)
and group summaries are skipped. Photos arrive as "[obrázek]", and long
messages only as far as the notification shows them. Android 15 already hides
one-time codes from listeners. Kacey also keeps any that get through, and
anything an app marks secret, away from the model.

## Location

Kacey's Lokace a přesuny ([plugins/location](../plugins/location/README.md)) needs to know when you leave and arrive.
Nothing is read until tracking is switched on in Kacey **and** the phone allows it.

**Switching it on**

1. On the launcher screen, **Poloha** → **Povolit** → keep **Přesná**, choose **Při používání aplikace**.
2. **Povolit** once more. Android opens its own page: choose **Povolit vždy**.
3. Switch tracking on in Kacey. The app asks when you open or leave it, otherwise every three hours.
4. The row reads **posílá do Kacey · naposledy 14:05**. A quiet notification "Kacey sleduje polohu" stays in the shade;
   Android demands one.

**When it reads.** The server believes a departure or an arrival after two readings in a row.

| | How | Sent |
|---|---|---|
| Lying still | the motion sensor (no GPS), and a coarse reading every 5 minutes; every 2 on a phone without the sensor | every 30 minutes |
| Something moved | Wi-Fi and cells every 45 s, for about 3 minutes; the GPS only when they do not help | all |
| On the way | a precise one every minute, the second one about 35 s after the first new place | all |

With **Přesnost polohy** (Google's Wi-Fi and cell positions) off, every reading is the GPS and there are fewer of them. Leave it on.

**What it keeps.** The positions waiting to be sent, 1000 at most, in the app's own storage; they are deleted when Kacey
says tracking is off, or when the server's address changes. Never in the log.

**Alerts** come only in answers. At the time the server expects the next one, an exact alarm (`USE_EXACT_ALARM`, meant for
calendars) sends a report, in Doze too. Offline, an alert waits until the phone is back; after an hour the server drops it.

**If the row stops at an old time:** Settings → Apps → Kacey → Battery → **Unrestricted**. After **Force stop** nothing
runs until you open the app. Battery saver can stop the GPS while the screen is off.

## Versions

- **1.4** (2026-12-29): the position in the background, the row Poloha, location alerts.
- **1.3** (2026-12-29): the sign-in and the fingerprint.
- **1.2** (2026-12-27): downloads.
- **1.1** (2026-12-23): the Signál look.
