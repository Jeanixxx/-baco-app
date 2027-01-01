# Ábaco y Aurora

Aurora es el asistente de voz de la misma persona (`com.aurora`). Con *Ajustes → Compartir con Aurora* encendido puede **leer** una copia
resumida y **usar las funciones de Ábaco**: suscripciones, deudas, sobres, metas, recordatorios, movimientos… Nada mueve dinero de
verdad: Ábaco solo registra. Apagado por defecto; solo atiende a Aurora con su firma de siempre (la huella va escrita en `AuroraShare.kt`).

El contrato general entre Aurora y las apps está en el repo de Aurora (`docs/apps-conectadas.md`). Esto es el lado de Ábaco (v2).

## Cómo llega una orden

`AuroraProvider.kt`, autoridad `mx.abaco.app.aurora`. La respuesta va en el `Bundle` con la clave `result` (texto JSON).

| Llamada | Qué hace |
|---|---|
| `query(…/snapshot)` | La copia de solo lectura (abajo). Igual que siempre, con más datos. |
| `call("tools", "", {})` | El catálogo. Sale de `aurora-tools.json` dentro del APK: **no abre la app**. |
| `call("run", idOrden, {"json": {"tool", "args"}})` | Usa una herramienta: `{"ok": true, "message"}` o `{"ok": false, "error"}`. |
| `call("add")`, `call("undo")` | El puente de antes (gasto, ingreso, pago_tarjeta, traspaso). Sigue igual para la Aurora ya instalada. |

Kotlin solo transporta (`AuroraInbox.kt`): si Ábaco está abierta lo aplica esa pantalla; si está cerrada, una página invisible
(`aurora-in.html`) con la misma base. La regla vive en `js/abaco-aurora-tools.js`, sobre la misma capa de datos que la pantalla.

Lo que siempre se cumple:

- **Todo o nada.** Cada orden trabaja sobre una copia (`data.transact`) y se guarda en una sola transacción. Si falta un dato, hay duda o no
  cuadra, contesta con una pregunta corta («Hay dos así: ¿Juan Pérez (comida $150) o Juan Ruiz (pasaje $40)?») y no cambia nada.
- **Mismo id, misma respuesta.** Queda anotado junto con el cambio, así que ni un reinicio lo repite.
- **`agrega` y `cambia` se hacen de una vez; `borra` pide el sí antes** (trae su pregunta en `confirm`). Todas se deshacen.
- **Deshacer** (`deshacer_aurora`) revierte una orden y solo esa. Sin `orden`, lo último; si eso ya estaba deshecho lo dice y no sigue con lo
  anterior (para eso está `orden: "anterior"`). Si la persona cambió eso después, no lo pisa. Se recuerdan las últimas 40.
- Los datos llegan como texto, número o sí/no: vale `80`, `"80"`, `"$1,500.50"`. Fechas `AAAA-MM-DD` (también hoy, ayer, mañana), horas `HH:MM`.
- Con varias cuentas y sin decir cuál, pregunta; con una sola, la usa.

Ejemplos:

```json
{"tool": "crear_suscripcion", "args": {"nombre": "Música", "monto": 129, "cada": "mensual", "proximo_cobro": "15", "cuenta": "oro"}}
{"ok": true, "message": "Agregué Música, $129 al mes, se cobra el 15 de noviembre, con Oro."}

{"tool": "registrar_varios", "args": {"movimientos": "85 tacos; 40 camión; +500 venta", "cuenta": "efectivo"}}
{"tool": "configurar_finanzas", "args": {"dias_de_pago": "10 y 24", "colchon": 500, "ahorro_por_pago": "10%"}}
{"tool": "simular_compra", "args": {"monto": 1200, "que": "unos tenis"}}
{"tool": "deshacer_aurora", "args": {}}
```

## Herramientas

### Resumen y movimientos

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `ver_resumen` | Cuánto dinero hay, cuánto se debe y cuánto es libre de verdad (sin el colchón ni lo que se cobra antes del siguiente pago) | — | lee |
| `ver_movimientos` | Busca movimientos y dice cuánto suman | texto?, categoria?, tipo?, desde?, hasta?, cantidad? | lee |
| `registrar_gasto` | Anota un gasto | monto, que, categoria?, cuenta?, fecha? | agrega |
| `registrar_ingreso` | Anota dinero que llegó | monto, que?, tipo?, cuenta?, fecha? | agrega |
| `registrar_varios` | Anota varios gastos o ingresos de una vez; si uno no se entiende, no anota ninguno | movimientos, cuenta?, fecha? | agrega |
| `corregir_movimiento` | Corrige un gasto o ingreso ya anotado: monto, descripción, categoría, cuenta o fecha | movimiento, monto?, que?, categoria?, tipo?, cuenta?, fecha? | cambia |
| `borrar_movimiento` | Borra un gasto, ingreso, traspaso, pago de tarjeta o aporte a un ahorro, y corrige el saldo | movimiento | borra |

