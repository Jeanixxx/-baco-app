/* Copia semanal automática: al abrir Ábaco, si ya pasó una semana, se guarda sola en Descargas/Abaco.
 * La escribe Android (AutoBackup.kt); aquí solo se decide cuándo.
 * Browser: window.AbacoAutoBackup. Node: module.exports.
 */
(function (root) {
  'use strict';

  const WEEK = 7 * 86400000;
  const KEY = 'last_auto_backup_at';
  const two = (n) => String(n).padStart(2, '0');

  function run({ native, current, store, storage, now = () => Date.now() }) {
    if (!native || !native.autoBackup) return false;
    const at = now();
    if (at - Number(storage.getItem(KEY) || 0) < WEEK) return false;
    const { ledger, app } = current();
    if (!ledger.entries.length) return false;
    const d = new Date(at);
    const name = 'abaco_auto_' + d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '.json';
    if (!native.autoBackup(name, store.exportJSON(ledger, app))) return false;
    storage.setItem(KEY, String(at));
    storage.setItem('last_backup_at', String(at)); // la etiqueta «Última copia» del menú
    return true;
  }

  const api = { run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AbacoAutoBackup = api;
})(typeof window !== 'undefined' ? window : globalThis);
