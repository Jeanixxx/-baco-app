/* Herramientas de Ábaco para Aurora (js/abaco-aurora-tools.js), con la capa de datos real y un almacenamiento falso.
 *
 * WRITES y READS tienen un caso por herramienta; una prueba recorre TODO el catálogo y falla si falta alguno. Cada
 * caso que cambia algo pasa por lo mismo: hace lo que dice, las cuentas cuadran, el mismo id no lo repite, sin un dato
 * obligatorio no cambia nada, y deshacer_aurora deja todo exactamente como estaba.
 * Ejecutar: node --test tests/aurora-tools.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Ledger } = require('../js/abaco-core.js');
const { createDataService, buildView } = require('../js/abaco-data.js');
const X = require('../js/abaco-extras.js');
const F = require('../js/abaco-finance.js');
const T = require('../js/abaco-aurora-tools.js');
const A = require('../js/abaco-aurora-in.js');
const catalogo = require('./catalogo.js');

const NOW = new Date(2026, 10, 12, 12).getTime(); // jueves 12 de noviembre de 2026
const cat = (id) => T.DEFAULT_CATS.find((c) => c.id === id);

/* Un Ábaco con de todo y con más de una cosa de cada tipo, para que callar un dato sea ambiguo. Datos inventados. */
async function world({ fail = null } = {}) {
  let n = 0;
  const clock = { t: NOW };
  const ledger = new Ledger({ now: () => clock.t, uid: () => 'x' + (++n) });
  const app = {
    user_id: 'u1', user_name: 'Alma',
    categories: ['comida', 'transporte', 'hogar', 'ocio', 'salud', 'general'].map(cat).concat({ id: 'mascotas', name: 'Mascotas', icon: '🐶' }),
    subscriptions: [
      { id: 's1', name: 'Cine en casa', amount: 200, date: '2026-10-20', range: 'mensual' },
      { id: 's2', name: 'Gimnasio', amount: 90, date: '2026-11-02', range: 'semanal' },
      { id: 's3', name: 'Revista', amount: 60, date: '2026-11-25', range: 'mensual', active: false }],
    reminders: [{ id: 'r1', text: 'Pagar la luz', when: NOW + 86400000, done: false, notified: false }, { id: 'r2', text: 'Pagar el agua', when: NOW + 2 * 86400000, done: false, notified: false }],
    checklist: [{ id: 'k1', text: 'Leche', qty: '2', cat: 'super', done: false }, { id: 'k2', text: 'Pan', qty: '', cat: 'super', done: false }, { id: 'k3', text: 'Jabón', qty: '', cat: 'super', done: true }],
    kanban: [{ id: 't1', text: 'Comparar seguros', scope: 'individual', col: 'todo' }, { id: 't2', text: 'Juntar recibos', scope: 'individual', col: 'doing' }],
    extras: { decisions: [{ id: 'd1', title: 'Audífonos', amount: 900, reason: '', kind: 'compra', ts: NOW - 100 * 86400000, verdict: null, answeredAt: null, snoozeUntil: 0 }, { id: 'd2', title: 'Chamarra', amount: 700, reason: '', kind: 'compra', ts: NOW - 99 * 86400000, verdict: null, answeredAt: null, snoozeUntil: 0 }],
      pacts: [{ id: 'p1', title: 'Cocinar los lunes', createdAt: NOW, log: [] }, { id: 'p2', title: 'Sin envíos', createdAt: NOW, log: [] }] }
  };
  const commits = [];
  const store = { fail, async commit(l, a) { if (store.fail) throw store.fail; commits.push(JSON.stringify({ l: l.toJSON(), a })); } };
  const data = createDataService({ ledger, app, store });
  const L = ledger;
  const nomina = L.createAccount({ name: 'Nómina', balance: 9000 });
  L.createAccount({ name: 'Efectivo', type: 'efectivo', balance: 800 });
  L.createAccount({ name: 'Vales', type: 'otro' });
  const oro = L.createCard({ name: 'Oro', limit: 20000 });
  L.createCard({ name: 'Azul', limit: 5000 });
  L.cardCharge({ cardId: oro.id, amount: 300, description: 'Zapatos' });
  const tele = L.msiPurchase({ cardId: oro.id, concept: 'Tele', total: 1200, months: 4, purchaseDate: '2026-10-05' });
  L.msiPurchase({ cardId: oro.id, concept: 'Silla', total: 600, months: 3, purchaseDate: '2026-10-28' });
  L.msiPayInstallment({ planId: tele.id, number: 1, accountId: nomina.id });
  L.expense({ amount: 85, description: 'Tacos', category: 'comida', accountId: nomina.id });
  L.expense({ amount: 120, description: 'Tacos', category: 'comida', accountId: nomina.id });
  L.income({ amount: 400, description: 'Venta', type: 'extra', accountId: nomina.id });
  L.loan({ name: 'Lavadero', principal: 6000, annualRate: 12, term: 12, payDay: 20 });
  L.loan({ name: 'Caja', principal: 1000, term: 2 });
  L.lend({ person: 'Juan Pérez', concept: 'comida', amount: 150, accountId: nomina.id });
  L.lend({ person: 'Juan Ruiz', concept: 'pasaje', amount: 40, accountId: nomina.id });
  L.createGoal({ name: 'Viaje', amount: 500, type: 'target', target: 3000, due: '2027-03-01', accountId: nomina.id });
  L.createGoal({ name: 'Emergencias', amount: 200, accountId: nomina.id });
  const cetes = L.invest({ name: 'CETES', amount: 1000, rate: 10, accountId: nomina.id });
  L.invest({ name: 'Fondo', amount: 300, accountId: nomina.id });
  L.accrue({ holdingId: cetes.id, amount: 25 });
  L.setBudget({ category: 'comida', amount: 1500 });
  L.setBudget({ category: 'ocio', amount: 600 });
  let k = 0;
  const w = {
    data, commits, store, clock,
    run: (tool, args = {}, id = 'o' + (++k)) => T.run(data, { id, tool, args }),
    view: () => data.view(), app: () => data.current().app, ledger: () => data.current().ledger,
    bal: (name) => data.view().accounts.find((a) => a.name === name && !a.internal).balance,
    /* Todo lo que la persona puede ver, sin la lista de órdenes de Aurora. */
    state() {
      const { ledger: l, app: a } = data.current();
      const { auroraLog, ...rest } = JSON.parse(JSON.stringify(a));
      const { app: _, ...v } = buildView(l, a);
      return JSON.parse(JSON.stringify({ v, a: { ...rest, extras: { ...X.normalize(rest.extras), finance: F.of(rest.extras) } } }));
    }
  };
  return w;
}

