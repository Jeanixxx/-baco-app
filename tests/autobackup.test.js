/* Copia semanal automática (js/abaco-autobackup.js).
 * Ejecutar: node --test tests/autobackup.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const B = require('../js/abaco-autobackup.js');

const WEEK = 7 * 86400000;
const NOW = new Date(2026, 11, 11, 9).getTime();

function setup({ entries = 1, ok = true, last = null } = {}) {
  const saved = [];
  const kv = new Map(last ? [['last_auto_backup_at', String(last)]] : []);
  return {
    saved, kv,
    deps: {
      native: { autoBackup(name, json) { saved.push([name, json]); return ok; } },
      current: () => ({ ledger: { entries: new Array(entries) }, app: {} }),
      store: { exportJSON: () => '{"copia":true}' },
      storage: { getItem: (k) => kv.get(k) || null, setItem: (k, v) => kv.set(k, v) },
      now: () => NOW
    }
  };
}

test('guarda una copia con la fecha y recuerda cuándo', () => {
  const s = setup();
  assert.equal(B.run(s.deps), true);
  assert.deepEqual(s.saved, [['abaco_auto_2026-12-11.json', '{"copia":true}']]);
  assert.equal(s.kv.get('last_auto_backup_at'), String(NOW));
  assert.equal(s.kv.get('last_backup_at'), String(NOW));
});

test('antes de una semana no repite', () => {
  const s = setup({ last: NOW - WEEK + 1000 });
  assert.equal(B.run(s.deps), false);
  assert.equal(s.saved.length, 0);
  assert.equal(B.run(setup({ last: NOW - WEEK }).deps), true);
});

test('sin movimientos no guarda: una instalación vacía no debe desplazar las copias buenas', () => {
  const s = setup({ entries: 0 });
  assert.equal(B.run(s.deps), false);
  assert.equal(s.saved.length, 0);
});

test('si el teléfono no pudo escribir, se reintenta la próxima vez', () => {
  const s = setup({ ok: false });
  assert.equal(B.run(s.deps), false);
  assert.equal(s.kv.has('last_auto_backup_at'), false);
});

test('fuera de Android no hace nada', () => {
  const s = setup();
  assert.equal(B.run({ ...s.deps, native: undefined }), false);
});
