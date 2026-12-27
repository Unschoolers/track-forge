package io.trackforge.app.billing

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams

internal typealias BillingCallback<T> = (Result<T>) -> Unit

internal class PlayBillingFailure(val code: String, message: String) : Exception(message)

internal data class PlayBillingProduct(val productId: String, val price: String)

internal class GooglePlayBillingGateway(context: Context) {
    private class ActivePurchase(
        val productId: String,
        val accountId: String,
        val complete: BillingCallback<PlayBillingResult>
    ) {
        var launched = false
    }

    private data class BuyOption(
        val product: ProductDetails,
        val offer: ProductDetails.OneTimePurchaseOfferDetails
    )

    // Capacitor invokes the bridge methods off the UI thread. Keep the client
    // lifecycle and purchase state on the main thread alongside launchBillingFlow.
    private val main = Handler(Looper.getMainLooper())
    private val billingClient = BillingClient.newBuilder(context.applicationContext)
        .setListener(::onPurchasesUpdated)
        .enablePendingPurchases(
            PendingPurchasesParams.newBuilder().enableOneTimeProducts().build()
        )
        .enableAutoServiceReconnection()
        .build()
    private var activePurchase: ActivePurchase? = null
    private var connecting: MutableList<BillingCallback<Unit>>? = null
    private var connectedOnce = false
    private var closed = false

    fun listProducts(productIds: List<String>, callback: BillingCallback<List<PlayBillingProduct>>) {
        if (productIds.isEmpty()) {
            callback(Result.success(emptyList()))
            return
        }
        queryBuyOptions(productIds) { result ->
            callback(result.map { options ->
                options.map { PlayBillingProduct(it.product.productId, it.offer.formattedPrice) }
            })
        }
    }

