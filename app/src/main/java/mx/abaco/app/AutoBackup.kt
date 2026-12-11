package mx.abaco.app

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File

/**
 * Escribe la copia semanal en Descargas/Abaco, donde sobrevive aunque se desinstale la app, y deja las últimas [KEEP].
 * El archivo tiene tus finanzas sin cifrar, igual que la exportación manual.
 */
object AutoBackup {
    private const val KEEP = 4
    private const val PREFIX = "abaco_auto_"

    fun write(context: Context, filename: String, json: String): Boolean = runCatching {
        val name = filename.replace(Regex("[^A-Za-z0-9._-]"), "_")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) writeToDownloads(context, name, json)
        else writeToAppFolder(context, name, json)   // Android 9 o anterior: sin permiso de almacenamiento solo hay carpeta propia
        true
    }.getOrDefault(false)

    private fun writeToDownloads(context: Context, name: String, json: String) {
        val resolver = context.contentResolver
        val collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI
        val folder = Environment.DIRECTORY_DOWNLOADS + "/Abaco/"
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, "application/json")
            put(MediaStore.MediaColumns.RELATIVE_PATH, folder)
        }
        val target: Uri = resolver.insert(collection, values) ?: error("sin destino")
        resolver.openOutputStream(target)?.use { it.write(json.toByteArray(Charsets.UTF_8)) } ?: error("sin escritura")
        val old = mutableListOf<Uri>()
        resolver.query(
            collection, arrayOf(MediaStore.MediaColumns._ID),
            "${MediaStore.MediaColumns.DISPLAY_NAME} LIKE ?", arrayOf("$PREFIX%"),
            "${MediaStore.MediaColumns.DATE_ADDED} DESC",
        )?.use { c -> while (c.moveToNext()) old.add(ContentUris.withAppendedId(collection, c.getLong(0))) }
        old.drop(KEEP).forEach { resolver.delete(it, null, null) }
    }

    private fun writeToAppFolder(context: Context, name: String, json: String) {
        val folder = File(context.getExternalFilesDir(null) ?: context.filesDir, "respaldos").apply { mkdirs() }
        File(folder, name).writeText(json, Charsets.UTF_8)
        folder.listFiles { f -> f.name.startsWith(PREFIX) }?.sortedByDescending { it.name }?.drop(KEEP)?.forEach { it.delete() }
    }
}