/* tool -> { args, check(w, r, before) }. `free`: datos obligatorios que se pueden callar sin que sea un error (se dice por qué). */
const WRITES = {
  registrar_gasto: { args: { monto: '75.50', que: 'camión', cuenta: 'efectivo' }, check(w, r) {
    assert.equal(w.bal('Efectivo'), 724.5);
    assert.equal(w.view().expenses.find((e) => e.description === 'camión').category, 'transporte', 'adivina la categoría');
    assert.match(r.message, /75\.5 de camión en Transporte, con Efectivo\. Te quedan \$724\.5 en Efectivo/);
  } },
  registrar_ingreso: { args: { monto: 1000, que: 'Quincena', cuenta: 'nómina' }, check(w) { assert.equal(w.view().incomes.find((i) => i.description === 'Quincena').type, 'salario'); } },
  registrar_varios: { args: { movimientos: '85 tortas; $1,040 de despensa; +500 venta de libros', cuenta: 'nomina' }, check(w, r, b) {
    assert.equal(w.view().totals.available, b.v.totals.available - 85 - 1040 + 500);
    assert.deepEqual(w.view().expenses.slice(-2).map((e) => [e.description, e.amount]), [['tortas', 85], ['despensa', 1040]]);
    assert.match(r.message, /Anoté 3 movimientos/);
  } },
  corregir_movimiento: { args: { movimiento: 'tacos 85', monto: 95, categoria: 'ocio', cuenta: 'oro' }, check(w, r, b) {
    const e = w.view().expenses.find((x) => x.amount === 95);
    assert.equal(e.category, 'ocio');
    assert.equal(w.view().cards[0].balance, b.v.cards[0].balance + 95, 'ahora es de la tarjeta');
    assert.equal(w.view().totals.available, b.v.totals.available + 85);
    assert.equal(w.view().expenses.length, b.v.expenses.length);
    assert.ok(!w.view().historial.some((x) => x.type === 'reversa'), 'corregir no deja un movimiento extra a la vista');
  } },
  borrar_movimiento: { args: { movimiento: 'tacos 120' }, check(w, r, b) { assert.equal(w.view().expenses.length, b.v.expenses.length - 1); assert.equal(w.view().totals.available, b.v.totals.available + 120); } },
  crear_cuenta: { args: { nombre: 'Nu', tipo: 'débito', saldo: 250 }, check(w) { assert.equal(w.bal('Nu'), 250); } },
  cambiar_cuenta: { args: { cuenta: 'efectivo', nombre: 'Cartera', saldo: 640 }, check(w, r) { assert.equal(w.bal('Cartera'), 640); assert.match(r.message, /de \$800 a \$640/); } },
  quitar_cuenta: { args: { cuenta: 'vales' }, check(w) { assert.ok(!w.view().accounts.some((a) => a.name === 'Vales')); } },
  traspasar: { args: { monto: 100, desde: 'nomina', hacia: 'efectivo' }, check(w) { assert.equal(w.bal('Efectivo'), 900); } },
  crear_tarjeta: { args: { nombre: 'Verde', limite: 7000 }, check(w) { assert.equal(w.view().cards.find((c) => c.name === 'Verde').limit, 7000); } },
  cambiar_tarjeta: { args: { tarjeta: 'azul', limite: 8000, nombre: 'Azul clásica' }, check(w) { assert.equal(w.view().cards.find((c) => c.name === 'Azul clásica').limit, 8000); } },
  pagar_tarjeta: { args: { tarjeta: 'oro', cuenta: 'nomina' }, check(w, r, b) { assert.equal(w.view().cards[0].balance, b.v.cards[0].balance - 300, 'todo lo que no es a meses'); } },
  quitar_tarjeta: { args: { tarjeta: 'azul' }, check(w) { assert.ok(!w.view().cards.some((c) => c.name === 'Azul')); } },
  crear_compra_a_meses: { args: { que: 'Lavadora', total: 9000, meses: 9, tarjeta: 'azul', ya_pagadas: 2 }, check(w, r) {
    const p = w.view().msiPlans.find((x) => x.concept === 'Lavadora');
    assert.equal(p.installments.filter((i) => !i.paid).length, 7);
    assert.match(r.message, /\$1,000 al mes/);
  } },
  pagar_mensualidad: { args: { compra: 'tele', cuenta: 'nomina' }, check(w, r, b) { assert.equal(w.view().msiPlans[0].installments[1].paid, true); assert.equal(w.view().totals.available, b.v.totals.available - 300); } },
  desmarcar_mensualidad: { args: { compra: 'tele' }, check(w, r, b) { assert.equal(w.view().msiPlans[0].installments[0].paid, false); assert.equal(w.view().totals.available, b.v.totals.available + 300); } },
  crear_suscripcion: { args: { nombre: 'Música', monto: '129', cada: 'mensual', proximo_cobro: '15', cuenta: 'oro' }, check(w, r) {
    const s = w.app().subscriptions.find((x) => x.name === 'Música');
    assert.deepEqual([s.amount, s.range, s.date, s.accountId], [129, 'mensual', '2026-11-15', w.view().cards[0].id]);
    assert.match(r.message, /Música, \$129 al mes, se cobra el 15 de noviembre, con Oro/);
  } },
  cambiar_suscripcion: { args: { suscripcion: 'cine', monto: 239, cada: 'anual' }, check(w) { const s = w.app().subscriptions[0]; assert.deepEqual([s.amount, s.range], [239, 'anual']); } },
  pausar_suscripcion: { args: { suscripcion: 'gimnasio' }, check(w) { assert.equal(w.app().subscriptions[1].active, false); } },
  reanudar_suscripcion: { args: { suscripcion: 'revista' }, free: ['suscripcion'], check(w) { assert.notEqual(w.app().subscriptions[2].active, false); } },   // solo hay una en pausa
  quitar_suscripcion: { args: { suscripcion: 'cine en casa' }, check(w) { assert.deepEqual(w.app().subscriptions.map((s) => s.id), ['s2', 's3']); } },
  crear_deuda: { args: { nombre: 'Compu', monto: 3000, mensualidad: 500, dia_de_pago: 8, cuenta: 'nomina' }, check(w, r, b) {
    const l = w.view().loans.find((x) => x.name === 'Compu');
    assert.deepEqual([l.current, l.payment, l.term, l.payDay], [3000, 500, 6, 8]);
    assert.equal(w.view().totals.available, b.v.totals.available + 3000);
  } },
  cambiar_deuda: { args: { deuda: 'caja', dia_de_pago: '28', mensualidad: 250 }, check(w) { const l = w.view().loans[1]; assert.deepEqual([l.payDay, l.payment, l.current], [28, 250, 1000]); } },
  abonar_deuda: { args: { deuda: 'lavadero', monto: 1060, cuenta: 'nomina' }, check(w, r) { assert.equal(w.view().loans[0].current, 5000); assert.match(r.message, /\$60 de intereses\); te falta \$5,000/); } },
  quitar_deuda: { args: { deuda: 'lavadero' }, check(w) { assert.deepEqual(w.view().loans.map((l) => l.name), ['Caja']); } },
  prestar_dinero: { args: { persona: 'Ana', monto: 200, concepto: 'cena', cuenta: 'efectivo' }, check(w) { assert.equal(w.view().debtors.find((d) => d.person === 'Ana').remaining, 200); assert.equal(w.bal('Efectivo'), 600); } },
  registrar_cobro: { args: { persona: 'juan perez', monto: 50, cuenta: 'efectivo' }, check(w) { assert.equal(w.view().debtors[0].remaining, 100); assert.equal(w.bal('Efectivo'), 850); } },
  quitar_me_deben: { args: { persona: 'juan ruiz' }, check(w) { assert.equal(w.view().debtors.length, 1); } },
  crear_sobre: { args: { categoria: 'mascotas', monto: 400 }, check(w) { assert.equal(w.view().budgets.find((x) => x.category === 'mascotas').amount, 400); } },
  cambiar_sobre: { args: { sobre: 'comida', monto: 1800 }, check(w, r) { assert.equal(w.view().budgets[0].amount, 1800); assert.match(r.message, /de \$1,500 a \$1,800/); } },
  mover_entre_sobres: { args: { desde: 'comida', hacia: 'ocio', monto: 200, nota: 'concierto' }, check(w) { assert.deepEqual(w.view().budgets.map((x) => x.amount), [1300, 800]); assert.equal(w.app().extras.borrows.length, 1); } },
  quitar_sobre: { args: { sobre: 'comida' }, check(w) { assert.deepEqual(w.view().budgets.map((x) => x.category), ['ocio']); } },
  crear_ahorro: { args: { nombre: 'Regalos', monto: 150, cuenta: 'efectivo' }, check(w) { assert.equal(w.view().savings.find((g) => g.name === 'Regalos').current, 150); assert.equal(w.bal('Efectivo'), 650); } },
  crear_meta: { args: { nombre: 'Bici', monto: 4000, fecha: '2027-02-15', apartado: 1000 }, check(w, r, b) {
    const g = w.view().savings.find((x) => x.name === 'Bici');
    assert.deepEqual([g.type, g.target, g.current, g.due], ['target', 4000, 1000, '2027-02-15']);
    assert.equal(w.view().totals.available, b.v.totals.available, 'sin cuenta, lo apartado no se descuenta');
  } },
  apartar_ahorro: { args: { ahorro: 'viaje', monto: 250, cuenta: 'nomina' }, check(w, r) { assert.equal(w.view().savings[0].current, 750); assert.match(r.message, /llevas \$750 de \$3,000/); } },
  cambiar_meta: { args: { meta: 'viaje', monto: 3500, fecha: '2027-04-01' }, check(w) { const g = w.view().savings[0]; assert.deepEqual([g.target, g.due, g.current], [3500, '2027-04-01', 500]); } },
  quitar_ahorro: { args: { ahorro: 'viaje' }, check(w, r, b) { assert.equal(w.view().savings.length, 1); assert.equal(w.view().totals.available, b.v.totals.available + 500); } },
  crear_inversion: { args: { nombre: 'Oro físico', monto: 600, tasa: 5, cuenta: 'nomina' }, check(w) { assert.equal(w.view().investments[2].current, 600); } },
  registrar_rendimiento: { args: { donde: 'cetes', monto: 12.5 }, check(w) { assert.equal(w.view().investments[0].current, 1037.5); } },
  quitar_inversion: { args: { inversion: 'cetes' }, check(w, r, b) { assert.equal(w.view().investments.length, 1); assert.equal(w.view().totals.available, b.v.totals.available + 1000); assert.equal(w.view().totals.netWorth, b.v.totals.netWorth - 25, 'el rendimiento se va con ella'); } },
  crear_categoria: { args: { nombre: 'Taller mecánico', icono: '🔧' }, check(w) { assert.deepEqual(w.app().categories.at(-1), { id: 'taller-mecanico', name: 'Taller mecánico', icon: '🔧' }); } },
  quitar_categoria: { args: { categoria: 'mascotas' }, check(w) { assert.equal(w.app().categories.length, 6); } },
  crear_recordatorio: { args: { que: 'Pagar predial', fecha: '2026-11-20', hora: '8:30' }, check(w, r) {
    const rem = w.app().reminders.at(-1);
    assert.equal(rem.when, new Date(2026, 10, 20, 8, 30).getTime());
    assert.deepEqual(r.alarms, [{ id: rem.id, text: 'Pagar predial', when: rem.when }], 'también se programa el aviso');
  } },
  completar_recordatorio: { args: { recordatorio: 'luz' }, check(w, r) { assert.equal(w.app().reminders[0].done, true); assert.deepEqual(r.alarms, [{ id: 'r1', cancel: true }]); } },
  quitar_recordatorio: { args: { recordatorio: 'agua' }, check(w, r) { assert.equal(w.app().reminders.length, 1); assert.deepEqual(r.alarms, [{ id: 'r2', cancel: true }]); } },
  agregar_a_la_lista: { args: { productos: 'arroz; café molido', seccion: 'despensa' }, check(w) { assert.deepEqual(w.app().checklist.slice(-2).map((p) => [p.text, p.cat, p.done]), [['arroz', 'despensa', false], ['café molido', 'despensa', false]]); } },
  marcar_comprado: { args: { producto: 'leche' }, check(w) { assert.equal(w.app().checklist[0].done, true); } },
  quitar_de_la_lista: { args: { producto: 'pan' }, check(w) { assert.deepEqual(w.app().checklist.map((p) => p.id), ['k1', 'k3']); } },
  crear_tarea: { args: { tarea: 'Revisar comisiones' }, check(w) { assert.equal(w.app().kanban.at(-1).col, 'todo'); } },
  cambiar_tarea: { args: { tarea: 'seguros', estado: 'en curso' }, check(w) { assert.equal(w.app().kanban[0].col, 'doing'); } },
  quitar_tarea: { args: { tarea: 'recibos' }, check(w) { assert.equal(w.app().kanban.length, 1); } },
  guardar_decision: { args: { que: 'Consola', monto: 8000, por_que: 'ya tengo una', compro: 'no' }, check(w) { assert.equal(w.app().extras.decisions.at(-1).kind, 'no-compre'); } },
  responder_decision: { args: { decision: 'audifonos', respuesta: 'sí' }, check(w) { assert.equal(w.app().extras.decisions[0].verdict, 'si'); } },
  quitar_decision: { args: { decision: 'chamarra' }, check(w) { assert.equal(w.app().extras.decisions.length, 1); } },
  crear_pacto: { args: { pacto: 'Caminar al trabajo' }, check(w) { assert.equal(w.app().extras.pacts.length, 3); } },
  anotar_pacto: { args: { pacto: 'cocinar', cumplido: true }, check(w) { assert.equal(w.app().extras.pacts[0].log[0].ok, true); } },
  quitar_pacto: { args: { pacto: 'envios' }, check(w) { assert.equal(w.app().extras.pacts.length, 1); } },
  configurar_finanzas: { args: { dias_de_pago: '10 y 24', monto_de_pago: 4000, dia_extra: 3, monto_extra: 500, colchon: 450, ahorro_por_pago: '10%', dinero_para_gastar: 900, gastar_hasta: 'pago' }, check(w, r) {
    assert.deepEqual(F.of(w.app().extras), {
      payDays: [10, 24], payAmount: 4000, extra: { day: 3, amount: 500 }, cushion: 450, savePerPay: { kind: 'percent', value: 10 },
      spending: { amount: 900, from: NOW, until: new Date(2026, 10, 24).getTime() - 1 }
    });
    assert.match(r.message, /10 y 24/);
  } },
  cambiar_ajustes: { args: { tono: 'directo', pausa: 'no', silencio: 'sí', unidad: 'cine' }, check(w) { const p = w.app().extras.prefs; assert.deepEqual([p.tone, p.pause, p.unitId], ['directo', false, 'cine']); assert.ok(p.silenceUntil > NOW); } },
  deshacer_aurora: { own: true }   // tiene sus propias pruebas abajo
};