    fun listPurchases(callback: BillingCallback<List<PlayBillingResult>>) =
        withReady(callback) {
            val params = QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.INAPP)
                .build()
            billingClient.queryPurchasesAsync(params) { result, purchases ->
                completeQuery(result, callback) {
                    purchases.mapNotNull(PlayBillingResultMapper::normalize)
                }
            }
        }

    fun purchase(
        activity: Activity?,
        productId: String,
        accountId: String,
        callback: BillingCallback<PlayBillingResult>
    ) = onMain {
        if (activePurchase != null) {
            callback(Result.failure(PlayBillingFailure(
                "purchase_in_flight", "Another Google Play purchase is already active."
            )))
            return@onMain
        }
        val purchase = ActivePurchase(productId, accountId, callback)
        activePurchase = purchase
        queryBuyOptions(listOf(productId)) { result ->
            result.fold(
                onSuccess = { launchPurchase(activity, purchase, it.firstOrNull()) },
                onFailure = { finishPurchase(purchase, Result.failure(it)) }
            )
        }
    }

    private fun launchPurchase(activity: Activity?, purchase: ActivePurchase, option: BuyOption?) {
        if (activePurchase !== purchase) return
        if (option == null || option.product.productId != purchase.productId) {
            finishPurchase(purchase, Result.failure(PlayBillingFailure(
                "product_unavailable", "The Google Play product is unavailable."
            )))
            return
        }
        if (activity == null || activity.isFinishing || activity.isDestroyed) {
            finishPurchase(purchase, Result.failure(disconnected()))
            return
        }
        val product = BillingFlowParams.ProductDetailsParams.newBuilder()
            .setProductDetails(option.product)
        option.offer.offerToken?.let(product::setOfferToken)
        val flow = BillingFlowParams.newBuilder()
            .setProductDetailsParamsList(listOf(product.build()))
            .setObfuscatedAccountId(purchase.accountId)
            .build()
        purchase.launched = true
        val result = billingClient.launchBillingFlow(activity, flow)
        if (result.responseCode != BillingResponseCode.OK) {
            finishPurchase(purchase, Result.failure(billingFailure(result)))
        }
    }

    private fun onPurchasesUpdated(result: BillingResult, purchases: List<Purchase>?) = onMain {
        val current = activePurchase?.takeIf { it.launched } ?: return@onMain
        if (result.responseCode != BillingResponseCode.OK) {
            finishPurchase(current, Result.failure(billingFailure(result)))
            return@onMain
        }
        if (purchases.isNullOrEmpty()) {
            finishPurchase(current, Result.failure(invalidPurchase()))
            return@onMain
        }

        // This listener may also deliver older pending purchases that completed.
        // Those purchases are recovered through listPurchases.
        val matching = purchases.firstOrNull { belongsToCheckout(it, current) } ?: return@onMain
        val purchase = PlayBillingResultMapper.normalize(matching)
        finishPurchase(current, purchase?.let { Result.success(it) } ?: Result.failure(invalidPurchase()))
    }

    private fun belongsToCheckout(purchase: Purchase, current: ActivePurchase): Boolean =
        purchase.accountIdentifiers?.obfuscatedAccountId == current.accountId &&
            purchase.productsList.any { it.productId == current.productId }

    private fun finishPurchase(purchase: ActivePurchase, result: Result<PlayBillingResult>) {
        if (activePurchase !== purchase) return
        activePurchase = null
        purchase.complete(result)
    }

    private fun queryBuyOptions(productIds: List<String>, callback: BillingCallback<List<BuyOption>>) =
        withReady(callback) {
            val products = productIds.map {
                QueryProductDetailsParams.Product.newBuilder()
                    .setProductId(it)
                    .setProductType(BillingClient.ProductType.INAPP)
                    .build()
            }
            val params = QueryProductDetailsParams.newBuilder().setProductList(products).build()
            billingClient.queryProductDetailsAsync(params) { result, query ->
                completeQuery(result, callback) {
                    query.productDetailsList.mapNotNull(::buyOption)
                }
            }
        }

    private fun buyOption(product: ProductDetails): BuyOption? {
        val offer = product.oneTimePurchaseOfferDetailsList?.firstOrNull {
            it.offerId == null && it.rentalDetails == null && it.preorderDetails == null
        } ?: return null
        return BuyOption(product, offer)
    }

    private fun <T> completeQuery(result: BillingResult, callback: BillingCallback<T>, value: () -> T) =
        onMain {
            callback(when {
                closed -> Result.failure(disconnected())
                result.responseCode != BillingResponseCode.OK -> Result.failure(billingFailure(result))
                else -> Result.success(value())
            })
        }

    private fun <T> withReady(callback: BillingCallback<T>, action: () -> Unit) = onMain {
        if (closed) {
            callback(Result.failure(disconnected()))
            return@onMain
        }
        if (connectedOnce) {
            // Automatic service reconnection takes over after the initial setup.
            action()
            return@onMain
        }
        val onReady: BillingCallback<Unit> = { result ->
            result.fold(onSuccess = { action() }, onFailure = { callback(Result.failure(it)) })
        }
        val pending = connecting
        if (pending != null) {
            pending.add(onReady)
            return@onMain
        }
        startConnection(mutableListOf(onReady))
    }

    private fun startConnection(waiters: MutableList<BillingCallback<Unit>>) {
        connecting = waiters
        billingClient.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(result: BillingResult) = onMain {
                if (connecting !== waiters) return@onMain
                if (result.responseCode == BillingResponseCode.OK) {
                    connectedOnce = true
                    finishConnection(Result.success(Unit))
                } else {
                    finishConnection(Result.failure(billingFailure(result)))
                }
            }

            override fun onBillingServiceDisconnected() = onMain {
                if (connecting === waiters) finishConnection(Result.failure(disconnected()))
            }
        })
    }

    private fun finishConnection(result: Result<Unit>) {
        val waiters = connecting
        connecting = null
        waiters?.forEach { it(result) }
    }

    fun close() = onMain {
        closed = true
        finishConnection(Result.failure(disconnected()))
        activePurchase?.let { finishPurchase(it, Result.failure(disconnected())) }
        billingClient.endConnection()
    }

    private fun onMain(action: () -> Unit) {
        if (Looper.myLooper() == main.looper) {
            action()
        } else {
            main.post { action() }
        }
    }

    private fun billingFailure(result: BillingResult) = PlayBillingFailure(
        PlayBillingResultMapper.errorCode(result.responseCode), "Google Play Billing could not complete the request."
    )

    private fun disconnected() = PlayBillingFailure("disconnected", "Google Play Billing is disconnected.")

    private fun invalidPurchase() = PlayBillingFailure("unknown", "Google Play returned an invalid purchase.")
}
