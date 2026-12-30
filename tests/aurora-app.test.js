/* Aurora y las reglas del dinero en la app de verdad (Chromium, 390x844), con un puente de Android simulado.
 *  - Ábaco abierta: la orden la aplica la pantalla con lo que tiene en `state`, y se repinta.
 *  - Ábaco cerrada: la aplica aurora-in.html sobre la misma base.
 *  - Ajustes: días de pago, colchón, ahorro por pago y dinero para gastar.
 * Ejecutar: node --test tests/aurora-app.test.js
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const url = (f) => pathToFileURL(path.resolve(__dirname, '..', f)).href;
const CHROMIUM = process.env.ABACO_CHROMIUM || '/opt/pw-browsers/chromium';
let browser;
let context;
let page;

before(async () => { browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox'], timeout: 30000 }); });
after(async () => { if (browser) await browser.close(); });
beforeEach(async () => {
  if (context) await context.close();
  context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => {
    window.__calls = { snap: null, alarms: [], done: {} };
    window.AndroidBridge = {
      auroraShareEnabled: () => true, publishSnapshot: (j) => { window.__calls.snap = JSON.parse(j); }, setAuroraShareEnabled() {},
      scheduleLocalNotification: (id, title, body, when) => window.__calls.alarms.push(['pon', id, body, when]), cancelLocalNotification: (id) => window.__calls.alarms.push(['quita', id])
    };
    window.AuroraInBridge = { done: (id, json) => { window.__calls.done[id] = JSON.parse(json); } };
  });
});

async function load(file) {
  if (page) await page.close().catch(() => {});
  page = await context.newPage();
  page.on('pageerror', (e) => { throw e; });
  await page.goto(url(file), { waitUntil: 'load' });
}
async function open() {
  await load('index.html');
  await page.evaluate(() => window.AbacoApp.ready);
}
async function register() {
  await page.fill('#userName', 'Alma');
  await page.click('#btnRegister');
  await page.waitForFunction(() => !!state.user_id);
  if (await page.isVisible('#btnSkipWalletQuiz')) await page.click('#btnSkipWalletQuiz');
  await page.evaluate(() => AbacoApp.persistApp());
}
const order = (id, tool, args = {}) => page.evaluate(async ([id, tool, args]) => {
  await AbacoAuroraIn.handle(id, JSON.stringify({ action: 'run', tool, args }));
  return window.__calls.done[id];
}, [id, tool, args]);
const go = (name) => page.evaluate((n) => goPanel(n), name);
async function answer(values) {
  await page.waitForSelector('.abaco-dialog');
  for (const [id, v] of Object.entries(values)) {
    if (await page.$eval('#dlg-' + id, (el) => el.tagName) === 'SELECT') await page.selectOption('#dlg-' + id, String(v));
    else await page.fill('#dlg-' + id, String(v));
  }
  await page.click('.abaco-dialog-actions .btn:last-child');
  await page.waitForSelector('.abaco-dialog', { state: 'detached' });
}
async function setting(row, link, values) {
  await go('config');
  await page.click('[data-x="cfg"][data-v="' + row + '"]');
  await page.click('#calmSheet [data-x="fin"][data-v="' + link + '"]');
  await answer(values);
}

test('Ábaco abierta: la orden cambia la pantalla, la copia y la base; no pisa lo que aún no se guardaba', async () => {
  await open();
  await register();
  await go('suscripciones');
  // algo que la persona acaba de cambiar en pantalla y todavía no llega a la base
  await page.evaluate(() => { state.subscriptions.push({ id: 'mia', name: 'Gimnasio', amount: 90, range: 'mensual', date: '2026-11-20' }); state.extras.prefs.tone = 'directo'; });
  const r = await order('o1', 'crear_suscripcion', { nombre: 'Música', monto: 129, proximo_cobro: '15' });
  assert.equal(r.ok, true, r.error);
  assert.match(await page.textContent('#subList'), /Gimnasio[\s\S]*Música|Música[\s\S]*Gimnasio/);
  assert.deepEqual(await page.evaluate(() => window.__calls.snap.subscriptions.map((s) => s.name)), ['Gimnasio', 'Música']);
  assert.equal(await page.evaluate(() => window.__calls.snap.v2), true);
  // una consulta no repinta lo que se está viendo
  await page.evaluate(() => { document.getElementById('subList').dataset.x = '1'; document.getElementById('subList').innerHTML = 'intacto'; });
  assert.match((await order('q1', 'ver_suscripciones')).message, /Música/);
  assert.equal(await page.textContent('#subList'), 'intacto');
  // lo que la persona haga después se guarda junto con lo de Aurora
  await page.evaluate(() => { togglePauseSubscription('mia'); return AbacoApp.persistApp(); });
  await open();
  assert.deepEqual(await page.evaluate(() => state.subscriptions.map((s) => [s.name, s.active === false])), [['Gimnasio', true], ['Música', false]]);
  assert.equal(await page.evaluate(() => state.extras.prefs.tone), 'directo');
  // la lista de órdenes también sobrevive: el mismo id no repite y se puede deshacer
  assert.deepEqual(await order('o1', 'crear_suscripcion', { nombre: 'Música', monto: 129, proximo_cobro: '15' }), r);
  assert.equal((await order('o2', 'deshacer_aurora')).ok, true);
  assert.deepEqual(await page.evaluate(() => state.subscriptions.map((s) => s.name)), ['Gimnasio']);
});

test('Ábaco abierta: un gasto de Aurora mueve el saldo y se deshace desde la voz', async () => {
  await open();
  await register();
  await order('a', 'cambiar_cuenta', { cuenta: 'efectivo', saldo: 500 });
  const r = await order('b', 'registrar_gasto', { monto: 60, que: 'tacos', cuenta: 'efectivo' });
  assert.match(r.message, /Te quedan \$440/);
  assert.equal(await page.evaluate(() => state.accounts.find((a) => a.name === 'Efectivo').balance), 440);
  await order('c', 'deshacer_aurora');
  assert.equal(await page.evaluate(() => state.accounts.find((a) => a.name === 'Efectivo').balance), 500);
  assert.equal(await page.evaluate(() => state.historial.length), 1, 'el movimiento deshecho no deja rastro en la lista');
});

test('Ábaco cerrada: la página invisible usa la misma base, programa el aviso y deja lista la copia', async () => {
  await open();
  await register();
  await page.evaluate(() => AbacoApp.persistApp());
  await load('aurora-in.html');
  const r = await order('h1', 'crear_recordatorio', { que: 'Pagar la luz', fecha: 'mañana', hora: '08:00' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.alarms, undefined, 'eso es asunto del teléfono, no de la respuesta');
  const alarms = await page.evaluate(() => window.__calls.alarms);
  assert.deepEqual(alarms.map((a) => a[0]), ['quita', 'pon']);
  assert.equal(alarms[1][2], 'Pagar la luz');
  assert.equal((await order('h2', 'configurar_finanzas', { dias_de_pago: '10 y 24' })).ok, true);
  assert.deepEqual(await page.evaluate(() => window.__calls.snap.payday.days), [10, 24]);
  await open();
  assert.deepEqual(await page.evaluate(() => state.reminders.map((x) => x.text)), ['Pagar la luz']);
  // el mismo identificador que usa la pantalla: si la persona lo borra ahí, el aviso se quita
  assert.equal(await page.evaluate(() => String(reminderNotifId(state.reminders[0].id))), alarms[1][1]);
});

test('Ajustes: días de pago propios, y Hoy avisa ese día y no la quincena de siempre', async () => {
  await open();
  await register();
  await page.evaluate(() => { AbacoExtrasUI.extras().profile = { payFreq: 'quincenal' }; });
  await setting('pay', 'pay', { payDays: '10 y 24', payAmount: '4000' });
  assert.match(await page.textContent('#calmSheet'), /Cobras los días 10 y 24 del mes[\s\S]*Cada pago: \$4,000/);
  await page.click('#calmSheet [data-x="fin"][data-v="extra"]');
  await answer({ extraDay: '3', extraAmount: '' });
  await page.click('#calmSheet .cs-done');
  assert.match(await page.textContent('#xv-config'), /Días de pago10 y 24/);
  const hoy = (d) => page.evaluate((n) => { const t = new Date(); window.__abacoNow = new Date(t.getFullYear(), t.getMonth(), n, 10).getTime(); goPanel('inicio'); return document.getElementById('homeToday').textContent; }, d);
  assert.match(await hoy(10), /Hoy es día de pago/);
  assert.doesNotMatch(await hoy(15), /día de pago/);
  assert.match(await hoy(3), /Hoy te toca tu ingreso extra/);
  assert.equal(await page.evaluate(() => AbacoTour.isPayday('quincenal', new Date(2026, 10, 15).getTime())), false);
  // un dato malo no cambia nada
  await setting('pay', 'pay', { payDays: 'viernes' });
  assert.match(await page.textContent('#toast'), /del 1 al 31/);
  assert.deepEqual(await page.evaluate(() => AbacoFinance.of(state.extras).payDays), [10, 24]);
});

test('Ajustes: colchón, ahorro por pago y dinero para gastar', async () => {
  await open();
  await register();
  await go('config');
  assert.match(await page.textContent('#xv-config'), /Colchón\$300[\s\S]*Ahorro por pagoNo[\s\S]*Dinero para gastarNo/);
  await setting('cushion', 'cushion', { cushion: '450' });
  await setting('saving', 'saving', { save: '10%' });
  await setting('spending', 'spending', { spend: '900' });
  await page.click('#calmSheet .cs-done');
  assert.match(await page.textContent('#xv-config'), /Colchón\$450[\s\S]*Ahorro por pago10%[\s\S]*Dinero para gastar\$900/);
  await page.evaluate(() => AbacoApp.persistApp());
  await open();
  assert.deepEqual(await page.evaluate(() => { const f = AbacoFinance.of(state.extras); return [f.cushion, f.savePerPay, f.spending.amount]; }), [450, { kind: 'percent', value: 10 }, 900]);
  await setting('saving', 'saving', { save: '' });
  assert.equal(await page.evaluate(() => AbacoFinance.of(state.extras).savePerPay), null, 'vacío lo quita');
});

test('suscripciones: anual, cada día de pago (sin fecha) y en pausa', async () => {
  await open();
  await register();
  await go('suscripciones');
  await page.click('#btnOpenSubForm');
  await page.fill('#subName', 'Fondo');
  await page.fill('#subAmount', '100');
  await page.click('#subRangeChips [data-val="pago"]');
  await page.click('#btnAddSub');
  assert.match(await page.textContent('#subList'), /Fondo[\s\S]*Cada día de pago[\s\S]*\$200\/mes/);
  await page.evaluate(() => togglePauseSubscription(state.subscriptions[0].id));
  assert.match(await page.textContent('#subList'), /En pausa/);
  assert.match(await page.textContent('#subSummary'), /^\s*0/);
  assert.equal(await page.evaluate(() => AbacoFocus.upcoming(state, Date.now()).length), 0);
});

test('metas y deudas: fecha, día de pago, y lo que debes no desaparece al hacer el primer pago', async () => {
  await open();
  await register();
  await page.evaluate(async () => { const d = AbacoApp.data(); await d.adjustAccount(state.accounts.find((a) => a.name === 'Efectivo').id, 5000); AbacoApp.refreshUI(); });
  await go('ahorros');
  await page.click('#btnSaveMenu');
  await page.fill('#saveName', 'Viaje');
  await page.fill('#saveTarget', '3000');
  await page.fill('#saveDue', '2030-05-01');
  await page.click('#btnAddSave');
  await page.waitForFunction(() => state.savings.length === 1);
  assert.deepEqual(await page.evaluate(() => { const g = state.savings[0]; return [g.due, g.current, g.target]; }), ['2030-05-01', 0, 3000]);
  await page.evaluate(() => { editSaving(state.savings[0].id); });
  await answer({ name: 'Viaje largo', target: '3500', due: '' });
  await page.waitForFunction(() => state.savings[0].name === 'Viaje largo');
  assert.deepEqual(await page.evaluate(() => { const g = state.savings[0]; return [g.due, g.target]; }), ['', 3500]);

  await page.evaluate(async () => { const d = AbacoApp.data(); const r = await d.loan({ name: 'Lavadero', principal: 1000, term: 4 }); await d.loanPayment({ loanId: r.result.id, accountId: state.accounts.find((a) => a.name === 'Efectivo').id }); AbacoApp.refreshUI(); });
  await go('prestamos');
  assert.match(await page.textContent('#debtLeadDebo'), /Debes \$750/);
  await page.click('[data-loan-edit]');
  await answer({ payDay: '20' });
  await page.waitForFunction(() => state.loans[0].payDay === 20);
  assert.match(await page.textContent('#loanList'), /se paga el día 20/);
  assert.equal(await page.evaluate(() => new Date(window.__calls.snap.loans[0].next).getDate()), 20);
});

test('salir de la app mientras abre no borra suscripciones ni ajustes guardados', async () => {
  await open();
  await register();
  await page.evaluate(() => { state.subscriptions = [{ id: 's', name: 'Radio', amount: 50, range: 'mensual', date: '2026-11-20' }]; return AbacoApp.persistApp(); });
  // un guardado antes de que la base termine de abrir (lo que hace blur o pagehide); se anota qué se escribe cada vez
  await context.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    window.__wrote = [];
    const commit = AbacoStore.prototype.commit;
    AbacoStore.prototype.commit = function (l, app) { window.__wrote.push([(app.subscriptions || []).length, !!app.extras]); return commit.call(this, l, app); };
    window.save();
  }));
  await open();
  await page.waitForFunction(() => window.__wrote.length > 0);
  await page.waitForTimeout(100);
  assert.ok((await page.evaluate(() => window.__wrote)).every(([subs, extras]) => subs === 1 && extras), 'ningún guardado escribe listas vacías encima');
  assert.deepEqual(await page.evaluate(async () => { const r = await AbacoStore.open({}); return [r.app.subscriptions.length, r.app.user_name]; }), [1, 'Alma']);
});