const READS = {
  ver_resumen: [{}, /Disponible: \$[\d,.]+\. Libre: .*quitando \$300 de colchón/], ver_cuentas: [{}, /Efectivo \$800.*Oro debes/],
  ver_movimientos: [{ texto: 'tacos' }, /^2 movimientos: gastos \$205/], ver_compras_a_meses: [{}, /Tele: faltan 3 de 4, la siguiente de \$300/],
  ver_suscripciones: [{}, /Cine en casa, \$200 al mes, se cobra el 20 de noviembre.*Revista.*en pausa/], ver_deudas: [{}, /Lavadero \$6,000.*el siguiente el 20 de noviembre/],
  ver_me_deben: [{}, /Te deben \$190/], ver_sobres: [{}, /Comida: \$205 de \$1,500, quedan \$1,295/], ver_ahorros_y_metas: [{}, /Viaje: llevas \$500 de \$3,000, para el 1 de marzo de 2027/],
  ver_inversiones: [{}, /CETES \$1,025 al 10% anual/], ver_categorias: [{}, /Comida \$205/], ver_recordatorios: [{}, /Pagar la luz, el 13 de noviembre a las 12:00/],
  ver_lista_de_compras: [{}, /Falta comprar: Leche \(2\) y Pan\./], ver_tareas: [{}, /Por hacer: Comparar seguros\. En curso: Juntar recibos/], ver_decisiones: [{}, /Audífonos, \$900/], ver_pactos: [{}, /sin anotar/],
  ver_finanzas: [{}, /No has dicho qué días cobras.*Colchón: \$300/], ver_lo_que_viene: [{ dias: 10 }, /Gimnasio \$90 el 16 de noviembre; Cine en casa.*Lavadero/],
  simular_compra: [{ monto: 500, que: 'unos tenis' }, /^Sí alcanza para unos tenis/], simular_deuda: [{ deuda: 'lavadero', extra: 500 }, /se termina en \d+ meses en vez de 1[23]/],
  simular_meta: [{ monto: 1000, por_pago: 300 }, /¿Qué días del mes cobras\?/, 'pregunta'], simular_inversion: [{ inicial: 1000, tasa: 10, anos: 1 }, /tendrías \$1,104\.71/],
  simular_cancelar_suscripcion: [{ suscripcion: 'gimnasio' }, /\$390 al mes, \$4,680 al año/]
};

