# Ábaco para Android (Kotlin)

La app Android usa un WebView local. La interfaz está separada en `index.html`, `styles.css`, `js/boot.js`, `js/abaco-sky.js`, `js/abaco-extras.js`, `js/abaco-finance.js`, `js/abaco-core.js`, `js/abaco-migrate.js`, `js/abaco-store.js`, `js/abaco-data.js`, `js/abaco-simulate.js`, `js/abaco-app.js`, `js/abaco-dialog.js`, `js/app.js`, `js/abaco-simulator-ui.js`, `js/abaco-delegate.js`, `js/abaco-shell.js`, `js/abaco-calm.js`, `js/abaco-tour.js`, `js/abaco-quick.js`, `js/abaco-extras-ui.js` y `js/security.js`. Gradle copia estos archivos al directorio de assets en cada build; las rutas relativas se mantienen y el HTML antiguo `Abaco_Gestor_Finanzas.html` redirige a `index.html`.

## Funciones Android

- Recordatorios locales del sistema, programados en el dispositivo con AlarmManager. No necesitan servidor ni conexión a Internet y pueden aparecer con Ábaco cerrada.
- Los recordatorios se restauran al reiniciar el teléfono o actualizar la app. Android puede retrasar las alarmas inexactas durante ahorro de batería; Ábaco no solicita el acceso especial a alarmas exactas.
- Android 13 o posterior solicita permiso de notificaciones cuando se crea un recordatorio. Si se deniega, el sistema no mostrará avisos hasta concederlo; Ábaco conserva su aviso al volver a abrir la app.
- Vibración háptica, color de las barras del sistema y manejo del botón Atrás.
- Exportación de respaldos JSON mediante el menú nativo para compartir e importación con el selector de archivos.
- Los datos y recordatorios quedan en el almacenamiento privado local de la app; no se añade backend ni sincronización remota. La exportación solo comparte datos cuando la persona pulsa Exportar.
- En el menú se puede configurar opcionalmente un PIN de 4 a 8 dígitos o un patrón de al menos 4 puntos. Ábaco guarda una derivación PBKDF2 con sal aleatoria, no el PIN/patrón original, y solicita desbloqueo al volver a abrirse. Esta capa es una barrera de acceso local; no sustituye el cifrado del dispositivo ni protege frente a alguien con acceso técnico al almacenamiento de la app.

## Versiones y actualizaciones instalables encima de la versión anterior

- No cambiar `applicationId = "mx.abaco.app"`: Android usa este identificador para reconocer que se trata de la misma app.
- El workflow asigna automáticamente `versionCode` creciente y una etiqueta como `1.0.15`, basada en el número de ejecución de GitHub Actions.
- **Firma fija en el repo:** el APK se firma con `app/abaco-fija.jks` (contraseñas en `app/build.gradle.kts`). Así cada APK nuevo se instala **encima** del anterior sin perder datos.
  - Es una decisión de comodidad: el repo es público, así que la clave no es secreta. Instala Ábaco solo desde el **enlace fijo** de este repo (`releases/download/ultima/abaco.apk`) o con `actualizar.ps1 -ConAbaco` del repo de Aurora; nunca desde otra fuente.
  - Si algún día quieres una clave privada, sigue usándose la opción con secretos de GitHub (`ABACO_RELEASE_*`), que genera `abaco-android-release-apk`.
- Enlace fijo, siempre la última compilación: `https://github.com/jeanixxx/-baco-app/releases/download/ultima/abaco.apk`.

### Pasar a la firma fija (una sola vez)

Las versiones anteriores tienen otra firma y Android no deja reemplazarlas. Una única vez:

1. En Ábaco: **Ajustes → Exportar copia** (respaldo JSON). Guárdalo fuera de la app (Drive, correo…).
2. Desinstala Ábaco (**esto borra sus datos locales**; por eso el paso 1).
3. Instala `abaco.apk` del enlace fijo.
4. **Ajustes → Importar copia** con el respaldo y vuelve a activar *Compartir con Aurora*.

Desde ahí, cada actualización se instala encima.

## Compilar manualmente

Requisitos: JDK 17, Android SDK con la plataforma 35 y Gradle 8.10.2. Desde la raíz del repositorio:

```bash
gradle --no-daemon :app:assembleDebug
```

