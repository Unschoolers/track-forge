package io.trackforge.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/** Only data messages are used: Android must not display messages behind our opt-in gate. */
class TrackForgePushService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val title = message.data["title"]?.trim()?.take(100)
        val body = message.data["body"]?.trim()?.take(1000)
        val eventId = message.data["eventId"]
        val recipientId = message.data["recipientId"]
        if (title.isNullOrBlank() || body.isNullOrBlank() || eventId.isNullOrBlank() || eventId.length > 256) return
        try {
            PushConsent.whenEnabled(this) {
                val consent = PushConsent.read(this)
                if (recipientId.isNullOrBlank() || consent?.owner == recipientId) {
                    if (NotificationManagerCompat.from(this).areNotificationsEnabled()) showNotification(eventId, title, body)
                }
            }
        } catch (_: Exception) {
            // Do not expose tokens, event payloads or account identity in native logs.
            Log.w("TrackForgePush", "Could not display the event notification.")
        }
    }

    private fun showNotification(eventId: String, title: String, body: String) {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "Game events", NotificationManager.IMPORTANCE_DEFAULT))
        }
        val intent = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val open = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_event_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(open)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .build()
        manager.notify(eventId, EVENT_NOTIFICATION_ID, notification)
    }

    companion object {
        private const val CHANNEL = "trackforge_game_events"
        private const val EVENT_NOTIFICATION_ID = 2101

        fun cancelNotifications(context: Context) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            for (notification in manager.activeNotifications) {
                if (notification.id == EVENT_NOTIFICATION_ID) manager.cancel(notification.tag, notification.id)
            }
        }
    }
}
