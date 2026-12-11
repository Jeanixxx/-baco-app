/* Movimientos que llegan desde Aurora (js/abaco-aurora-in.js). Usa la capa de datos real con un almacenamiento falso.
 * Ejecutar: node --test tests/aurora-in.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Ledger } = require(path.resolve(__dirname, '..', 'js', 'abaco-core.js'));
const { createDataService } = require(path.resolve(__dirname, '..', 'js', 'abaco-data.js'));
const A = require(path.resolve(__dirname, '..', 'js', 'abaco-aurora-in.js'));

function setup(accounts = [['Nómina', 5000]]) {
  let n = 0;
  const ledger = new Ledger({ now: () => Date.UTC(2026, 11, 10, 12), uid: () => 'x' + (++n) });
  const commits = [];
  const data = createDataService({ ledger, app: {}, store: { async commit(l) { commits.push(l.entries.length); } } });
  return { data, commits, ready: Promise.all(accounts.map(([name, balance]) => data.addAccount({ name, balance }))) };
}

const liquid = (data) => data.view().accounts.filter((a) => !a.internal && !a.archived);

test('un gasto confirmado se guarda con la capa normal y dice el saldo', async () => {
  const { data, ready } = setup();
  await ready;
  const r = await A.applyRequest(data, { action: 'add', kind: 'gasto', amount: 50, description: 'Tacos', category: 'Comida', account: 'nomina' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.account, 'Nómina');
  assert.equal(r.balance, 4950);
  assert.match(r.message, /4,950\.00/);
  assert.ok(r.entryId);
  const g = data.view().expenses.find((e) => e.description === 'Tacos');
  assert.equal(g.category, 'comida');
});

test('un ingreso suma a la cuenta', async () => {
  const { data, ready } = setup();
  await ready;
  const r = await A.applyRequest(data, { action: 'add', kind: 'ingreso', amount: 8000, description: 'Quincena', category: 'nómina' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.balance, 13000);
});

test('con varias cuentas y sin decir cuál, no adivina', async () => {
  const { data, ready } = setup([['Nómina', 100], ['Efectivo', 50]]);
  await ready;
  const r = await A.applyRequest(data, { action: 'add', kind: 'gasto', amount: 10, description: 'x' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'ACCOUNT_NEEDED');
  assert.match(r.error, /Nómina/);
  assert.equal(liquid(data).find((a) => a.name === 'Nómina').balance, 100);
});

test('montos raros se rechazan sin tocar nada', async () => {
  const { data, ready, commits } = setup();
  await ready;
  const before = commits.length;
  for (const amount of [0, -5, 'abc', A.MAX_AMOUNT + 1]) {
    const r = await A.applyRequest(data, { action: 'add', kind: 'gasto', amount, account: 'Nómina' });
    assert.equal(r.ok, false, String(amount));
  }
  assert.equal(commits.length, before);
});

test('solo gastos e ingresos', async () => {
  const { data, ready } = setup();
  await ready;
  assert.equal((await A.applyRequest(data, { action: 'add', kind: 'transferencia', amount: 5 })).ok, false);
  assert.equal((await A.applyRequest(data, { action: 'borrar_todo' })).ok, false);
});

test('deshacer quita lo que Aurora anotó', async () => {
  const { data, ready } = setup();
  await ready;
  const r = await A.applyRequest(data, { action: 'add', kind: 'gasto', amount: 50, description: 'Tacos', account: 'Nómina' });
  const u = await A.applyRequest(data, { action: 'undo', entryId: r.entryId });
  assert.equal(u.ok, true, u.error);
  assert.equal(liquid(data).find((a) => a.name === 'Nómina').balance, 5000);
  assert.equal((await A.applyRequest(data, { action: 'undo', entryId: r.entryId })).ok, false);   // dos veces no
});

test('categorías: las de la persona por nombre o id; si no existe, general', () => {
  const cats = [{ id: 'comida', name: 'Comida' }, { id: 'c7', name: 'Mascotas' }];
  assert.equal(A.pickCategory(cats, 'mascotas'), 'c7');
  assert.equal(A.pickCategory(cats, 'Comida'), 'comida');
  assert.equal(A.pickCategory(cats, 'astronautas'), 'general');
  assert.equal(A.pickCategory(null, 'transporte'), 'transporte');
});

test('cuentas parecidas no se confunden', () => {
  const view = { accounts: [{ id: 'a', name: 'BBVA Nómina' }, { id: 'b', name: 'BBVA Ahorro' }, { id: 'c', name: 'Efectivo' }] };
  assert.equal(A.pickAccount(view, 'bbva').code, 'ACCOUNT_AMBIGUOUS');
  assert.equal(A.pickAccount(view, 'bbva ahorro').account.id, 'b');
  assert.equal(A.pickAccount(view, 'efe').account.id, 'c');
});
