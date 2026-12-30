package mx.abaco.app

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Bundle
import org.json.JSONObject

/**
 * Ventanilla para Aurora en content://mx.abaco.app.aurora:
 *  - query(".../snapshot"): copia resumida de tus movimientos (lectura).
 *  - call("add" | "undo", idPeticion, extras{"json"}): anota un gasto/ingreso o deshace lo último
 *    que anotó Aurora (ver [AuroraInbox]). Aurora solo lo manda después de que dijiste «sí».
 *  - call("tools", "", {}): el catálogo de herramientas (contrato v2, docs/aurora.md). Sale de aurora-tools.json, sin abrir la app.
 *  - call("run", idOrden, extras{"json": {"tool", "args"}}): usa una herramienta del catálogo; la regla vive en js/abaco-aurora-tools.js.
 * Solo atiende a Aurora (paquete com.aurora con la firma que había al activar el permiso) y solo si
 * la persona activó «Compartir con Aurora». Cualquier otra app recibe una respuesta vacía o un error.
 */
class AuroraProvider : ContentProvider() {
    override fun onCreate() = true

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, selectionArgs: Array<String>?, sortOrder: String?): Cursor {
        val c = MatrixCursor(arrayOf("enabled", "updated_at", "json"))
        val ctx = context ?: return c
        if (uri.lastPathSegment != "snapshot" || !AuroraShare.isTrustedCaller(ctx, callingPackage)) {
            // a Aurora se le dice la causa: 0 = apagado, 2 = activado pero con otra firma
            if (callingPackage == AuroraShare.READER_PACKAGE) c.addRow(arrayOf(if (AuroraShare.signatureChanged(ctx)) 2 else 0, 0L, ""))
            return c
        }
        c.addRow(arrayOf(if (AuroraShare.isEnabled(ctx)) 1 else 0, AuroraShare.updatedAt(ctx), AuroraShare.snapshot(ctx)))
        return c
    }

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        val out = Bundle()
        val ctx = context ?: return out.apply { putString("result", fail("Ábaco no está disponible.")) }
        if (!AuroraShare.isTrustedCaller(ctx, callingPackage)) {
            return out.apply { putString("result", fail("Activa «Compartir con Aurora» en los Ajustes de Ábaco.")) }
        }
        if (method == "tools") return out.apply { putString("result", catalog(ctx)) }
        val req = runCatching { JSONObject(extras?.getString("json") ?: "{}") }.getOrNull()
            ?: return out.apply { putString("result", fail("Petición ilegible.")) }
        when (method) {
            "add" -> req.put("action", "add")
            "run" -> req.put("action", "run")
            "undo" -> req.put("action", "undo").remove("entryId")   // solo lo último que anotó Aurora
            else -> return out.apply { putString("result", fail("No sé hacer «$method».")) }
        }
        out.putString("result", AuroraInbox.handle(ctx, arg.orEmpty(), req))
        return out
    }

    /** El catálogo que generó tests/catalogo.js a partir de las herramientas de verdad (una prueba revisa que coincidan). */
    private fun catalog(ctx: Context): String = runCatching {
        ctx.assets.open("aurora-tools.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
    }.getOrElse { fail("Ábaco no encontró su lista de herramientas; actualiza la app.") }

    private fun fail(msg: String) = JSONObject().put("ok", false).put("error", msg).toString()

    override fun getType(uri: Uri): String = "vnd.android.cursor.item/vnd.mx.abaco.app.snapshot"
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<String>?) = 0
}
