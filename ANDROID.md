# Ábaco para Android (Kotlin)

La app Android usa un WebView local. La interfaz está separada en `index.html`, `styles.css`, `js/boot.js`, `js/abaco-sky.js`, `js/abaco-extras.js`, `js/abaco-core.js`, `js/abaco-migrate.js`, `js/abaco-store.js`, `js/abaco-data.js`, `js/abaco-simulate.js`, `js/abaco-app.js`, `js/abaco-dialog.js`, `js/app.js`, `js/abaco-simulator-ui.js`, `js/abaco-delegate.js`, `js/abaco-shell.js`, `js/abaco-calm.js`, `js/abaco-tour.js`, `js/abaco-quick.js`, `js/abaco-extras-ui.js` y `js/security.js`. Gradle copia estos archivos al directorio de assets en cada build; las rutas relativas se mantienen y el HTML antiguo `Abaco_Gestor_Finanzas.html` redirige a `index.html`.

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
- El artefacto `abaco-android-debug-apk` es solo para pruebas. No usarlo como APK de actualización estable: la firma de depuración no es una identidad de firma persistente garantizada entre ejecuciones.
- Para obtener `abaco-android-release-apk`, hay que configurar una clave privada persistente con los secretos de GitHub que se indican abajo. Esa misma clave debe conservarse para cada versión futura. No subir el archivo de clave al repositorio ni compartirlo.

### Configurar una clave de firma (solo una vez, en Windows)

1. En la PC, abre PowerShell en una carpeta privada donde guardarás la clave. Comprueba que JDK 17 esté instalado con `keytool -help`.
2. Crea la clave. El comando pedirá una contraseña y datos del certificado; guarda la contraseña en un gestor seguro:

   ```powershell
   keytool -genkeypair -v -keystore abaco-release-key.jks -alias abaco -keyalg RSA -keysize 2048 -validity 10000
   ```

3. No subas `abaco-release-key.jks` a GitHub ni la incluyas en el código. Guarda una copia segura de la clave y de sus contraseñas: si se pierde, no podrás firmar actualizaciones compatibles con esa identidad.
4. Convierte la clave a Base64 para guardarla como secreto de GitHub (esto copia el texto codificado al portapapeles):

   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\abaco-release-key.jks")) | Set-Clipboard
   ```

5. Abre el repositorio en GitHub: **Settings → Secrets and variables → Actions → New repository secret**. Crea estos cuatro secretos:

   - `ABACO_RELEASE_KEYSTORE_BASE64`: pega el contenido Base64 del portapapeles.
   - `ABACO_RELEASE_STORE_PASSWORD`: contraseña del almacén de claves.
   - `ABACO_RELEASE_KEY_ALIAS`: escribe `abaco`.
   - `ABACO_RELEASE_KEY_PASSWORD`: contraseña de la clave para el alias `abaco` (puede ser la misma si así la configuraste).

6. Ejecuta el workflow desde **Actions → Build Android APK → Run workflow**. Si los secretos están completos, la ejecución producirá tanto el APK de prueba como el artefacto `abaco-android-release-apk`. En adelante, usa siempre el APK de release para actualizar el instalado.

### Primera instalación con la firma persistente

Las versiones de prueba creadas antes de configurar esta clave pueden estar firmadas con una clave de depuración distinta. Android no permite reemplazarlas con una firma diferente. Como se ha elegido comenzar con una instalación nueva, desinstala una sola vez la versión de prueba anterior, instala el APK de release y después instala cada nueva versión encima de la anterior. **Desinstalar borra los datos privados locales de Ábaco**, así que exporta un respaldo JSON antes de hacerlo si necesitas conservar información.

## Compilar manualmente

Requisitos: JDK 17, Android SDK con la plataforma 35 y Gradle 8.10.2. Desde la raíz del repositorio:

```bash
gradle --no-daemon :app:assembleDebug
```

El APK de prueba queda en `app/build/outputs/apk/debug/app-debug.apk`. El workflow de GitHub Actions compila en cada push a las ramas configuradas, en cada pull request a `main` y manualmente desde Actions.

## Notificación rápida para anotar (gastos, ingresos, deudas, recordatorios)

`QuickExpense.kt` publica una notificación fija en un canal de importancia baja: no suena, no vibra y no muestra globo. Tiene una acción «Anotar» con respuesta directa (`RemoteInput`).

- Lo que la persona escribe (por ejemplo «85 tacos», «le debo 500 a Juan» o «recuérdame pagar la luz el viernes») lo recibe `QuickExpenseReceiver` y lo guarda en una cola de `SharedPreferences`, junto con la hora. La notificación confirma «Anotado».
- Al abrir Ábaco, `js/abaco-intent.js` interpreta cada frase y la guarda como gasto, ingreso, deuda, préstamo, abono, cobro, recordatorio (programado con `scheduleLocalNotification`) o artículo de la lista. Lo que no entiende se descarta con un aviso; lo que el motor rechaza (por ejemplo, sin saldo) se queda en la cola.
- Las reglas están en `AbacoIntent.RULES` para que un motor nativo pueda leer las mismas y confirmar al instante sin abrir la app (siguiente fase).
- Al abrir o volver a la app, `js/abaco-quick.js` lee la cola (`AndroidBridge.pendingQuickExpenses`), registra cada gasto con su hora y confirma cuáles quedaron guardados (`confirmQuickExpenses`). Un gasto que el motor rechaza (por ejemplo, sin saldo) se queda en la cola para otro intento.
- Tocar la notificación abre Ábaco en Registrar.
- Viene activada. Se apaga y se enciende en Ajustes (`setQuickExpenseEnabled`). En Android 13 o superior la app pide el permiso de notificaciones una sola vez.
- `BootReceiver` la vuelve a publicar después de reiniciar el teléfono.


## Compartir con Aurora (solo lectura)

Aurora es un asistente de voz aparte (`com.aurora`). Para que pueda responder «¿cuánto gasté en comida este mes?», Ábaco puede dejarle una **copia resumida** de solo lectura.

- **Apagado por defecto.** Se activa en Ajustes → *Compartir con Aurora*. Al apagarlo se borra la copia.
- `js/abaco-share.js` arma la copia después de cada guardado: totales, cuentas, tarjetas, presupuestos, deudas pendientes y los últimos 400 movimientos. **No incluye el PIN ni identificadores internos.** Se guarda en `AuroraShare.kt` (almacenamiento privado de Ábaco).
- `AuroraProvider.kt` expone `content://mx.abaco.app.aurora/snapshot` y solo responde a `com.aurora`; cualquier otra app recibe una respuesta vacía. No permite escribir, borrar ni modificar nada.
- Aurora no puede anotar ni cambiar movimientos en Ábaco por esta vía.
