package mx.abaco.app

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import java.security.MessageDigest

/**
 * Copia de solo lectura de tus movimientos para Aurora (tu asistente de voz).
 *
 * Los datos de Ábaco viven dentro del WebView y ninguna otra app puede verlos. Si activas
 * «Compartir con Aurora» en Ajustes, la interfaz deja aquí una copia RESUMIDA (js/abaco-share.js:
 * sin PIN ni identificadores) y [AuroraProvider] la entrega únicamente a Aurora. Apagado por defecto.
 */
internal object AuroraShare {
    private const val STORE = "abaco_aurora_share"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_SNAPSHOT = "snapshot"
    private const val KEY_AT = "at"
    private const val MAX_BYTES = 1_000_000
    private const val KEY_PIN = "aurora_cert"

    /** Único paquete que puede leer la copia. Android no permite dos apps con el mismo nombre de paquete. */
    const val READER_PACKAGE = "com.aurora"

    private fun prefs(c: Context) = c.getSharedPreferences(STORE, Context.MODE_PRIVATE)

    fun isEnabled(c: Context) = prefs(c).getBoolean(KEY_ENABLED, false)

    /**
     * Al apagarlo se borra la copia: no queda nada guardado para compartir.
     * Al encenderlo se guarda la huella de la firma de la Aurora instalada en ese momento: si luego
     * otra app con el mismo nombre (otra firma) pide algo, se le niega. Reinstalar Aurora con otra
     * firma pide volver a activar el permiso.
     */
    fun setEnabled(c: Context, on: Boolean) {
        val e = prefs(c).edit().putBoolean(KEY_ENABLED, on)
        if (!on) e.remove(KEY_SNAPSHOT).remove(KEY_AT).remove(KEY_PIN)
        else certOf(c, READER_PACKAGE)?.let { e.putString(KEY_PIN, it) }
        e.apply()
    }

    /** Activado, pero la Aurora instalada tiene otra firma que la autorizada: hay que apagar y encender el permiso. */
    fun signatureChanged(c: Context): Boolean {
        val pinned = prefs(c).getString(KEY_PIN, null) ?: return false
        return isEnabled(c) && certOf(c, READER_PACKAGE).let { it != null && it != pinned }
    }

    /** ¿Quien llama es la Aurora que se autorizó? (nombre de paquete + misma firma) */
    fun isTrustedCaller(c: Context, pkg: String?): Boolean {
        if (pkg != READER_PACKAGE || !isEnabled(c)) return false
        val now = certOf(c, pkg) ?: return false
        val pinned = prefs(c).getString(KEY_PIN, null)
        if (pinned == null) { prefs(c).edit().putString(KEY_PIN, now).apply(); return true } // activado antes de la 0.16
        return pinned == now
    }

    private fun certOf(c: Context, pkg: String): String? = try {
        val pm = c.packageManager
        val sigs = if (Build.VERSION.SDK_INT >= 28) {
            val info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo ?: return null
            if (info.hasMultipleSigners()) info.apkContentsSigners else info.signingCertificateHistory
        } else {
            @Suppress("DEPRECATION")
            pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES).signatures
        }
        sigs?.joinToString(",") { s ->
            MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }
        }?.ifBlank { null }
    } catch (_: Exception) { null }

    fun publish(c: Context, json: String) {
        if (!isEnabled(c) || json.length > MAX_BYTES) return
        prefs(c).edit().putString(KEY_SNAPSHOT, keepCategories(json, prefs(c).getString(KEY_SNAPSHOT, null)))
            .putLong(KEY_AT, System.currentTimeMillis()).apply()
    }

    /**
     * La página invisible (Ábaco cerrada) no conoce las categorías que pinta la pantalla;
     * si la copia nueva llega sin ellas, se conservan las de la copia anterior.
     */
    private fun keepCategories(json: String, previous: String?): String = try {
        val now = org.json.JSONObject(json)
        val cats = now.optJSONArray("categories")
        if ((cats == null || cats.length() == 0) && previous != null) {
            org.json.JSONObject(previous).optJSONArray("categories")?.let { now.put("categories", it) }
            now.toString()
        } else json
    } catch (_: Exception) { json }

    fun snapshot(c: Context): String = if (isEnabled(c)) prefs(c).getString(KEY_SNAPSHOT, "").orEmpty() else ""
    fun updatedAt(c: Context): Long = prefs(c).getLong(KEY_AT, 0L)
}
