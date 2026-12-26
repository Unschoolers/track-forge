package io.trackforge.app

import android.Manifest
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging

@CapacitorPlugin(name = "TrackForgePush", permissions = [
    Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS])
])
class TrackForgePushPlugin : Plugin() {
    private fun configured() = FirebaseApp.getApps(context).isNotEmpty()
    private fun permissionGranted() = NotificationManagerCompat.from(context).areNotificationsEnabled()

    private fun promptMarker() = java.io.File(context.noBackupFilesDir, "trackforge-push-prompted-v1")

    @PluginMethod
    fun consumeTap(call: PluginCall) {
        try {
            val tap = PushNotificationTap.consume(context)
            if (tap == null) {
                call.resolve()
                return
            }
            call.resolve(JSObject().apply {
                put("type", tap.type)
                put("targetId", tap.targetId)
                put("recipientId", tap.recipientId)
            })
        } catch (_: Exception) {
            call.reject("Could not open the event notification.")
        }
    }

    @PluginMethod
    fun markAutoPrompted(call: PluginCall) {
        try {
            val marker = promptMarker()
            check(marker.createNewFile() || marker.isFile)
            call.resolve()
        } catch (_: Exception) {
            call.reject("Could not save notification prompt preference.")
        }
    }

    @PluginMethod
    fun state(call: PluginCall) {
        try {
            val consent = PushConsent.read(context)
            val result = JSObject()
            result.put("available", configured())
            result.put("permitted", permissionGranted())
            result.put("autoPrompted", promptMarker().isFile)
            if (consent != null) {
                result.put("owner", consent.owner)
                result.put("token", consent.token)
            }
            call.resolve(result)
        } catch (_: Exception) {
            call.reject("Could not read notification preferences.")
        }
    }

    @PluginMethod
    fun requestNotificationPermission(call: PluginCall) {
        if (!configured()) {
            call.reject("Push messaging is not configured in this build.")
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !permissionGranted()) {
            requestPermissionForAlias("notifications", call, "notificationPermissionResult")
        } else {
            notificationPermissionResult(call)
        }
    }

    @PermissionCallback
    private fun notificationPermissionResult(call: PluginCall) {
        val result = JSObject()
        result.put("permitted", permissionGranted())
        call.resolve(result)
    }

    @PluginMethod
    fun getToken(call: PluginCall) {
        if (!configured() || !permissionGranted()) {
            call.reject("Push messaging is unavailable or permission is denied.")
            return
        }
        FirebaseMessaging.getInstance().token.addOnCompleteListener { result ->
            val token = if (result.isSuccessful) result.result else null
            if (token.isNullOrEmpty()) call.reject("Could not register this device for notifications.")
            else {
                val data = JSObject()
                data.put("token", token)
                call.resolve(data)
            }
        }
    }

    @PluginMethod
    fun activate(call: PluginCall) {
        val owner = call.getString("owner")
        val token = call.getString("token")
        if (!configured() || !permissionGranted() || owner.isNullOrBlank() || token.isNullOrBlank()) {
            call.reject("Cannot enable notifications on this device.")
            return
        }
        try {
            // Tokens are requested explicitly on consent and resume; keep SDK auto-init off.
            val marker = promptMarker()
            check(marker.createNewFile() || marker.isFile)
            PushConsent.write(context, PushConsent.Registration(owner, token))
            call.resolve()
        } catch (_: Exception) {
            call.reject("Could not save notification preferences.")
        }
    }

    @PluginMethod
    fun deactivate(call: PluginCall) {
        try {
            val previous = try {
                PushConsent.clear(context)
            } finally {
                // Public data messages are gated by the consent file, even offline.
                PushNotificationTap.clear()
                TrackForgePushService.cancelNotifications(context)
            }
            val result = JSObject()
            if (previous != null) {
                result.put("owner", previous.owner)
                result.put("token", previous.token)
            }
            call.resolve(result)
        } catch (_: Exception) {
            call.reject("Could not remove notification preferences.")
        }
    }
}
