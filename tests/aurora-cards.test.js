/* Tarjeta de crédito, pago de tarjeta y traspasos que llegan desde Aurora.
 * Ejecutar: node --test tests/aurora-cards.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Ledger } = require(path.resolve(__dirname, '..', 'js', 'abaco-core.js'));
const { createDataService } = require(path.resolve(__dirname, '..', 'js', 'abaco-data.js'));
const A = require(path.resolve(__dirname, '..', 'js', 'abaco-aurora-in.js'));
const S = require(path.resolve(__dirname, '..', 'js', 'abaco-share.js'));

async function setup() {
  let n = 0;
  const ledger = new Ledger({ now: () => Date.UTC(2026, 11, 10, 12), uid: () => 'x' + (++n) });
  const data = createDataService({ ledger, app: {}, store: { async commit() {} } });
  await data.addAccount({ name: 'Nómina', balance: 5000 });
  await data.addAccount({ name: 'Efectivo', balance: 100 });
  await data.createCard({ name: 'BBVA Oro', limit: 20000 });
  return { data, ledger };
}
const bal = (data, name) => data.view().accounts.find((a) => a.name === name && !a.internal).balance;
const owed = (data) => data.view().cards[0].balance;

test('una compra con tarjeta sube la deuda, cuenta como gasto y no toca el efectivo', async () => {
  const { data, ledger } = await setup();
  const r = await A.applyRequest(data, { action: 'add', kind: 'gasto', amount: 200, description: 'Cena', category: 'comida', account: 'bbva' });
  assert.equal(r.ok, true, r.error);
  assert.match(r.message, /debes \$200\.00 en BBVA Oro/);
  assert.equal(owed(data), 200);
  assert.equal(bal(data, 'Nómina'), 5000);
  assert.equal(data.view().expenses[0].category, 'comida');
  assert.equal(ledger.spentBetween(0, Date.UTC(2027, 0, 1)), 20000);
  assert.equal(ledger.verify().ok, true);
});

test('pagar la tarjeta baja la deuda sin contarse otra vez como gasto', async () => {
  const { data, ledger } = await setup();
  await A.applyRequest(data, { action: 'add', kind: 'gasto', amount: 200, account: 'bbva' });
  const r = await A.applyRequest(data, { action: 'add', kind: 'pago_tarjeta', amount: 150, account: 'nomina', card: 'BBVA Oro' });
  assert.equal(r.ok, true, r.error);
  assert.equal(owed(data), 50);
  assert.equal(bal(data, 'Nómina'), 4850);
  assert.equal(ledger.spentBetween(0, Date.UTC(2027, 0, 1)), 20000);
  const undo = await A.applyRequest(data, { action: 'undo', entryId: r.entryId });
  assert.equal(undo.ok, true, undo.error);
  assert.equal(owed(data), 200);
});

test('no se puede pagar de más, y las cuotas a meses se pagan en Ábaco', async () => {
  const { data } = await setup();
  await data.msiPurchase({ cardId: data.view().cards[0].id, concept: 'Pantalla', total: 900, months: 3 });
  const r = await A.applyRequest(data, { action: 'add', kind: 'pago_tarjeta', amount: 300, account: 'nomina', card: 'bbva' });
  assert.equal(r.ok, false);
  assert.match(r.error, /meses/);
  assert.equal(bal(data, 'Nómina'), 5000);
});

test('un traspaso mueve dinero entre cuentas', async () => {
  const { data } = await setup();
  const r = await A.applyRequest(data, { action: 'add', kind: 'traspaso', amount: 500, account: 'nomina', to: 'efectivo' });
  assert.equal(r.ok, true, r.error);
  assert.equal(bal(data, 'Nómina'), 4500);
  assert.equal(bal(data, 'Efectivo'), 600);
});

test('la copia anuncia lo nuevo y los próximos pagos a meses', async () => {
  const { data } = await setup();
  await data.msiPurchase({ cardId: data.view().cards[0].id, concept: 'Pantalla', total: 900, months: 3 });
  const snap = S.buildSnapshot(data.view(), Date.UTC(2026, 11, 10));
  for (const k of ['tarjeta', 'pago_tarjeta', 'traspaso']) assert.ok(snap.accepts.includes(k), k);
  assert.equal(snap.upcoming.length, 1);
  assert.deepEqual([snap.upcoming[0].concept, snap.upcoming[0].card, snap.upcoming[0].amount], ['Pantalla', 'BBVA Oro', 300]);
});
