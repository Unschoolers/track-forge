package io.trackforge.app

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Intent
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PushNotificationTapTest {
    private val context get() = RuntimeEnvironment.getApplication()

    @Before
    fun enableNotifications() {
        PushConsent.write(context, PushConsent.Registration("player-one", "device-token"))
    }

    @After
    fun clearNotifications() {
        PushNotificationTap.clear()
        PushConsent.clear(context)
    }

    @Test
    fun notificationsKeepIndependentPendingIntentsAndConsumeEachTapOnce() {
        val first = challenge("inbox:first")
        val second = challenge("inbox:second")

        assertNotEquals(first, second)
        assertTrue(first.isImmutable)
        assertTrue(PushNotificationTap.capture(context, shadowOf(first).savedIntent))
        assertEquals(PushNotificationTap.Target("challenge.received", "inbox:first", "player-one"), PushNotificationTap.consume(context))
        assertNull(PushNotificationTap.consume(context))

        assertTrue(PushNotificationTap.capture(context, shadowOf(second).savedIntent))
        assertEquals(PushNotificationTap.Target("challenge.received", "inbox:second", "player-one"), PushNotificationTap.consume(context))
        assertNull(PushNotificationTap.consume(context))
    }

    @Test
    fun notificationIntentResolvesToAPrivateAliasOfMainActivity() {
        val intent = shadowOf(challenge("inbox:first")).savedIntent
        val activity = requireNotNull(intent.resolveActivityInfo(context.packageManager, 0))

        assertFalse(activity.exported)
        assertEquals(MainActivity::class.java.name, activity.targetActivity)
    }

    @Test
    fun usesOnlyTheLatestTapAndFallsBackToManualForLegacyData() {
        val first = challenge("inbox:first")
        val legacy = PushNotificationTap.pendingIntent(context, mapOf("eventId" to "legacy"))

        assertTrue(PushNotificationTap.capture(context, shadowOf(first).savedIntent))
        assertTrue(PushNotificationTap.capture(context, shadowOf(legacy).savedIntent))
        assertEquals(PushNotificationTap.Target("manual", null, null), PushNotificationTap.consume(context))
        assertNull(PushNotificationTap.consume(context))
    }

    @Test
    fun publicActivityCannotSupplyNotificationTargets() {
        val intent = Intent(shadowOf(challenge("inbox:first")).savedIntent)
            .setComponent(ComponentName(context, MainActivity::class.java))

        assertFalse(PushNotificationTap.capture(context, intent))
        assertNull(PushNotificationTap.consume(context))
    }

    @Test
    fun dropsPrivateTapAfterAnAccountSwitchAndPublicTapAfterOptOut() {
        assertTrue(PushNotificationTap.capture(context, shadowOf(challenge("inbox:first")).savedIntent))
        PushConsent.write(context, PushConsent.Registration("player-two", "device-token"))
        assertNull(PushNotificationTap.consume(context))

        val publicTap = PushNotificationTap.pendingIntent(context, mapOf("type" to "cup.started"))
        assertTrue(PushNotificationTap.capture(context, shadowOf(publicTap).savedIntent))
        PushConsent.clear(context)
        assertNull(PushNotificationTap.consume(context))
    }

    private fun challenge(targetId: String): PendingIntent = PushNotificationTap.pendingIntent(context, mapOf(
        "eventId" to "event:$targetId",
        "type" to "challenge.received",
        "targetId" to targetId,
        "recipientId" to "player-one"
    ))
}
