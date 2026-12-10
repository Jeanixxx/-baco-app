/* Copia de solo lectura para Aurora (js/abaco-share.js). Parte pura: sin navegador ni Android.
 * Ejecutar: node --test tests/share.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/abaco-share.js');

const view = {
  totals: { available: 1500.5, assets: 2000, debt: 300, netWorth: 1700 },
  accounts: [
    { id: 'a1', name: 'Nómina', type: 'débito', kind: 'liquid', internal: false, archived: false, balance: 1500.5 },
    { id: 'a2', name: 'Vieja', type: 'débito', kind: 'liquid', internal: false, archived: true, balance: 0 },
    { id: 'i1', name: 'interna', type: 'x', kind: 'x', internal: true, archived: false, balance: 9 }
  ],
  cards: [{ id: 'c1', name: 'Visa', limit: 5000, balance: 300 }],
  budgets: [{ category: 'comida', amount: 2000, spent: 800, remaining: 1200 }],
  loans: [{ name: 'Préstamo coche', current: 8000, payment: 900, paid: false }, { name: 'Pagado', current: 0, payment: 0, paid: true }],
  debtors: [{ person: 'Juan', concept: 'comida', remaining: 150, settled: false }, { person: 'Ana', concept: 'x', remaining: 0, settled: true }],
  expenses: [{ id: 'e1', category: 'comida' }],
  incomes: [{ id: 'e2', type: 'nómina' }],
  historial: [
    { id: 'e1', type: 'gasto', description: 'Tacos', amount: 85, direction: 'out', accountId: 'a1', created_at: 1000 },
    { id: 'e2', type: 'ingreso', description: 'Quincena', amount: 8000, direction: 'in', accountId: 'a1', created_at: 3000 },
    { id: 'e3', type: 'transferencia', description: 'Ahorro', amount: 500, direction: 'transfer', accountId: 'a1', created_at: 2000 }
  ]
};

test('la copia lleva totales, cuentas visibles, tarjetas, presupuestos y deudas pendientes', () => {
  const s = S.buildSnapshot(view, 5000);
  assert.equal(s.v, 1);
  assert.equal(s.at, 5000);
  assert.deepEqual(s.totals, view.totals);
  assert.deepEqual(s.accounts.map((a) => a.name), ['Nómina']);       // sin archivadas ni internas
  assert.deepEqual(s.cards, [{ name: 'Visa', limit: 5000, owed: 300 }]);
  assert.deepEqual(s.budgets, [{ category: 'comida', amount: 2000, spent: 800, remaining: 1200 }]);
  assert.deepEqual(s.loans, [{ name: 'Préstamo coche', owed: 8000, payment: 900 }]);    // el pagado no
  assert.deepEqual(s.owedToMe, [{ person: 'Juan', concept: 'comida', amount: 150 }]);   // el saldado no
});

test('los movimientos van del más reciente al más antiguo, con categoría y cuenta', () => {
  const m = S.buildSnapshot(view, 5000).movements;
  assert.deepEqual(m.map((x) => x.description), ['Quincena', 'Ahorro', 'Tacos']);
  assert.deepEqual(m[2], { at: 1000, type: 'gasto', description: 'Tacos', amount: 85, direction: 'out', category: 'comida', account: 'Nómina' });
  assert.equal(m[0].category, 'nómina');
});

test('guarda solo los últimos movimientos que se pidan', () => {
  const many = { ...view, historial: Array.from({ length: 900 }, (_, i) => ({ id: 'x' + i, type: 'gasto', description: 'g' + i, amount: 1, direction: 'out', accountId: 'a1', created_at: i })) };
  const m = S.buildSnapshot(many, 1, { maxMovements: 400 }).movements;
  assert.equal(m.length, 400);
  assert.equal(m[0].description, 'g899');
});

test('nunca incluye datos de seguridad ni identificadores internos', () => {
  const text = JSON.stringify(S.buildSnapshot({ ...view, app: { pin_hash: 'zzz', user_name: 'Ana' } }, 1));
  assert.ok(!text.includes('zzz') && !text.includes('pin') && !text.includes('"id"'));
});

test('una vista vacía o incompleta no rompe', () => {
  const s = S.buildSnapshot({}, 1);
  assert.deepEqual(s.movements, []);
  assert.deepEqual(s.accounts, []);
  assert.equal(S.buildSnapshot(null, 1).v, 1);
});

test('sin puente de Android no publica y no falla', () => {
  assert.equal(S.available(), false);
  assert.equal(S.enabled(), false);
  assert.equal(S.publish(view), false);
});