test('el catálogo completo cumple el contrato y cada herramienta tiene su prueba', () => {
  const list = T.catalog();
  assert.ok(list.length > 70);
  assert.equal(new Set(list.map((t) => t.name)).size, list.length, 'nombres sin repetir');
  for (const t of list) {
    assert.match(t.name, /^[a-z]+(_[a-z]+)*$/);
    assert.ok(t.description && !t.description.endsWith('.'), t.name);
    for (const [k, v] of Object.entries(t.params)) assert.ok(/^[a-z_]+$/.test(k) && typeof v === 'string' && v, t.name + '.' + k);
    if (t.effect === 'read') { assert.ok(READS[t.name], 'falta la prueba de ' + t.name); assert.equal(t.kind, undefined); continue; }
    assert.equal(t.effect, 'write', t.name);
    assert.ok(['create', 'change', 'delete'].includes(t.kind), t.name);
    assert.equal(t.undo, true, t.name + ' no dice que se puede deshacer');
    assert.ok(WRITES[t.name], 'falta la prueba de ' + t.name);
    assert.equal(t.kind === 'delete', /^(quitar|borrar)_/.test(t.name), t.name + ': lo que borra se llama quitar_ o borrar_, y pide el sí');
    if (t.kind === 'delete') {
      assert.match(t.confirm, /^¿.{5,190}\?$/, t.name);
      for (const [, k] of t.confirm.matchAll(/\{(\w+)\}/g)) assert.ok(t.params[k] && !t.params[k].startsWith('(opcional)'), t.name + ': la pregunta usa un dato que puede no llegar');
    }
  }
  for (const name of [...Object.keys(READS), ...Object.keys(WRITES)]) assert.ok(list.some((t) => t.name === name), name + ' tiene prueba pero no existe');
});