### Cuentas y tarjetas

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `ver_cuentas` | Saldo de cada cuenta y lo que se debe en cada tarjeta | — | lee |
| `crear_cuenta` | Agrega una cuenta de dinero | nombre, tipo?, saldo? | agrega |
| `cambiar_cuenta` | Cambia el nombre de una cuenta o ajusta su saldo a lo que tiene de verdad | cuenta, nombre?, saldo? | cambia |
| `quitar_cuenta` | Archiva una cuenta que ya está en cero (sus movimientos se conservan) | cuenta | borra |
| `traspasar` | Anota que se pasó dinero de una cuenta a otra | monto, desde, hacia, fecha? | agrega |
| `crear_tarjeta` | Agrega una tarjeta de crédito | nombre, limite? | agrega |
| `cambiar_tarjeta` | Cambia el nombre o el límite de una tarjeta | tarjeta, nombre?, limite? | cambia |
| `pagar_tarjeta` | Anota un pago a la tarjeta (las compras a meses se pagan con pagar_mensualidad) | tarjeta, monto?, cuenta? | agrega |
| `quitar_tarjeta` | Quita una tarjeta sin deuda, con sus compras a meses ya pagadas | tarjeta | borra |

### Meses sin intereses

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `ver_compras_a_meses` | Compras a meses sin intereses: cuántas mensualidades faltan y cuándo toca la siguiente | — | lee |
| `crear_compra_a_meses` | Anota una compra a meses sin intereses en una tarjeta | que, total, meses, tarjeta?, ya_pagadas?, fecha? | agrega |
| `pagar_mensualidad` | Marca como pagada la siguiente mensualidad de una compra a meses | compra, mes?, cuenta? | agrega |
| `desmarcar_mensualidad` | Quita el pago de una mensualidad marcada por error; el dinero vuelve a su cuenta | compra, mes? | cambia |

### Suscripciones

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `ver_suscripciones` | Suscripciones: cuánto cuestan, cada cuánto y cuándo se cobran | — | lee |
| `crear_suscripcion` | Agrega una suscripción o un pago fijo que se repite | nombre, monto, cada?, proximo_cobro?, cuenta? | agrega |
| `cambiar_suscripcion` | Cambia nombre, monto, frecuencia, fecha o cuenta de una suscripción | suscripcion, nombre?, monto?, cada?, proximo_cobro?, cuenta? | cambia |
| `pausar_suscripcion` | Pone una suscripción en pausa: se conserva pero deja de contar | suscripcion | cambia |
| `reanudar_suscripcion` | Vuelve a contar una suscripción que estaba en pausa | suscripcion | cambia |
| `quitar_suscripcion` | Quita una suscripción de Ábaco (no la cancela con quien la cobra) | suscripcion | borra |

### Deudas y me deben

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `ver_deudas` | Lo que se debe: préstamos y tarjetas | — | lee |
| `crear_deuda` | Anota un préstamo o una deuda que hay que pagar | nombre, monto, meses?, mensualidad?, tasa?, dia_de_pago?, cuenta? | agrega |
| `cambiar_deuda` | Cambia nombre, mensualidad o día de pago de una deuda (no cambia lo que se debe) | deuda, nombre?, mensualidad?, dia_de_pago? | cambia |
| `abonar_deuda` | Anota un pago a una deuda | deuda, monto?, cuenta? | agrega |
| `quitar_deuda` | Quita una deuda anotada por error, con todos sus pagos; el dinero de esos pagos vuelve a las cuentas | deuda | borra |
| `ver_me_deben` | Quién le debe dinero a la persona y cuánto | — | lee |
| `prestar_dinero` | Anota que alguien le debe dinero a la persona | persona, monto, concepto?, fecha?, cuenta? | agrega |
| `registrar_cobro` | Anota que alguien pagó lo que debía, todo o una parte | persona, monto?, cuenta? | agrega |
| `quitar_me_deben` | Quita algo que alguien debía, anotado por error; el dinero vuelve a la cuenta de donde salió | persona | borra |

