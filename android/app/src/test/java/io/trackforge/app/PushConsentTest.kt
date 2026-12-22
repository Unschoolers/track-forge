package io.trackforge.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [35])
class PushConsentTest {
    @Test
    fun onlyExplicitConsentPermitsLocalDeliveryAndRevocationClearsIt() {
        val context = RuntimeEnvironment.getApplication()
        PushConsent.clear(context)
        var delivered = false
        PushConsent.whenEnabled(context) { delivered = true }
        assertFalse(delivered)
        val registration = PushConsent.Registration("player-one", "device-token")
        PushConsent.write(context, registration)
        assertEquals(registration, PushConsent.read(context))
        PushConsent.whenEnabled(context) { delivered = true }
        assertTrue(delivered)
        assertEquals(registration, PushConsent.clear(context))
        assertNull(PushConsent.read(context))
        delivered = false
        PushConsent.whenEnabled(context) { delivered = true }
        assertFalse(delivered)
    }
}
