package mx.abaco.app

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import java.lang.ref.WeakReference
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Lo que Aurora te pide anotar o cambiar (gasto, ingreso, «deshaz lo último» o cualquier herramienta de su catálogo).
 *
 * Un solo escritor a la vez: Ábaco guarda TODO su estado en cada cambio, así que dos copias
 * escribiendo a la vez se pisarían. Por eso:
 *  - Ábaco abierta → lo aplica la misma pantalla que estás viendo (y se repinta).
 *  - Ábaco cerrada → se abre una página invisible (aurora-in.html) con la misma base, se aplica y se cierra.
 *    Mientras corre, la app espera antes de cargar su pantalla.
 * La regla de negocio vive en js/abaco-aurora-in.js y js/abaco-aurora-tools.js; aquí solo se transporta y se recuerda.
 */
internal object AuroraInbox {
    private const val STORE = "abaco_aurora_inbox"
    private const val KEY_DONE = "done"          // id de petición → resultado (para no anotar dos veces si Aurora reintenta)
    private const val KEY_MINE = "mine"          // ids de movimientos que creó Aurora, el último al final
    private const val KEEP = 50
    private const val TIMEOUT_S = 21L           // Aurora espera 25: un poco menos, para que la respuesta alcance a llegarle

    private val main = Handler(Looper.getMainLooper())
    private val lock = Any()        // estado de la página invisible (lo toca el hilo principal: nunca se retiene mucho)
    private val one = Any()         // una petición a la vez (puede esperar hasta TIMEOUT_S; nunca en el hilo principal)
    private val waiting = java.util.concurrent.ConcurrentHashMap<String, Pair<CountDownLatch, Array<String?>>>()
    @Volatile private var live: WeakReference<WebView>? = null
    @Volatile private var headlessBusy = false
    private val afterHeadless = ArrayList<Runnable>()

    /** MainActivity avisa cuando su página está lista (o se va). */
    fun setLive(view: WebView) { live = WeakReference(view) }
    fun dropLive(view: WebView) { if (live?.get() === view) live = null }

    /** La app corre [r] cuando no haya una página invisible escribiendo. */
    fun whenIdle(r: Runnable) {
        synchronized(lock) { if (headlessBusy) { afterHeadless.add(r); return } }
        r.run()
    }

    private fun prefs(c: Context) = c.getSharedPreferences(STORE, Context.MODE_PRIVATE)

    /**
     * Aplica una petición y devuelve el resultado en JSON. Corre en un hilo del sistema (no el principal).
     * [requestId] lo pone Aurora: si llega dos veces, la segunda devuelve lo mismo sin anotar de nuevo.
     */
    fun handle(ctx: Context, requestId: String, request: JSONObject): String {
        val c = ctx.applicationContext
        val id = requestId.take(64).ifBlank { return err("Falta el identificador de la petición.") }
        synchronized(one) {
            doneResult(c, id)?.let { return it }
            if (request.optString("action") == "undo") {
                val last = lastMine(c) ?: return err("No hay nada que Aurora haya anotado para deshacer.")
                request.put("entryId", last)
            }
            val result = run(c, id, request.toString())
            remember(c, id, request, result)
            return result
        }
    }

