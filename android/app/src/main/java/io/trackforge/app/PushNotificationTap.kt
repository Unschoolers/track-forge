package io.trackforge.app

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import java.util.UUID
import java.util.concurrent.atomic.AtomicReference

/** Holds the latest tap until the WebView is ready to consume it. */
internal object PushNotificationTap {
    data class Target(val type: String, val targetId: String?, val recipientId: String?)

    private const val ACTION = "io.trackforge.app.NOTIFICATION_TAP"
    private const val ACTIVITY_ALIAS = "io.trackforge.app.NotificationTapActivity"
    private const val TYPE = "type"
    private const val TARGET_ID = "targetId"
    private const val RECIPIENT_ID = "recipientId"
    private val pending = AtomicReference<Target?>()

    private fun component(context: Context) = ComponentName(context, ACTIVITY_ALIAS)

    fun pendingIntent(context: Context, data: Map<String, String>): PendingIntent {
        val intent = Intent(ACTION)
            .setComponent(component(context))
            // Android ignores extras when comparing PendingIntents. Use an opaque identity per delivery.
            .setData(Uri.fromParts("trackforge-notification", UUID.randomUUID().toString(), null))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(TYPE, data[TYPE]?.takeUnless(String::isBlank) ?: "manual")
            .putExtra(TARGET_ID, data[TARGET_ID])
            .putExtra(RECIPIENT_ID, data[RECIPIENT_ID]?.takeUnless(String::isBlank))
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT)
    }

    @JvmStatic
    fun capture(context: Context, intent: Intent?): Boolean {
        // MainActivity is exported for track imports. Only the private alias carries push data.
        if (intent == null || intent.action != ACTION || intent.component != component(context)) return false
        val type = intent.getStringExtra(TYPE) ?: return false
        pending.set(Target(type, intent.getStringExtra(TARGET_ID), intent.getStringExtra(RECIPIENT_ID)))
        return true
    }

    fun consume(context: Context): Target? {
        val tap = pending.getAndSet(null) ?: return null
        val owner = PushConsent.read(context)?.owner ?: return null
        return tap.takeIf { it.recipientId == null || it.recipientId == owner }
    }

    fun clear() {
        pending.set(null)
    }
}