El APK de prueba queda en `app/build/outputs/apk/debug/app-debug.apk`. El workflow de GitHub Actions compila en cada push a las ramas configuradas (las `actualizacion-*` solo compilan: no reemplazan el enlace fijo), en cada pull request a `main` y manualmente desde Actions.

## Notificación rápida para anotar (gastos, ingresos, deudas, recordatorios)

`QuickExpense.kt` publica una notificación fija en un canal de importancia baja: no suena, no vibra y no muestra globo. Tiene una acción «Anotar» con respuesta directa (`RemoteInput`).

- Lo que la persona escribe (por ejemplo «85 tacos», «le debo 500 a Juan» o «recuérdame pagar la luz el viernes») lo recibe `QuickExpenseReceiver` y lo guarda en una cola de `SharedPreferences`, junto con la hora. La notificación confirma «Anotado».
- Al abrir Ábaco, `js/abaco-intent.js` interpreta cada frase y la guarda como gasto, ingreso, deuda, préstamo, abono, cobro, recordatorio (programado con `scheduleLocalNotification`) o artículo de la lista. Lo que no entiende se descarta con un aviso; lo que el motor rechaza (por ejemplo, sin saldo) se queda en la cola.
- Las reglas están en `AbacoIntent.RULES` para que un motor nativo pueda leer las mismas y confirmar al instante sin abrir la app (siguiente fase).
- Al abrir o volver a la app, `js/abaco-quick.js` lee la cola (`AndroidBridge.pendingQuickExpenses`), registra cada gasto con su hora y confirma cuáles quedaron guardados (`confirmQuickExpenses`). Un gasto que el motor rechaza (por ejemplo, sin saldo) se queda en la cola para otro intento.
- Tocar la notificación abre Ábaco en Registrar.
- Viene activada. Se apaga y se enciende en Ajustes (`setQuickExpenseEnabled`). En Android 13 o superior la app pide el permiso de notificaciones una sola vez.
- `BootReceiver` la vuelve a publicar después de reiniciar el teléfono.


## Compartir con Aurora

Aurora es un asistente de voz aparte (`com.aurora`). Ábaco le deja **leer** una copia resumida y, desde el contrato v2, **usar sus funciones** (suscripciones, deudas, sobres, metas, movimientos…) y **deshacer** lo que hizo. Todo el detalle está en [docs/aurora.md](docs/aurora.md); aquí, lo de Android.

- **Apagado por defecto.** Se activa en Ajustes → *Compartir con Aurora*. Al apagarlo se borra la copia y Aurora ya no puede anotar.
- **Solo Aurora:** al activarlo, Ábaco guarda la huella de la firma de la Aurora instalada. Otra app con el mismo nombre de paquete pero otra firma es rechazada. Si reinstalas Aurora con otra firma, vuelve a activar el permiso.
- `js/abaco-share.js` arma la copia después de cada guardado: totales, cuentas, tarjetas, presupuestos, deudas pendientes, categorías y los últimos 400 movimientos. **No incluye el PIN ni identificadores internos.**
- `AuroraProvider.kt`:
  - `query(content://mx.abaco.app.aurora/snapshot)`: la copia.
  - `call("add", idPeticion, {json})`: gasto o ingreso (`kind`, `amount`, `description`, `category`, `account`). Si falta o es ambigua la cuenta, responde qué opciones hay y **no anota**.
  - `call("undo", idPeticion, {})`: quita solo el último movimiento que **Aurora** anotó (nunca uno tuyo).
  - El mismo `idPeticion` dos veces no anota dos veces.
  - `call("tools")`: el catálogo de herramientas, desde `aurora-tools.json` (sin abrir la app). `call("run", idOrden, {json})`: usa una.
- **Un solo escritor** (`AuroraInbox.kt`): Ábaco guarda todo su estado en cada cambio, así que si está abierta lo aplica la pantalla que ves; si está cerrada se abre una página invisible (`aurora-in.html`) con la misma base, se aplica y se cierra. Mientras tanto la app espera para no leer datos a medias.
- Agregar o cambiar algo se hace de una vez y se puede deshacer; borrar siempre pide tu «sí» antes.
- Los movimientos de Aurora quedan con origen `aurora`. Puedes borrarlos o editarlos en Ábaco como cualquier otro.
