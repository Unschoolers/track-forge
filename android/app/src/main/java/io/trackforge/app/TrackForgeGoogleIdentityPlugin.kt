package io.trackforge.app

import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.NoCredentialException
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import android.util.Log
import android.util.AtomicFile
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.io.FileNotFoundException
import java.io.RandomAccessFile
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

@CapacitorPlugin(name = "TrackForgeGoogleIdentity")
class TrackForgeGoogleIdentityPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var credentialManager: CredentialManager
    companion object {
        private const val TAG = "TrackForgeGoogleIdentity"
        private const val GUEST_SLOT = "trackforge-guest-recovery-v1"
        private val guestLock = Any()
    }

    override fun load() {
        credentialManager = CredentialManager.create(context)
    }

    @PluginMethod
    fun requestCredential(call: PluginCall) {
        val clientId = context.getString(R.string.trackforge_google_web_client_id).trim()
        Log.i(TAG, "requestCredential called; clientId present=${clientId.isNotEmpty()}")
        if (clientId.isEmpty()) {
            Log.w(TAG, "Google identity not configured (empty clientId)")
            call.reject("Google identity is not configured.", "identity_not_configured")
            return
        }
        val option = if (call.getString("mode", "interactive") == "automatic") {
            Log.i(TAG, "request mode=automatic")
            GetGoogleIdOption.Builder()
                .setFilterByAuthorizedAccounts(true)
                .setAutoSelectEnabled(true)
                .setServerClientId(clientId)
                .build()
        } else {
            Log.i(TAG, "request mode=interactive")
            GetSignInWithGoogleOption.Builder(clientId).build()
        }
        val request = GetCredentialRequest.Builder()
            .addCredentialOption(option)
            .build()

        scope.launch {
            try {
                Log.i(TAG, "calling credentialManager.getCredential()")
                val result = credentialManager.getCredential(activity, request)
                Log.i(TAG, "credentialManager.getCredential() returned")
                val credential = result.credential
                if (
                    credential !is CustomCredential
                    || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
                ) {
                    Log.w(TAG, "unsupported credential type: ${credential.type}")
                    call.reject("Google returned an unsupported credential.", "invalid_credential")
                    return@launch
                }
                val google = GoogleIdTokenCredential.createFrom(credential.data)
                Log.i(TAG, "received idToken present=${!google.idToken.isNullOrEmpty()}")
                call.resolve(
                    JSObject()
                        .put("idToken", google.idToken)
                        .put("displayName", google.displayName?.toString())
                        .put("photoUrl", google.profilePictureUri?.toString())
                )
            } catch (error: GetCredentialCancellationException) {
                Log.i(TAG, "sign-in cancelled: ${error.message}")
                call.reject("Google sign-in was cancelled.", "cancelled", error)
            } catch (error: NoCredentialException) {
                Log.i(TAG, "no credential available: ${error.message}")
                call.reject("No Google credential is available.", "no_credential", error)
            } catch (error: GoogleIdTokenParsingException) {
                Log.e(TAG, "malformed credential", error)
                call.reject("Google returned a malformed credential.", "invalid_credential", error)
            } catch (error: Exception) {
                Log.e(TAG, "identity unavailable", error)
                call.reject("Google identity is unavailable.", "identity_unavailable", error)
            }
        }
    }

    @PluginMethod
    fun clearCredentialState(call: PluginCall) {
        scope.launch {
            try {
                credentialManager.clearCredentialState(ClearCredentialStateRequest())
                call.resolve()
            } catch (error: Exception) {
                call.reject("Could not clear Google credential state.", "identity_unavailable", error)
            }
        }
    }

    // Refresh credentials never enter WebView storage or Android backup. The
    // Keystore key is non-exportable and the encrypted file is atomically replaced.
    private fun sessionFile() = AtomicFile(File(context.noBackupFilesDir, "trackforge-session-v1"))
    private fun sessionKey(alias: String = "trackforge-session-v1"): SecretKey {
        val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = keys.getKey(alias, null)
        if (existing is SecretKey) return existing
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build())
        }.generateKey()
    }

    @PluginMethod
    @Synchronized
    fun readSession(call: PluginCall) {
        try {
            val bytes = try { sessionFile().readFully() } catch (_: FileNotFoundException) {
                call.resolve(JSObject())
                return
            }
            require(bytes.size in 29..8192)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, sessionKey(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
            val data = cipher.doFinal(bytes.copyOfRange(12, bytes.size)).toString(Charsets.UTF_8)
            call.resolve(JSObject().put("data", data))
        } catch (error: Exception) {
            call.reject("Could not read the secure device session.", "session_storage_error")
        }
    }

    @PluginMethod
    @Synchronized
    fun writeSession(call: PluginCall) {
        val data = call.getString("data")
        if (data == null || data.length > 4096) {
            call.reject("Invalid device session.", "session_storage_error")
            return
        }
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, sessionKey())
            require(cipher.iv.size == 12)
            val bytes = cipher.iv + cipher.doFinal(data.toByteArray(Charsets.UTF_8))
            val file = sessionFile()
            val stream = file.startWrite()
            try {
                stream.write(bytes)
                file.finishWrite(stream)
            } catch (error: Exception) {
                file.failWrite(stream)
                throw error
            }
            call.resolve()
        } catch (error: Exception) {
            call.reject("Could not save the secure device session.", "session_storage_error")
        }
    }

    @PluginMethod
    @Synchronized
    fun clearSession(call: PluginCall) {
        try {
            val file = sessionFile()
            file.delete()
            if (file.baseFile.exists()) throw IllegalStateException("Session file remains")
            call.resolve()
        } catch (error: Exception) {
            call.reject("Could not remove the secure device session.", "session_storage_error")
        }
    }

    private fun guestFile() = AtomicFile(File(context.noBackupFilesDir, GUEST_SLOT))

    // File locking serializes all app processes; the monitor also serializes
    // competing calls in one process, where overlapping file locks throw.
    private fun <T> withGuestLock(action: () -> T): T = synchronized(guestLock) {
        RandomAccessFile(File(context.noBackupFilesDir, "$GUEST_SLOT.lock"), "rw").use { lockFile ->
            lockFile.channel.lock().use { action() }
        }
    }

    private fun readGuestBytes(): ByteArray? = try {
        guestFile().readFully()
    } catch (error: FileNotFoundException) {
        val file = guestFile().baseFile
        if (file.exists() || File(file.path + ".bak").exists()) throw error
        null
    }

    private fun readGuestData(): String? {
        val bytes = readGuestBytes() ?: return null
        require(bytes.size in 29..8192)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, sessionKey(GUEST_SLOT), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        return cipher.doFinal(bytes.copyOfRange(12, bytes.size)).toString(Charsets.UTF_8)
    }

    @PluginMethod
    fun readGuestRecovery(call: PluginCall) {
        try {
            val data = withGuestLock { readGuestData() }
            call.resolve(if (data == null) JSObject() else JSObject().put("data", data))
        } catch (error: Exception) {
            call.reject("Could not read the guest recovery credential.", "guest_storage_error")
        }
    }

    @PluginMethod
    fun createGuestRecovery(call: PluginCall) {
        val data = call.getString("data")
        if (data.isNullOrEmpty() || data.length > 4096) {
            call.reject("Invalid guest recovery credential.", "guest_storage_error")
            return
        }
        try {
            val created = withGuestLock {
                if (readGuestBytes() != null) return@withGuestLock false
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, sessionKey(GUEST_SLOT))
                require(cipher.iv.size == 12)
                val bytes = cipher.iv + cipher.doFinal(data.toByteArray(Charsets.UTF_8))
                val file = guestFile()
                val stream = file.startWrite()
                try {
                    stream.write(bytes)
                    file.finishWrite(stream)
                } catch (error: Exception) {
                    file.failWrite(stream)
                    throw error
                }
                true
            }
            call.resolve(JSObject().put("created", created))
        } catch (error: Exception) {
            call.reject("Could not save the guest recovery credential.", "guest_storage_error")
        }
    }

    @PluginMethod
    fun clearGuestRecovery(call: PluginCall) {
        val expected = call.getString("data")
        if (expected.isNullOrEmpty() || expected.length > 4096) {
            call.reject("Invalid guest recovery credential.", "guest_storage_error")
            return
        }
        try {
            val cleared = withGuestLock {
                if (readGuestData() != expected) return@withGuestLock false
                val file = guestFile()
                file.delete()
                if (file.baseFile.exists() || File(file.baseFile.path + ".bak").exists())
                    throw IllegalStateException("Guest credential remains")
                true
            }
            call.resolve(JSObject().put("cleared", cleared))
        } catch (error: Exception) {
            call.reject("Could not remove the guest recovery credential.", "guest_storage_error")
        }
    }

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }
}
