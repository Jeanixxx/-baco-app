package mx.abaco.app

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri

/**
 * Ventanilla de solo lectura: content://mx.abaco.app.aurora/snapshot.
 * Solo atiende a Aurora (com.aurora) y solo si la persona activó «Compartir con Aurora».
 * Cualquier otra app, o Aurora con el permiso apagado, recibe una respuesta vacía.
 */
class AuroraProvider : ContentProvider() {
    override fun onCreate() = true

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, selectionArgs: Array<String>?, sortOrder: String?): Cursor {
        val c = MatrixCursor(arrayOf("enabled", "updated_at", "json"))
        val ctx = context ?: return c
        if (callingPackage != AuroraShare.READER_PACKAGE || uri.lastPathSegment != "snapshot") return c
        c.addRow(arrayOf(if (AuroraShare.isEnabled(ctx)) 1 else 0, AuroraShare.updatedAt(ctx), AuroraShare.snapshot(ctx)))
        return c
    }

    override fun getType(uri: Uri): String = "vnd.android.cursor.item/vnd.mx.abaco.app.snapshot"
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<String>?) = 0
}