test('aurora-tools.json (lo que Android entrega sin abrir la app) es el catálogo de verdad', () => {
  assert.equal(fs.readFileSync(catalogo.FILE, 'utf8'), catalogo.text(), 'corre: node tests/catalogo.js');
  assert.deepEqual(JSON.parse(catalogo.text()).tools, T.catalog());
  const gradle = fs.readFileSync(path.resolve(__dirname, '..', 'app', 'build.gradle.kts'), 'utf8');
  assert.match(gradle, /rootProject\.file\("aurora-tools\.json"\)/, 'viaja dentro del APK');
});

for (const [name, c] of Object.entries(WRITES)) {
  if (c.own) continue;
  test(name + ': hace lo que dice, no se repite, pregunta si falta algo y se deshace exacto', async () => {
    const w = await world();
    const before = w.state();
    const def = T.catalog().find((t) => t.name === name);

    for (const k of Object.keys(def.params).filter((p) => !def.params[p].startsWith('(opcional)') && !(c.free || []).includes(p))) {
      assert.ok(k in c.args, 'el caso no usa el dato obligatorio ' + k);
      const r = await w.run(name, { ...c.args, [k]: '' });
      assert.equal(r.ok, false, 'sin ' + k + ' debió preguntar');
      assert.match(r.error, /[?.]$/);
      assert.deepEqual(w.state(), before, 'sin ' + k + ' no debe cambiar nada');
    }
    assert.equal(w.commits.length, 0, 'preguntar no guarda');

    const r = await w.run(name, c.args, 'orden');
    assert.equal(r.ok, true, r.error);
    assert.ok(r.message.length > 5 && r.message.length < 400);
    c.check(w, r, before);
    const after = w.state();
    assert.notDeepEqual(after, before);
    assert.equal(w.ledger().verify().ok, true);
    const t = w.view().totals;
    assert.equal(t.netWorth, Math.round((t.assets - t.debt) * 100) / 100);
    assert.equal(w.commits.length, 1, 'un solo guardado, con todo');

    const again = await w.run(name, c.args, 'orden');
    assert.deepEqual(again, { ok: true, message: r.message });
    assert.deepEqual(w.state(), after, 'el mismo id no la repite');
    assert.equal(w.commits.length, 1);

    const u = await w.run('deshacer_aurora', { orden: 'orden' });
    assert.equal(u.ok, true, u.error);
    assert.deepEqual(w.state(), before, 'queda exactamente como estaba');
    assert.equal(w.ledger().verify().ok, true);

    const twice = await w.run('deshacer_aurora', { orden: 'orden' });
    assert.equal(twice.ok, false);
    assert.match(twice.error, /ya estaba deshecho/);

    // lo guardado abre igual: movimientos, datos y lista de órdenes
    const saved = JSON.parse(w.commits.at(-1));
    assert.equal(Ledger.fromJSON(saved.l).verify().ok, true);
    assert.equal(saved.a.auroraLog.orders.length, 1);
  });
}

for (const [name, [args, expected, asks]] of Object.entries(READS)) {
  test(name + ': contesta sin cambiar nada', async () => {
    const w = await world();
    const before = w.state();
    const r = await w.run(name, args);
    assert.equal(r.ok, !asks, r.error);
    assert.match(r.message || r.error, expected);
    assert.deepEqual(w.state(), before);
    assert.equal(w.commits.length, 0);
  });
}

/* ---------- lo ambiguo y lo mal dicho ---------- */

