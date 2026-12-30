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

/* ---------- v2: lo que hace falta para decidir compras ---------- */

const NOW = new Date(2026, 10, 12, 9).getTime();
const at = (y, m, d) => new Date(y, m - 1, d, 12).getTime();
const v2 = (extra = {}, app = {}) => S.buildSnapshot({ ...view, expenses: [{ id: 'e1', category: 'comida', amount: 85, created_at: NOW - 1000 }], ...extra, app }, NOW);

test('v2: suscripciones con su ritmo, su próximo cobro y su cuenta; las que están en pausa no van', () => {
  const s = v2({}, {
    extras: { finance: { payDays: [10, 24] } },
    subscriptions: [
      { id: 's1', name: 'Cine', amount: 200, range: 'mensual', date: '2026-10-20', accountId: 'c1' }, { id: 's2', name: 'Gimnasio', amount: 90, range: 'semanal', date: '2026-11-06' },
      { id: 's3', name: 'Dominio', amount: 300, range: 'anual', date: '2026-01-05' }, { id: 's4', name: 'Fondo', amount: 50, range: 'pago', accountId: 'a1' },
      { id: 's5', name: 'Clases', amount: 70, range: 'quincenal', date: '2026-11-01' }, { id: 's6', name: 'Vieja', amount: 1, range: 'mensual', date: '2026-11-01', active: false }]
  });
  assert.equal(s.v, 1, 'la Aurora instalada sigue leyendo lo mismo');
  assert.equal(s.v2, true);
  assert.deepEqual(s.subscriptions, [
    { name: 'Cine', amount: 200, every: 'monthly', next: at(2026, 11, 20), account: 'Visa' },
    { name: 'Gimnasio', amount: 90, every: 'weekly', next: at(2026, 11, 13), account: '' },
    { name: 'Dominio', amount: 300, every: 'yearly', next: at(2027, 1, 5), account: '' },
    { name: 'Fondo', amount: 50, every: 'payday', next: at(2026, 11, 24), account: 'Nómina' },
    { name: 'Clases', amount: 70, every: 'payday', next: at(2026, 11, 24), account: '' }]);
  assert.equal(v2({}, { subscriptions: [{ name: 'Clases', amount: 70, range: 'quincenal', date: '2026-11-01' }] }).subscriptions[0].every, 'biweekly', 'sin fechas propias, cada 14 días');
});

test('v2: días de pago, colchón, ahorro por pago y dinero para gastar', () => {
  const s = v2({}, { extras: { finance: { payDays: [24, 10], payAmount: 4000, extra: { day: 3, amount: 500 }, cushion: 450, savePerPay: { kind: 'percent', value: 10 }, spending: { amount: 600, from: NOW - 5000, until: null } } } });
  assert.deepEqual(s.payday, { days: [10, 24], extra: { day: 3, amount: 500 }, amount: 4000, next: at(2026, 11, 24), configured: true });
  assert.equal(s.cushion, 450);
  assert.deepEqual(s.savePerPay, { kind: 'percent', value: 10 });
  assert.deepEqual(s.spending, { amount: 600, from: NOW - 5000, until: null, spent: 85 });
});

test('v2: sin configurar nada, valores honestos', () => {
  const s = v2();
  assert.deepEqual(s.payday, { days: [], extra: null, amount: null, next: null, configured: false });
  assert.deepEqual([s.cushion, s.savePerPay, s.spending, s.subscriptions, s.goals], [300, null, null, [], []]);
  const t = v2({}, { extras: { profile: { payFreq: 'quincenal', payAmount: 1000 } } });
  assert.deepEqual(t.payday, { days: [15, 31], extra: null, amount: 1000, next: at(2026, 11, 15), configured: false });
});

test('v2: metas con su fecha, y el próximo pago de una deuda si tiene día', () => {
  const s = v2({
    savings: [{ name: 'Viaje', target: 3000, current: 500, due: '2027-03-01' }, { name: 'Bici', target: 900, current: 0, due: '' }, { name: 'Suelto', target: 0, current: 10 }],
    loans: [{ name: 'Lavadero', current: 800, payment: 100, paid: 3, payDay: 20 }, { name: 'Caja', current: 50, payment: 50, paid: 0 }]
  });
  assert.deepEqual(s.goals, [{ name: 'Viaje', target: 3000, saved: 500, due: at(2027, 3, 1) }, { name: 'Bici', target: 900, saved: 0, due: null }]);
  assert.deepEqual(s.loans, [{ name: 'Lavadero', owed: 800, payment: 100, next: at(2026, 11, 20) }, { name: 'Caja', owed: 50, payment: 50 }], 'una deuda con pagos hechos sigue en la copia');
  assert.ok(!JSON.stringify(s).includes('"id"'));
});