    private fun run(c: Context, id: String, json: String): String {
        val latch = CountDownLatch(1)
        val box = arrayOfNulls<String>(1)
        waiting[id] = latch to box
        val view = live?.get()
        val js = "try{AbacoAuroraIn.handle(${JSONObject.quote(id)},${JSONObject.quote(json)})}catch(e){AuroraInBridge.done(${JSONObject.quote(id)},JSON.stringify({ok:false,error:'Ábaco no pudo procesarlo.'}))}"
        var headless: WebView? = null
        if (view != null) main.post { view.evaluateJavascript(js, null) }
        else {
            synchronized(lock) { headlessBusy = true }
            main.post { headless = openHeadless(c, js) }
        }
        val answered = latch.await(TIMEOUT_S, TimeUnit.SECONDS)
        waiting.remove(id)
        if (view == null) main.post {
            headless?.let { it.removeJavascriptInterface("AuroraInBridge"); it.removeJavascriptInterface("AndroidBridge"); it.destroy() }
            val todo: List<Runnable>
            synchronized(lock) { headlessBusy = false; todo = afterHeadless.toList(); afterHeadless.clear() }
            todo.forEach { it.run() }
        }
        return if (answered) box[0] ?: err("Ábaco no respondió.")
        // Honesto: pudo haber quedado guardado justo después del límite.
        else JSONObject().put("ok", false).put("unknown", true)
            // se dice en qué estado estaba: es lo que hace falta para saber por qué no contestó
            .put("error", "Ábaco tardó demasiado (estaba ${if (view == null) "cerrada" else "abierta detrás"}) y no sé si quedó anotado. Revísalo al abrir Ábaco.").toString()
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun openHeadless(c: Context, js: String): WebView = WebView(c).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = true
        settings.allowFileAccessFromFileURLs = false
        settings.allowUniversalAccessFromFileURLs = false
        addJavascriptInterface(Bridge(), "AuroraInBridge")
        addJavascriptInterface(HeadlessAndroid(c), "AndroidBridge")
        webViewClient = object : WebViewClient() {
            override fun onPageFinished(v: WebView?, url: String?) { v?.evaluateJavascript(js, null) }
        }
        loadUrl("file:///android_asset/aurora-in.html")
    }

    /** Lo único que la página invisible puede pedirle a Android: refrescar la copia para Aurora y poner o quitar avisos de recordatorios. */
    private class HeadlessAndroid(private val c: Context) {
        @JavascriptInterface fun auroraShareEnabled(): Boolean = AuroraShare.isEnabled(c)
        @JavascriptInterface fun publishSnapshot(json: String) = AuroraShare.publish(c, json)
        @JavascriptInterface fun scheduleLocalNotification(id: String, title: String, body: String, whenMillis: Long) = ReminderScheduler.schedule(c, id, title, body, whenMillis)
        @JavascriptInterface fun cancelLocalNotification(id: String) = ReminderScheduler.cancel(c, id)
    }

    /** Puente por el que la página entrega el resultado. Se agrega también a la pantalla principal. */
    class Bridge {
        @JavascriptInterface
        fun done(id: String, resultJson: String) {
            val w = waiting[id] ?: return
            w.second[0] = resultJson
            w.first.countDown()
        }
    }

    private fun doneResult(c: Context, id: String): String? =
        runCatching { JSONObject(prefs(c).getString(KEY_DONE, "{}")!!).optString(id).ifBlank { null } }.getOrNull()

    private fun lastMine(c: Context): String? = runCatching {
        val a = JSONArray(prefs(c).getString(KEY_MINE, "[]"))
        if (a.length() == 0) null else a.getString(a.length() - 1)
    }.getOrNull()

    private fun remember(c: Context, id: String, request: JSONObject, result: String) {
        val r = runCatching { JSONObject(result) }.getOrNull() ?: return
        if (r.optBoolean("unknown")) return     // sin respuesta: que un reintento lo vuelva a intentar
        val done = runCatching { JSONObject(prefs(c).getString(KEY_DONE, "{}")!!) }.getOrDefault(JSONObject())
        done.put(id, result)
        while (done.length() > KEEP) done.remove(done.keys().next())
        val mine = runCatching { JSONArray(prefs(c).getString(KEY_MINE, "[]")) }.getOrDefault(JSONArray())
        if (r.optBoolean("ok")) {
            if (request.optString("action") == "undo") {
                if (mine.length() > 0) mine.remove(mine.length() - 1)
            } else r.optString("entryId").takeIf { it.isNotBlank() }?.let { mine.put(it) }
        }
        while (mine.length() > KEEP) mine.remove(0)
        prefs(c).edit().putString(KEY_DONE, done.toString()).putString(KEY_MINE, mine.toString()).apply()
    }

    private fun err(msg: String) = JSONObject().put("ok", false).put("error", msg).toString()
}