test('lo ambiguo o imposible se pregunta y no cambia nada', async () => {
  const w = await world();
  const before = w.state();
  const cases = [
    ['registrar_cobro', { persona: 'juan', cuenta: 'efectivo' }, /Hay dos así: ¿Juan Pérez \(comida \$150\) o Juan Ruiz \(pasaje \$40\)\?/],
    ['corregir_movimiento', { movimiento: 'tacos', monto: 90 }, /Hay dos así: ¿Tacos, \$\d+ del 12 de noviembre o Tacos/],
    ['corregir_movimiento', { movimiento: 'tacos 85' }, /¿Qué le corrijo/],
    ['borrar_movimiento', { movimiento: 'gasolina' }, /No encontré «gasolina»/],
    ['registrar_gasto', { monto: 50, que: 'pan' }, /¿Cuál cuenta: /],
    ['registrar_gasto', { monto: 'mucho', que: 'pan', cuenta: 'efectivo' }, /No entendí el monto «mucho»/],
    ['registrar_gasto', { monto: -5, que: 'pan', cuenta: 'efectivo' }, /No entendí el monto/],
    ['registrar_gasto', { monto: 99999999, que: 'pan', cuenta: 'efectivo' }, /demasiado grande/],
    ['registrar_gasto', { monto: 50, que: 'pan', cuenta: 'efectivo', fecha: '2026-11-31' }, /No entendí la fecha/],
    ['registrar_gasto', { monto: 50, que: 'pan', cuenta: 'efectivo', fecha: '2026-12-01' }, /todavía no llega/],
    ['registrar_gasto', { monto: 5000, que: 'pan', cuenta: 'efectivo' }, /insuficiente en Efectivo/],
    ['registrar_varios', { movimientos: '50 pan; leche; 30 huevo', cuenta: 'efectivo' }, /No entendí el monto de «leche»/],
    ['registrar_varios', { movimientos: '500 pan; 400 leche', cuenta: 'efectivo' }, /insuficiente/],
    ['registrar_varios', { movimientos: '10 pan;'.repeat(80), cuenta: 'efectivo' }, /dos partes/],
    ['crear_suscripcion', { nombre: 'Gimnasio', monto: 100, proximo_cobro: '3' }, /Ya tienes Gimnasio, \$90 cada semana/],
    ['crear_suscripcion', { nombre: 'Radio', monto: 100, cada: 'diario', proximo_cobro: '3' }, /¿Mensual, quincenal, semanal, anual o pago\?/],
    ['crear_sobre', { categoria: 'astronautas', monto: 100 }, /No tienes la categoría «astronautas»/],
    ['crear_sobre', { categoria: 'comida', monto: 100 }, /Ya tienes el sobre/],
    ['mover_entre_sobres', { desde: 'ocio', hacia: 'comida', monto: 5000 }, /solo tiene/],
    ['quitar_categoria', { categoria: 'comida' }, /categoría base/],
    ['quitar_cuenta', { cuenta: 'efectivo' }, /todavía tiene \$800/],
    ['quitar_tarjeta', { tarjeta: 'oro' }, /todavía debes/],
    ['pagar_tarjeta', { tarjeta: 'oro', monto: 900, cuenta: 'nomina' }, /a meses/],
    ['crear_recordatorio', { que: 'x', fecha: 'hoy', hora: '07:00' }, /ya pasó/],
    ['crear_deuda', { nombre: 'Tasa', monto: 10000, tasa: 60, mensualidad: 400 }, /ni para los intereses/],
    ['configurar_finanzas', { dias_de_pago: '40' }, /del 1 al 31/],
    ['configurar_finanzas', { colchon: 500, dias_de_pago: 'viernes' }, /del 1 al 31/],
    ['configurar_finanzas', {}, /¿Qué quieres cambiar/],
    ['registrar_gasto', { monto: 5, que: 'pan', cuenta: 'efectivo', propina: 1 }, /no acepta propina/],
    ['borrar_todo', {}, /no sabe hacer/]
  ];
  for (const [tool, args, re] of cases) {
    const r = await w.run(tool, args);
    assert.equal(r.ok, false, tool + ' ' + JSON.stringify(args));
    assert.match(r.error, re);
  }
  assert.deepEqual(w.state(), before);
  assert.equal(w.commits.length, 0);
  assert.equal((await T.run(w.data, { tool: 'crear_pacto', args: { pacto: 'x' } })).ok, false, 'sin id no cambia nada');
});

test('los datos llegan como texto, número o sí/no', async () => {
  const w = await world();
  assert.equal((await w.run('registrar_gasto', { monto: '80', que: 'pan', cuenta: 'efectivo' })).ok, true);
  assert.equal((await w.run('registrar_gasto', { monto: 80, que: 12, cuenta: 'efectivo' })).ok, true);
  assert.equal((await w.run('registrar_gasto', { monto: '$1,280.50 pesos', que: 'súper', cuenta: 'nómina', fecha: 'ayer' })).ok, true);
  assert.equal(w.bal('Efectivo'), 640);
  const e = w.view().expenses.at(-1);
  assert.equal(e.amount, 1280.5);
  assert.equal(new Date(e.created_at).getDate(), 11);
});

test('un guardado que falla no deja nada a medias', async () => {
  const w = await world();
  const before = w.state();
  w.store.fail = Object.assign(new Error('disco lleno'), { name: 'StorageError', code: 'WRITE_FAILED' });
  const r = await w.run('registrar_gasto', { monto: 80, que: 'pan', cuenta: 'efectivo' }, 'g');
  assert.equal(r.ok, false);
  assert.match(r.error, /No se pudo guardar/);
  assert.deepEqual(w.state(), before);
  w.store.fail = null;
  assert.equal((await w.run('registrar_gasto', { monto: 80, que: 'pan', cuenta: 'efectivo' }, 'g')).ok, true, 'el mismo id sí puede hacerlo después');
});

test('ya se debía: prestar_dinero con cuenta «ninguna» no descuenta nada', async () => {
  const w = await world();
  const available = w.view().totals.available;
  const r = await w.run('prestar_dinero', { persona: 'Ana', monto: 90, cuenta: 'ninguna' });
  assert.match(r.message, /No lo desconté/);
  assert.equal(w.view().totals.available, available);
  assert.equal(w.view().debtors.at(-1).remaining, 90);
});

/* ---------- deshacer ---------- */

