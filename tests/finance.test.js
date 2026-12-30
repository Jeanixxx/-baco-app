/* Fechas de pago y reglas del dinero (js/abaco-finance.js). Sin navegador.
 * Ejecutar: node --test tests/finance.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../js/abaco-finance.js');
const Focus = require('../js/abaco-focus.js');

const day = (y, m, d, h = 10) => new Date(y, m - 1, d, h).getTime();
const iso = (d) => d && [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-');
const tour = (payFreq, finance) => ({ profile: { payFreq }, ...(finance ? { finance } : {}) });

test('sin configurar, el día de pago es el de siempre', () => {
  const q = tour('quincenal');
  assert.equal(F.isPayday(q, day(2026, 11, 15)), true);
  assert.equal(F.isPayday(q, day(2026, 11, 30)), true, 'último día');
  assert.equal(F.isPayday(q, day(2026, 11, 10)), false);
  assert.equal(F.isPayday(q, day(2027, 2, 28)), true, 'último de febrero');
  assert.equal(F.isPayday(tour('mensual'), day(2026, 11, 30)), true);
  assert.equal(F.isPayday(tour('mensual'), day(2026, 11, 15)), false);
  assert.equal(F.isPayday(tour('semanal'), day(2026, 11, 13)), true, 'viernes');
  assert.equal(F.isPayday(tour('variable'), day(2026, 11, 30)), false);
  assert.equal(F.isPayday(null, day(2026, 11, 15)), false);
  assert.equal(F.nextPayday(null, day(2026, 11, 15)), null);
  assert.equal(iso(F.nextPayday(tour('semanal'), day(2026, 11, 14))), '2026-11-20');
});

test('con fechas propias, mandan ellas y no la quincena de siempre', () => {
  const e = tour('quincenal', { payDays: [24, 10] });
  assert.equal(F.isPayday(e, day(2026, 11, 10)), true);
  assert.equal(F.isPayday(e, day(2026, 11, 15)), false);
  assert.equal(F.isPayday(e, day(2026, 11, 30)), false);
  assert.equal(iso(F.nextPayday(e, day(2026, 11, 10))), '2026-11-10', 'hoy cuenta');
  assert.equal(iso(F.nextPayday(e, day(2026, 11, 11))), '2026-11-24');
  assert.equal(iso(F.nextPayday(e, day(2026, 12, 25))), '2027-1-10', 'pasa de año');
  assert.equal(iso(F.nextPayday(tour(null, { payDays: [31] }), day(2027, 2, 3))), '2027-2-28', 'mes corto: su último día');
});

test('si el pago de hoy ya se anotó, el que viene es el siguiente', () => {
  const e = tour(null, { payDays: [10, 24], payAmount: 4000 });
  const t = day(2026, 11, 10);
  const at = (i) => iso(F.comingPayday({ incomes: i }, e, t));
  assert.equal(at([]), '2026-11-10');
  assert.equal(at([{ amount: 50, type: 'otro', created_at: t }]), '2026-11-10', 'cincuenta pesos no son el pago');
  assert.equal(at([{ amount: 3900, type: 'otro', created_at: t }]), '2026-11-24');
  assert.equal(at([{ amount: 100, type: 'salario', created_at: t }]), '2026-11-24');
});

test('próximo cobro: semanal, quincenal, mensual, anual y cada día de pago', () => {
  const next = (s, t, e) => iso(F.nextCharge({ amount: 1, ...s }, t, e));
  const t = day(2026, 11, 12);
  assert.equal(next({ date: '2026-10-02', range: 'semanal' }, t), '2026-11-13');
  assert.equal(next({ date: '2026-10-02', range: 'quincenal' }, t), '2026-11-13', 'sin fechas propias, cada 14 días como siempre');
  assert.equal(next({ date: '2026-10-05', range: 'mensual' }, t), '2026-12-5');
  assert.equal(next({ date: '2026-10-12', range: 'mensual' }, t), '2026-11-12', 'hoy cuenta');
  assert.equal(next({ date: '2026-01-31', range: 'mensual' }, day(2027, 2, 1)), '2027-2-28');
  assert.equal(next({ date: '2027-03-15', range: 'mensual' }, t), '2027-3-15', 'si aún no empieza, su primera fecha');
  assert.equal(next({ date: '2025-06-01', range: 'anual' }, t), '2027-6-1');
  assert.equal(next({ range: 'mensual' }, t), null);
  const mine = { finance: { payDays: [10, 24] } };
  assert.equal(next({ date: '2026-10-02', range: 'quincenal' }, t, mine), '2026-11-24', 'con dos fechas propias, la quincena es la suya');
  assert.equal(next({ date: '2026-10-02', range: 'quincenal' }, t, { finance: { payDays: [10] } }), '2026-11-13');
  assert.equal(next({ range: 'pago' }, t, mine), '2026-11-24');
  assert.equal(next({ range: 'pago' }, t), '2026-11-15');
  assert.equal(F.monthly({ amount: 120, range: 'anual' }), 10);
  assert.equal(F.monthly({ amount: 50, range: 'pago' }, { finance: { payDays: [1, 11, 21] } }), 150);
});

test('Lo que viene usa las mismas fechas', () => {
  const st = { subscriptions: [{ id: 'a', name: 'Fondo', amount: 80, range: 'pago' }], extras: { finance: { payDays: [10, 24] } } };
  assert.deepEqual(Focus.upcoming(st, day(2026, 11, 12)).map((c) => [c.name, c.days]), [['Fondo', 12]]);
});

test('deudas con día fijo: el siguiente pago, y si ya se pagó, el del otro mes', () => {
  const l = { payDay: 20, current: 500, payment: 100 };
  const t = day(2026, 11, 12);
  assert.equal(iso(F.nextLoanPayment(l, t)), '2026-11-20');
  assert.equal(iso(F.nextLoanPayment({ ...l, lastPaymentAt: day(2026, 11, 11) }, t)), '2026-12-20');
  assert.equal(iso(F.nextLoanPayment({ ...l, lastPaymentAt: day(2026, 10, 22) }, t)), '2026-11-20');
  assert.equal(F.nextLoanPayment({ current: 500 }, t), null);
  assert.equal(F.nextLoanPayment({ ...l, current: 0 }, t), null);
});

test('el colchón empieza en 300 y se puede poner en cero', () => {
  assert.equal(F.of(null).cushion, 300);
  assert.equal(F.of({ finance: { cushion: 0 } }).cushion, 0);
  assert.equal(F.of({ finance: { cushion: 'x' } }).cushion, 300);
});

test('libre = disponible − colchón − lo que se cobra antes del pago; ahorro por pago en pesos o porcentaje', () => {
  const app = { extras: { finance: { payDays: [24], payAmount: 2000, savePerPay: { kind: 'percent', value: 15 } } }, subscriptions: [{ name: 'a', amount: 70, range: 'mensual', date: '2026-11-20' }, { name: 'b', amount: 999, range: 'mensual', date: '2026-11-20', active: false }] };
  const r = F.free({ totals: { available: 1000 } }, app, day(2026, 11, 12));
  assert.deepEqual([r.free, r.due, iso(r.next)], [630, 70, '2026-11-24']);
  assert.equal(F.savingPerPay(app.extras), 300);
  assert.equal(F.savingPerPay({ finance: { savePerPay: { kind: 'amount', value: 80 } } }), 80);
  assert.equal(F.savingPerPay({ finance: { savePerPay: { kind: 'percent', value: 10 } } }), null, 'sin saber el pago no se inventa');
});

test('dinero para gastar: cuenta lo gastado en el periodo y termina con él', () => {
  const e = { finance: { spending: { amount: 500, from: day(2026, 11, 10), until: day(2026, 11, 20) } } };
  const view = { expenses: [{ amount: 40, created_at: day(2026, 11, 9) }, { amount: 60, created_at: day(2026, 11, 11) }] };
  assert.equal(F.spending(view, e, day(2026, 11, 12)).spent, 60);
  assert.equal(F.spending(view, e, day(2026, 11, 21)), null);
  assert.equal(F.spending(view, {}, day(2026, 11, 12)), null);
});

test('configure: solo toca lo que llega, «no» quita, y con un dato malo no guarda nada', () => {
  const t = day(2026, 11, 12);
  const e = {};
  assert.equal(F.configure(e, { payDays: '15 y último', payAmount: '$4,000' }, t).ok, true);
  assert.deepEqual([F.of(e).payDays, F.of(e).payAmount, F.of(e).cushion], [[15, 31], 4000, 300]);
  const before = JSON.stringify(e);
  assert.equal(F.configure(e, { cushion: 100, save: '150%' }, t).ok, false);
  assert.equal(F.configure(e, { extraAmount: 50 }, t).ok, false, 'falta el día');
  assert.equal(F.configure(e, { spend: 100, spendUntil: '2026-11-01' }, t).ok, false);
  assert.equal(JSON.stringify(e), before);
  F.configure(e, { extraDay: 7, extraAmount: 300, save: 250, spend: 900, spendUntil: 'pago' }, t);
  assert.deepEqual(F.of(e).extra, { day: 7, amount: 300 });
  assert.equal(iso(new Date(F.of(e).spending.until)), '2026-11-14');
  F.configure(e, { payDays: 'no', extraDay: 'no', save: 'no', spend: 'no', cushion: '0' }, t);
  assert.deepEqual(F.of(e), { payDays: [], payAmount: 4000, extra: null, cushion: 0, savePerPay: null, spending: null });
});

test('readMoney y readDays entienden lo que se dicta', () => {
  assert.deepEqual(['80', 80, '$1,500.50', '80 pesos', '12,5', '1,500'].map(F.readMoney), [80, 80, 1500.5, 80, 12.5, 1500]);
  assert.ok(['', 'mucho', '1.2.3', null].every((v) => Number.isNaN(F.readMoney(v))));
  assert.deepEqual(F.readDays('los días 24 y 10'), [10, 24]);
  assert.deepEqual(F.readDays('15, último día del mes'), [15, 31]);
  for (const bad of ['', '0', '32', 'viernes', '10 y viernes']) assert.equal(F.readDays(bad), null, bad);
});
