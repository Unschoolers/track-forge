package io.trackforge.app.billing

import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "TrackForgeBilling")
class TrackForgeBillingPlugin : Plugin() {
    private lateinit var gateway: GooglePlayBillingGateway

    override fun load() {
        gateway = GooglePlayBillingGateway(context)
    }

    @PluginMethod
    fun listProducts(call: PluginCall) {
        val productIds = readProductIds(call)
        if (productIds == null) {
            call.reject("Google Play product IDs must be non-empty strings.", "product_unavailable")
            return
        }
        gateway.listProducts(productIds, callback(call) { products ->
            JSObject().put("products", JSArray(products.map {
                JSObject().put("productId", it.productId).put("price", it.price)
            }))
        })
    }

    @PluginMethod
    fun listPurchases(call: PluginCall) {
        gateway.listPurchases(callback(call) { purchases ->
            JSObject().put("purchases", JSArray(purchases.map(::encodePurchase)))
        })
    }

    @PluginMethod
    fun purchase(call: PluginCall) {
        val productId = call.getString("productId")
        if (productId.isNullOrBlank()) {
            call.reject("A Google Play product ID is required.", "product_unavailable")
            return
        }
        val accountId = call.getString("accountId")
        if (accountId == null || !PlayBillingResultMapper.isAccountId(accountId)) {
            call.reject("A valid Google Play billing account ID is required.", "invalid_account")
            return
        }
        gateway.purchase(activity, productId, accountId, callback(call) {
            JSObject().put("purchase", encodePurchase(it))
        })
    }

    override fun handleOnDestroy() {
        if (::gateway.isInitialized) gateway.close()
        super.handleOnDestroy()
    }

    private fun readProductIds(call: PluginCall): List<String>? {
        val ids = call.getArray("productIds") ?: return null
        return (0 until ids.length()).map { index ->
            val id = ids.opt(index) as? String ?: return null
            if (id.isBlank()) return null
            id
        }.distinct()
    }

    private fun encodePurchase(purchase: PlayBillingResult) = JSObject()
        .put("productId", purchase.productId)
        .put("purchaseToken", purchase.purchaseToken)
        .put("state", purchase.state)
        .put("acknowledged", purchase.acknowledged)
        .apply { purchase.accountId?.let { put("accountId", it) } }

    private fun <T> callback(call: PluginCall, encode: (T) -> JSObject): BillingCallback<T> =
        { result ->
            result.fold(
                onSuccess = { call.resolve(encode(it)) },
                onFailure = { error ->
                    val code = (error as? PlayBillingFailure)?.code ?: "unknown"
                    call.reject(error.message ?: "Google Play Billing failed.", code)
                }
            )
        }
}