test('deshacer sin decir cuál quita lo último; la segunda vez dice que ya estaba y no sigue con lo anterior', async () => {
  const w = await world();
  await w.run('crear_pacto', { pacto: 'Uno' }, 'a');
  const middle = w.state();
  await w.run('registrar_gasto', { monto: 10, que: 'pan', cuenta: 'efectivo' }, 'b');
  assert.equal((await w.run('deshacer_aurora', {}, 'u1')).ok, true);
  assert.deepEqual(w.state(), middle);
  const retry = await w.run('deshacer_aurora', {}, 'u1');
  assert.equal(retry.ok, true, 'el mismo id repite la respuesta');
  assert.deepEqual(w.state(), middle, 'y no deshace otra cosa');
  const second = await w.run('deshacer_aurora', {}, 'u2');
  assert.equal(second.ok, false);
  assert.match(second.error, /ya estaba deshecho.*Lo anterior fue: pacto Uno/);
  assert.equal((await w.run('deshacer_aurora', { orden: 'anterior' }, 'u3')).ok, true);
  assert.equal(w.app().extras.pacts.length, 2);
  assert.match((await w.run('deshacer_aurora', { orden: 'anterior' }, 'u4')).error, /No hay nada/);
  assert.match((await w.run('deshacer_aurora', { orden: 'zzz' }, 'u5')).error, /No encuentro esa orden/);
});

test('deshacer una orden de en medio no toca las demás', async () => {
  const w = await world();
  await w.run('registrar_gasto', { monto: 10, que: 'pan', cuenta: 'efectivo' }, 'a');
  await w.run('registrar_gasto', { monto: 20, que: 'queso', cuenta: 'efectivo' }, 'b');
  assert.equal((await w.run('deshacer_aurora', { orden: 'a' })).ok, true);
  assert.equal(w.bal('Efectivo'), 780);
  assert.deepEqual(w.view().expenses.slice(-1).map((e) => e.description), ['queso']);
});

test('lo que la persona cambió después no se pisa', async () => {
  const touch = {
    crear_suscripcion: async (w) => { w.app().subscriptions.at(-1).amount = 555; await w.data.setApp({}); },
    crear_deuda: async (w) => { await w.data.loanPayment({ loanId: w.view().loans.at(-1).id, accountId: w.view().accounts[0].id }); },
    crear_cuenta: async (w) => { await w.data.expense({ amount: 5, accountId: w.view().accounts.find((a) => a.name === 'Nu').id }); },
    apartar_ahorro: async (w) => { await w.data.updateGoal({ goalId: w.view().savings[0].id, name: 'Viaje largo' }); await w.data.deleteRecord(w.view().savings[0].id); },
    crear_meta: async (w) => { await w.data.contributeGoal({ goalId: w.view().savings.at(-1).id, amount: 5, accountId: w.view().accounts[0].id }); },
    registrar_gasto: async (w) => { await w.data.annotate(w.view().expenses.at(-1).id, { category: 'ocio' }); },
    corregir_movimiento: async (w) => { await w.data.reverse(w.view().expenses.at(-1).id); },
    cambiar_sobre: async (w) => { await w.data.setBudget({ category: 'comida', amount: 1 }); },
    configurar_finanzas: async (w) => { w.app().extras.finance.cushion = 1; await w.data.setApp({}); },
    quitar_categoria: async (w) => { w.app().categories.push({ id: 'mascotas', name: 'Mascotas', icon: '🐱' }); await w.data.setApp({}); }
  };
  for (const [name, change] of Object.entries(touch)) {
    const w = await world();
    assert.equal((await w.run(name, WRITES[name].args, 'o')).ok, true, name);
    await change(w);
    const after = w.state();
    const r = await w.run('deshacer_aurora', { orden: 'o' });
    assert.equal(r.ok, false, name);
    assert.match(r.error, /cambió después en Ábaco, así que no lo toqué/, name);
    assert.deepEqual(w.state(), after, name);
  }
});

test('si lo cambió la misma Aurora después, dice qué hay que deshacer primero', async () => {
  const w = await world();
  const start = w.state();
  await w.run('crear_suscripcion', WRITES.crear_suscripcion.args, 'a');
  await w.run('cambiar_suscripcion', { suscripcion: 'música', monto: 140 }, 'b');
  assert.match((await w.run('deshacer_aurora', { orden: 'a' })).error, /cambio en la suscripción Música\. Deshaz primero ese/);
  assert.equal((await w.run('deshacer_aurora', { orden: 'b' })).ok, true);
  assert.equal((await w.run('deshacer_aurora', { orden: 'a' })).ok, true);
  assert.deepEqual(w.state(), start);
  await w.run('registrar_gasto', { monto: 10, que: 'pan', cuenta: 'efectivo' }, 'c');
  await w.run('corregir_movimiento', { movimiento: 'el último', monto: 12 }, 'd');
  assert.match((await w.run('deshacer_aurora', { orden: 'c' })).error, /corrección de pan/);
  assert.equal((await w.run('deshacer_aurora', { orden: 'd' })).ok, true);
  assert.equal(w.bal('Efectivo'), 790);
  assert.equal((await w.run('deshacer_aurora', { orden: 'c' })).ok, true);
  assert.deepEqual(w.state(), start);
});

test('un ingreso que ya se gastó no se puede deshacer, y lo dice', async () => {
  const w = await world();
  await w.run('registrar_ingreso', { monto: 500, que: 'venta', cuenta: 'vales' }, 'a');
  await w.data.expense({ amount: 400, accountId: w.view().accounts.find((a) => a.name === 'Vales').id });
  const r = await w.run('deshacer_aurora', {});
  assert.match(r.error, /ya se usó/);
  assert.equal(w.bal('Vales'), 100);
});

test('se recuerdan al menos las últimas 20 órdenes, y la lista no crece sin fin', async () => {
  const w = await world();
  for (let i = 0; i < T.KEEP + 5; i++) assert.equal((await w.run('registrar_gasto', { monto: 1, que: 'dulce ' + i, cuenta: 'efectivo' }, 'n' + i)).ok, true);
  assert.equal(w.app().auroraLog.orders.length, T.KEEP);
  assert.ok(T.KEEP >= 20);
  assert.equal((await w.run('deshacer_aurora', { orden: 'n' + (T.KEEP + 5 - 20) })).ok, true);
  assert.equal((await w.run('deshacer_aurora', { orden: 'n0' })).ok, false);
});

