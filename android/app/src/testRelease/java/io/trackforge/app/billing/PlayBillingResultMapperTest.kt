package io.trackforge.app.billing

import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.Purchase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE)
class PlayBillingResultMapperTest {
    private val accountId = "0123456789abcdef".repeat(4)

    @Test
    fun mapsCancellationAndAlreadyOwnedForCheckoutRecovery() {
        assertEquals("cancelled", PlayBillingResultMapper.errorCode(BillingResponseCode.USER_CANCELED))
        assertEquals("already_owned", PlayBillingResultMapper.errorCode(BillingResponseCode.ITEM_ALREADY_OWNED))
        assertEquals("disconnected", PlayBillingResultMapper.errorCode(BillingResponseCode.SERVICE_DISCONNECTED))
        assertEquals("not_available", PlayBillingResultMapper.errorCode(BillingResponseCode.BILLING_UNAVAILABLE))
        assertEquals("product_unavailable", PlayBillingResultMapper.errorCode(BillingResponseCode.ITEM_UNAVAILABLE))
        assertEquals("unknown", PlayBillingResultMapper.errorCode(BillingResponseCode.ERROR))
    }

    @Test
    fun mapsPlayPurchaseStates() {
        assertEquals("purchased", PlayBillingResultMapper.purchaseState(Purchase.PurchaseState.PURCHASED))
        assertEquals("pending", PlayBillingResultMapper.purchaseState(Purchase.PurchaseState.PENDING))
        assertNull(PlayBillingResultMapper.purchaseState(Purchase.PurchaseState.UNSPECIFIED_STATE))
    }

    @Test
    fun validatesTheObfuscatedAccountId() {
        assertTrue(PlayBillingResultMapper.isAccountId(accountId))
        assertFalse(PlayBillingResultMapper.isAccountId(accountId.dropLast(1)))
        assertFalse(PlayBillingResultMapper.isAccountId("g" + accountId.drop(1)))
        assertFalse(PlayBillingResultMapper.isAccountId(" " + accountId))
    }

    @Test
    fun returnsTheTokenStateAndAccountForAOneTimePurchase() {
        val purchase = Purchase("""
            {
                "products": [{"productId": "coin_pack", "quantity": 1}],
                "purchaseToken": "purchase-token",
                "purchaseState": 4,
                "acknowledged": false,
                "obfuscatedAccountId": "$accountId"
            }
        """.trimIndent(), "")

        assertEquals(
            PlayBillingResult("coin_pack", "purchase-token", "pending", false, accountId),
            PlayBillingResultMapper.normalize(purchase)
        )
    }

    @Test
    fun rejectsMultiQuantityAndMultiProductTokens() {
        val multiQuantity = Purchase("""
            {"products": [{"productId": "coin_pack", "quantity": 2}], "purchaseToken": "token"}
        """.trimIndent(), "")
        val multiProduct = Purchase("""
            {"productIds": ["coin_pack", "premium_pass"], "purchaseToken": "token"}
        """.trimIndent(), "")

        assertNull(PlayBillingResultMapper.normalize(multiQuantity))
        assertNull(PlayBillingResultMapper.normalize(multiProduct))
    }
}
