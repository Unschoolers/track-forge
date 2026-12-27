package io.trackforge.app.billing

import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.Purchase

internal data class PlayBillingResult(
    val productId: String,
    val purchaseToken: String,
    val state: String,
    val acknowledged: Boolean,
    val accountId: String?
)

internal object PlayBillingResultMapper {
    private val accountIdPattern = Regex("[0-9a-fA-F]{64}")

    fun isAccountId(value: String): Boolean = accountIdPattern.matches(value)

    fun errorCode(responseCode: Int): String = when (responseCode) {
        BillingResponseCode.USER_CANCELED -> "cancelled"
        BillingResponseCode.ITEM_ALREADY_OWNED -> "already_owned"
        BillingResponseCode.SERVICE_DISCONNECTED -> "disconnected"
        BillingResponseCode.BILLING_UNAVAILABLE -> "not_available"
        BillingResponseCode.ITEM_UNAVAILABLE -> "product_unavailable"
        else -> "unknown"
    }

    fun purchaseState(purchaseState: Int): String? = when (purchaseState) {
        Purchase.PurchaseState.PURCHASED -> "purchased"
        Purchase.PurchaseState.PENDING -> "pending"
        else -> null
    }

    fun normalize(purchase: Purchase): PlayBillingResult? {
        val product = purchase.productsList.singleOrNull() ?: return null
        val state = purchaseState(purchase.purchaseState) ?: return null
        if (product.quantity != 1 || product.productId.isBlank() || purchase.purchaseToken.isBlank()) {
            return null
        }
        return PlayBillingResult(
            product.productId,
            purchase.purchaseToken,
            state,
            purchase.isAcknowledged,
            purchase.accountIdentifiers?.obfuscatedAccountId?.takeIf(::isAccountId)
        )
    }
}
