package mx.abaco.app

import android.content.Context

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

    /** Único paquete que puede leer la copia. Android no permite dos apps con el mismo nombre de paquete. */
    const val READER_PACKAGE = "com.aurora"

    private fun prefs(c: Context) = c.getSharedPreferences(STORE, Context.MODE_PRIVATE)

    fun isEnabled(c: Context) = prefs(c).getBoolean(KEY_ENABLED, false)

    /** Al apagarlo se borra la copia: no queda nada guardado para compartir. */
    fun setEnabled(c: Context, on: Boolean) {
        val e = prefs(c).edit().putBoolean(KEY_ENABLED, on)
        if (!on) e.remove(KEY_SNAPSHOT).remove(KEY_AT)
        e.apply()
    }

    fun publish(c: Context, json: String) {
        if (!isEnabled(c) || json.length > MAX_BYTES) return
        prefs(c).edit().putString(KEY_SNAPSHOT, json).putLong(KEY_AT, System.currentTimeMillis()).apply()
    }

    fun snapshot(c: Context): String = if (isEnabled(c)) prefs(c).getString(KEY_SNAPSHOT, "").orEmpty() else ""
    fun updatedAt(c: Context): Long = prefs(c).getLong(KEY_AT, 0L)
}
