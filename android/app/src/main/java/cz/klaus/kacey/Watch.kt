package cz.klaus.kacey

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject

/**
 * Hlídač zpráv on the phone: "dej vědět, až mi napíše Petr na Instagramu".
 *
 * The server (plugins/notifications/server/watch.js) checks every batch the relay sends; when a watched
 * person is in it, the answer to that same POST /api/notify carries
 * `alerts: [{ id, title, text }]`, and this posts one short notification with
 * a sound for each. Instagram itself can stay silent — this is the one buzz
 * the owner asked for. Its own channel, so the sound can be changed in
 * Android's settings without touching the bubble's.
 *
 * Kacey's own notifications are never relayed back (Relay.relayable), so a
 * ring cannot set off another.
 */
object Watch {
    const val CHANNEL = "kacey_watch"

    private fun createChannel(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) != null) return
        val ch = NotificationChannel(CHANNEL, "Hlídač zpráv", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Krátké pípnutí, když napíše někdo, koho Kacey hlídá."
            setSound(
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT).build(),
            )
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 120, 80, 120)
        }
        nm.createNotificationChannel(ch)
    }

    /** `answer` is the body of a 2xx /api/notify; nothing in it, nothing rings. */
    fun ring(ctx: Context, answer: String?) {
        val alerts = try { JSONObject(answer ?: return).optJSONArray("alerts") } catch (e: Exception) { null } ?: return
        if (alerts.length() == 0) return
        createChannel(ctx)
        val open = PendingIntent.getActivity(
            ctx, 2, Intent(ctx, KaceyActivity::class.java).setAction(Intent.ACTION_VIEW),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        for (i in 0 until alerts.length()) {
            val a = alerts.optJSONObject(i) ?: continue
            val n = NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat)
                .setColor(ctx.getColor(R.color.icon))
                .setContentTitle(a.optString("title", "Nová zpráva"))
                .setContentText(a.optString("text", ""))
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(open)
                .setAutoCancel(true)
                .setTimeoutAfter(30 * 60_000L)
                .build()
            try {
                NotificationManagerCompat.from(ctx).notify(a.optString("id").hashCode(), n)
            } catch (_: SecurityException) {
                // POST_NOTIFICATIONS not granted; MainActivity asks for it.
            }
        }
    }
}