### Sobres

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `ver_sobres` | Sobres del mes: lo planeado, lo gastado y lo que queda | — | lee |
| `crear_sobre` | Crea un sobre: cuánto se quiere gastar al mes en una categoría | categoria, monto | agrega |
| `cambiar_sobre` | Cambia lo planeado en un sobre | sobre, monto | cambia |
| `mover_entre_sobres` | Pasa dinero planeado de un sobre a otro | desde, hacia, monto, nota? | cambia |
| `quitar_sobre` | Quita un sobre (los gastos se conservan) | sobre | borra |

### Ahorros, metas e inversiones

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `ver_ahorros_y_metas` | Ahorros, apartados y metas: cuánto llevan, cuánto falta y para cuándo | — | lee |
| `crear_ahorro` | Crea un ahorro o apartado sin meta fija | nombre, monto?, cuenta? | agrega |
| `crear_meta` | Crea una meta: cuánto se quiere juntar y para cuándo | nombre, monto, fecha?, apartado?, cuenta? | agrega |
| `apartar_ahorro` | Aparta dinero de una cuenta para un ahorro o una meta que ya existe | ahorro, monto, cuenta? | agrega |
| `cambiar_meta` | Cambia nombre, monto o fecha de una meta o ahorro (no mueve dinero) | meta, nombre?, monto?, fecha? | cambia |
| `quitar_ahorro` | Quita un ahorro o meta; lo apartado vuelve a las cuentas de donde salió | ahorro | borra |
| `ver_inversiones` | Inversiones: cuánto hay en cada una y su rendimiento anual | — | lee |
| `crear_inversion` | Anota dinero que se invirtió | nombre, monto, tasa?, fecha?, nota?, cuenta? | agrega |
| `registrar_rendimiento` | Anota lo que ganó una inversión o un ahorro | donde, monto | agrega |
| `quitar_inversion` | Quita una inversión; el dinero vuelve a la cuenta de donde salió | inversion | borra |

### Categorías, recordatorios, lista y tareas

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `ver_categorias` | Categorías de gasto y lo gastado este mes en cada una | — | lee |
| `crear_categoria` | Crea una categoría de gasto | nombre, icono? | agrega |
| `quitar_categoria` | Quita una categoría creada por la persona (sus gastos se conservan) | categoria | borra |
| `ver_recordatorios` | Recordatorios de dinero pendientes en Ábaco | — | lee |
| `crear_recordatorio` | Crea un recordatorio en Ábaco, con aviso en el teléfono | que, fecha, hora? | agrega |
| `completar_recordatorio` | Marca un recordatorio como hecho | recordatorio | cambia |
| `quitar_recordatorio` | Borra un recordatorio | recordatorio | borra |
| `ver_lista_de_compras` | Lo que falta por comprar en la lista «Qué comprar» | — | lee |
| `agregar_a_la_lista` | Agrega productos a la lista «Qué comprar» | productos, seccion? | agrega |
| `marcar_comprado` | Marca un producto de la lista como ya comprado | producto | cambia |
| `quitar_de_la_lista` | Quita un producto de la lista, o todos los ya comprados | producto | borra |
| `ver_tareas` | Tareas del tablero «Pendientes» de Ábaco | — | lee |
| `crear_tarea` | Agrega una tarea al tablero «Pendientes» de Ábaco | tarea, estado? | agrega |
| `cambiar_tarea` | Mueve una tarea de estado o cambia su texto | tarea, estado?, texto? | cambia |
| `quitar_tarea` | Borra una tarea del tablero | tarea | borra |

### Decisiones, pactos y ajustes

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `ver_decisiones` | Compras y decisiones guardadas, con su motivo y si valieron la pena | — | lee |
| `guardar_decision` | Guarda una decisión de compra con su motivo, para revisarla después | que, monto?, por_que?, compro? | agrega |
| `responder_decision` | Anota si una compra guardada valió la pena | decision, respuesta | cambia |
| `quitar_decision` | Quita una decisión guardada | decision | borra |
| `ver_pactos` | Pactos con uno mismo y cuántas veces se cumplieron | — | lee |
| `crear_pacto` | Crea un pacto con uno mismo sobre el dinero | pacto | agrega |
| `anotar_pacto` | Anota si se cumplió un pacto | pacto, cumplido, nota? | cambia |
| `quitar_pacto` | Quita un pacto | pacto | borra |
| `cambiar_ajustes` | Cambia cómo habla Ábaco, la pausa antes de pagar, el silencio o la unidad con que compara los gastos | tono?, pausa?, silencio?, unidad? | cambia |

