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
    private fun sessionKey(): SecretKey {
        val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = keys.getKey("trackforge-session-v1", null)
        if (existing is SecretKey) return existing
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder("trackforge-session-v1",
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

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }
}