test('deshacer un recordatorio borrado lo vuelve a programar; que ya haya sonado no cuenta como cambio', async () => {
  const w = await world();
  await w.run('quitar_recordatorio', { recordatorio: 'agua' }, 'a');
  assert.deepEqual((await w.run('deshacer_aurora', {})).alarms, [{ id: 'r2', text: 'Pagar el agua', when: NOW + 2 * 86400000 }]);
  await w.run('crear_recordatorio', WRITES.crear_recordatorio.args, 'b');
  w.app().reminders.at(-1).notified = true;
  await w.data.setApp({});
  assert.equal((await w.run('deshacer_aurora', { orden: 'b' })).ok, true);
});

test('lo que anota la Aurora de antes («add») también se puede deshacer con deshacer_aurora', async () => {
  const w = await world();
  const start = w.state();
  const add = { action: 'add', kind: 'gasto', amount: 50, description: 'Tacos', category: 'comida', account: 'nomina' };
  const r = await A.answer(w.data, 'v1', add, { categories: w.app().categories });
  assert.equal(r.ok, true, r.error);
  assert.ok(r.entryId, 'el puente de antes sigue contestando igual');
  const u = await w.run('deshacer_aurora', {});
  assert.match(u.message, /gasto de \$50\.00 en Tacos/);
  assert.deepEqual(w.state(), start);
  // y al revés: lo que se quitó con el «undo» de antes ya no se ofrece
  const r2 = await A.answer(w.data, 'v2', add, { categories: w.app().categories });
  assert.equal((await A.answer(w.data, 'v3', { action: 'undo', entryId: r2.entryId })).ok, true);
  assert.match((await w.run('deshacer_aurora', { orden: 'v2' })).error, /ya estaba deshecho/);
});

test('respaldos y datos viejos: sin fechas, sin lista de órdenes y sin nada de lo nuevo, todo funciona', async () => {
  const w = await world();
  const saved = w.ledger().toJSON();
  saved.goals = saved.goals.map(({ due, ...g }) => g);
  saved.loans = saved.loans.map(({ payDay, ...l }) => l);
  const old = createDataService({ ledger: Ledger.fromJSON(saved, { now: () => NOW }), app: { user_name: 'Alma', subscriptions: [{ id: 's', name: 'Radio', amount: 50, range: 'mensual', date: '2026-11-20' }] }, store: { async commit() {} } });
  for (const [name, [args, , asks]] of Object.entries(READS)) {
    if (['simular_cancelar_suscripcion', 'ver_movimientos'].includes(name)) continue;
    const r = await T.run(old, { id: name, tool: name, args });
    assert.equal(r.ok, !asks, name + ': ' + r.error);
  }
  assert.equal((await T.run(old, { id: 'c', tool: 'crear_categoria', args: { nombre: 'Taller' } })).ok, true);
  assert.deepEqual(old.current().app.categories.map((c) => c.name), ['Comida', 'Transporte', 'Hogar', 'Ocio', 'Salud', 'General', 'Taller'], 'parte de las categorías de siempre');
  assert.equal((await T.run(old, { id: 'u', tool: 'deshacer_aurora', args: {} })).ok, true);
  assert.equal(old.current().app.categories.length, 6);
});

test('docs/aurora.md nombra todas las herramientas', () => {
  const doc = fs.readFileSync(path.resolve(__dirname, '..', 'docs', 'aurora.md'), 'utf8');
  for (const t of T.catalog()) assert.ok(doc.includes('`' + t.name + '`'), t.name);
});

test('las categorías base son las mismas que las de la pantalla', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'js', 'app.js'), 'utf8');
  const list = new Function('return ' + /const DEFAULT_CATS = (\[[\s\S]*?\]);/.exec(src)[1])();
  assert.deepEqual(T.DEFAULT_CATS, list);
});

/* ---------- decidir compras con las fechas de pago ---------- */

test('simular_compra descuenta el colchón y lo que se cobra antes del siguiente pago', async () => {
  const w = await world();
  w.clock.t += 60000;   // lo gastado antes de asignar no cuenta
  await w.run('configurar_finanzas', { dias_de_pago: '10 y 24', monto_de_pago: 4000, colchon: 1000, dinero_para_gastar: 200 });
  const v = w.view();
  // las mensualidades a meses caen en diciembre; antes del 24 van el gimnasio (dos veces), el cine y la lavadero
  const r = F.free(v, w.app(), NOW);
  assert.deepEqual(r.charges.map((c) => [c.name, new Date(c.at).getDate()]), [['Gimnasio', 16], ['Cine en casa', 20], ['Lavadero', 20], ['Gimnasio', 23]]);
  assert.equal(r.free, Math.round((v.totals.available - 1000 - r.due) * 100) / 100);
  const no = await w.run('simular_compra', { monto: r.free + 1 });
  assert.match(no.message, /^No alcanza.*Faltan \$1; tu siguiente pago es el 24 de noviembre, de \$4,000\. De tu dinero para gastar solo quedan/);
  const si = await w.run('simular_compra', { monto: 100 });
  assert.match(si.message, /^Sí alcanza/);
  assert.doesNotMatch(si.message, /solo quedan/);
});

test('simular_meta con fechas de pago: cuánto por pago y cuándo se llega', async () => {
  const w = await world();
  await w.run('configurar_finanzas', { dias_de_pago: '10 y 24' });
  assert.match((await w.run('simular_meta', { meta: 'viaje' })).message, /Te faltan \$2,500: son \$357\.15 en cada uno de los 7 pagos que hay antes del 1 de marzo de 2027/);
  assert.match((await w.run('simular_meta', { monto: 1000, por_pago: 400 })).message, /llegas en 3 pagos, el 24 de diciembre/);
});