### Fechas de pago y lo que viene

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `ver_finanzas` | Fechas y monto de pago, ingreso extra, colchón, ahorro por pago, dinero para gastar y cuánto queda libre | — | lee |
| `configurar_finanzas` | Cambia fechas de pago, colchón, ahorro por pago o dinero para gastar; solo toca los datos que lleguen, y «no» quita uno | dias_de_pago?, monto_de_pago?, dia_extra?, monto_extra?, colchon?, ahorro_por_pago?, dinero_para_gastar?, gastar_desde?, gastar_hasta? | cambia |
| `ver_lo_que_viene` | Lo que se va a cobrar pronto: suscripciones, mensualidades y deudas con fecha | dias? | lee |

### Simulador (no guarda nada)

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `simular_compra` | ¿Me alcanza para esto? Compara con el dinero libre: disponible menos colchón y menos lo que se cobra antes del siguiente pago | monto, que?, meses? | lee |
| `simular_deuda` | ¿Y si pago más de una deuda cada mes? Dice cuánto antes se termina y cuánto se ahorra en intereses | deuda?, extra | lee |
| `simular_meta` | ¿Cuánto tengo que apartar, o cuándo llego? Para una meta existente o un monto cualquiera | meta?, monto?, fecha?, por_pago? | lee |
| `simular_inversion` | ¿Cuánto tendría si invierto? | inicial?, al_mes?, tasa, anos | lee |
| `simular_cancelar_suscripcion` | ¿Cuánto me ahorro si cancelo una suscripción? | suscripcion | lee |

### Deshacer

| Herramienta | Qué hace | Datos (? = opcional) | |
|---|---|---|---|
| `deshacer_aurora` | Deshace algo que Aurora hizo en Ábaco, y solo eso | orden? | cambia |

**No están, a propósito:** borrar todo, importar o exportar copias, el PIN y el permiso de compartir (son de la persona), y las cartas de cierre
de mes y el modo carrito de Compras (son para leer o tocar en pantalla). Ábaco no tiene «sacar dinero de un ahorro»: se quita el ahorro y vuelve a la cuenta.

## La copia de solo lectura (`js/abaco-share.js`)

Lo de antes sigue igual: `v`, `at`, `totals`, `accounts`, `cards`, `budgets`, `loans`, `owedToMe`, `movements`, `categories`, `upcoming`, `accepts`.
Con `"v2": true` se agrega lo que hace falta para decidir una compra. Fechas en milisegundos, a mediodía de ese día; montos en pesos.

| Dato | Forma |
|---|---|
| `subscriptions` | `[{name, amount, every: "weekly" \| "biweekly" \| "monthly" \| "yearly" \| "payday", next, account}]`, sin las que están en pausa |
| `payday` | `{days: [10, 24], extra: {day, amount} \| null, amount \| null, next \| null, configured}`. `next` es el pago que falta por llegar: si hoy toca y ya se anotó, es el siguiente. Con `configured: false`, `days` sale de lo que se dijo en el tour (31 = último día) |
| `goals` | `[{name, target, saved, due \| null}]`: ahorros con meta |
| `cushion` | Lo que nunca cuenta como dinero libre (300 si no se cambia) |
| `savePerPay` | `{kind: "amount" \| "percent", value}` o `null` |
| `spending` | `{amount, from, until \| null, spent}` o `null`. `spent` cuenta todos los gastos anotados en ese periodo |
| `loans[].next` | El próximo pago, si la deuda tiene día de pago |

## Fechas de pago y reglas del dinero (`js/abaco-finance.js`)

Un solo lugar contesta «¿hoy es día de pago?», «¿cuándo se cobra esto?» y «¿cuánto es libre?», para Hoy, Lo que viene, Ajustes, el simulador y Aurora.
Se guarda en `state.extras.finance` y viaja en la copia de seguridad.

- Con fechas propias (*Ajustes → Días de pago*) mandan ellas. Sin ellas, como siempre: quincena = 15 y último día, mes = último día, semana = viernes.
- Una suscripción **quincenal** cae en los días de pago cuando la persona configuró sus **dos** días; si no, cada 14 días. **Cada día de pago** los sigue siempre.
- Libre = disponible − colchón − lo que se cobra antes del siguiente pago (suscripciones, mensualidades y deudas con día). Sin fecha de pago, mira 15 días.

## Agregar una herramienta

1. Un `tool(nombre, tipo, descripción, datos, función, pregunta)` en `js/abaco-aurora-tools.js`. Lo que borra se llama `quitar_` o `borrar_`.
2. Su caso en `tests/aurora-tools.test.js` (si falta, la prueba del catálogo falla) y su renglón en este documento.
3. `node tests/catalogo.js` para regenerar `aurora-tools.json`.
