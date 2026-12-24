package io.trackforge.app

import android.content.Context
import android.util.AtomicFile
import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileNotFoundException

/** The installation's opt-in cannot be restored from an Android backup. */
internal object PushConsent {
    data class Registration(val owner: String, val token: String)

    private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "trackforge-push-consent-v1"))

    @Synchronized
    fun read(context: Context): Registration? {
        val storage = file(context)
        val data = try {
            storage.readFully()
        } catch (error: FileNotFoundException) {
            if (storage.baseFile.exists() || File(storage.baseFile.path + ".bak").exists()) throw error
            return null
        }
        return DataInputStream(ByteArrayInputStream(data)).use { input ->
            Registration(input.readUTF(), input.readUTF())
        }
    }

    @Synchronized
    fun write(context: Context, registration: Registration) {
        require(registration.owner.isNotBlank() && registration.owner.length <= 256)
        require(registration.token.isNotBlank() && registration.token.length <= 4096)
        val storage = file(context)
        val stream = storage.startWrite()
        try {
            val data = DataOutputStream(stream)
            data.writeUTF(registration.owner)
            data.writeUTF(registration.token)
            data.flush()
            storage.finishWrite(stream)
        } catch (error: Exception) {
            storage.failWrite(stream)
            throw error
        }
    }

    @Synchronized
    fun clear(context: Context): Registration? {
        val storage = file(context)
        try {
            return read(context)
        } finally {
            // A damaged consent record must not prevent local revocation.
            storage.delete()
            check(!storage.baseFile.exists() && !File(storage.baseFile.path + ".bak").exists())
        }
    }

    @Synchronized
    fun whenEnabled(context: Context, action: () -> Unit) {
        if (read(context) != null) action()
    }
}
