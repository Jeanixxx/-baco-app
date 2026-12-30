/* Ábaco · movimientos que llegan desde Aurora (asistente de voz).
 *
 * Aurora solo manda algo después de que la persona dijo «sí» a una pregunta concreta
 * («¿Anoto gasto de $50 en comida desde Nómina?»). Aquí se valida y se guarda con la MISMA
 * capa de datos que usa la captura a mano (data.expense / data.income), así que saldos,
 * presupuestos y la copia para Aurora quedan al día. También deshace lo último que Aurora anotó.
 *
 * Un solo escritor: si Ábaco está abierta, lo aplica la pantalla con sus datos vivos; si está
 * cerrada, una página invisible (aurora-in.html) abre la base, guarda y se cierra.
 *
 * Desde el contrato v2 también llega { action: 'run', tool, args }: cualquier herramienta del catálogo
 * (js/abaco-aurora-tools.js). «add» y «undo» siguen igual para la Aurora que ya está instalada.
 *
 * Parte pura (applyRequest) probada en Node; el resto es pegamento de navegador.
 * Browser: window.AbacoAuroraIn.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AbacoAuroraIn = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_AMOUNT = 10000000;   // diez millones: más que eso casi seguro es un error al dictar
  const INCOME_TYPES = { salario: 'salario', sueldo: 'salario', nomina: 'salario', quincena: 'salario', freelance: 'freelance', extra: 'extra', otro: 'otro' };
  const DEFAULT_CATS = ['comida', 'transporte', 'hogar', 'ocio', 'salud', 'general'];

  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const money = (v) => '$' + Number(v).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  /* Cuentas donde puede entrar o salir dinero (no internas ni archivadas). */
  function usableAccounts(view) {
    return ((view && view.accounts) || []).filter((a) => !a.internal && !a.archived && a.kind !== 'card');
  }

  function pickAccount(view, name) {
    const all = usableAccounts(view);
    if (!all.length) return { error: 'Ábaco no tiene cuentas para anotar movimientos.' };
    const q = norm(name);
    if (!q) {
      if (all.length === 1) return { account: all[0] };
      return { error: 'Falta la cuenta. Opciones: ' + all.map((a) => a.name).join(', ') + '.', code: 'ACCOUNT_NEEDED' };
    }
    const exact = all.filter((a) => norm(a.name) === q);
    if (exact.length === 1) return { account: exact[0] };
    const words = q.split(/\s+/);
    const hits = all.filter((a) => { const n = norm(a.name).split(/[^a-z0-9]+/); return words.every((w) => n.some((x) => x.startsWith(w))); });
    if (hits.length === 1) return { account: hits[0] };
    if (hits.length > 1) return { error: 'Hay varias cuentas parecidas: ' + hits.map((a) => a.name).join(', ') + '.', code: 'ACCOUNT_AMBIGUOUS' };
    return { error: 'No encontré la cuenta «' + name + '». Opciones: ' + all.map((a) => a.name).join(', ') + '.', code: 'ACCOUNT_UNKNOWN' };
  }

  /* categories: lista de {id, name} (las de la persona) o de ids. Devuelve el id, o 'general'. */
  function pickCategory(categories, wanted) {
    const list = (categories && categories.length ? categories : DEFAULT_CATS).map((c) => (typeof c === 'string' ? { id: c, name: c } : c));
    const q = norm(wanted);
    if (!q) return 'general';
    const hit = list.find((c) => norm(c.id) === q || norm(c.name) === q) || list.find((c) => norm(c.name).startsWith(q) || q.startsWith(norm(c.name)));
    return hit ? hit.id : 'general';
  }

  /* Elige una tarjeta de crédito por nombre (mismas reglas que las cuentas). */
  function pickCard(view, name) {
    const cards = (view && view.cards) || [];
    const words = norm(name).split(/\s+/).filter(Boolean);
    const hits = words.length
      ? cards.filter((c) => { const n = norm(c.name).split(/[^a-z0-9]+/); return words.every((w) => n.some((x) => x.startsWith(w))); })
      : cards;
    if (hits.length === 1) return { card: hits[0] };
    return { error: cards.length ? 'No sé qué tarjeta. Opciones: ' + cards.map((c) => c.name).join(', ') + '.' : 'Ábaco no tiene tarjetas.' };
  }

  function balanceOf(view, accountId) {
    const a = ((view && view.accounts) || []).find((x) => x.id === accountId);
    return a ? a.balance : null;
  }

  /**
   * req: { action: 'add', kind: 'gasto'|'ingreso', amount, description, category, account }
   *    | { action: 'undo', entryId }
   * Devuelve { ok, error?, code?, entryId?, account?, balance?, message? }. Nunca lanza.
   */
  async function applyRequest(data, req, { categories } = {}) {
    try {
      if (!req || typeof req !== 'object') return { ok: false, error: 'La orden de Aurora llegó vacía.' };
      if (req.action === 'undo') {
        if (!req.entryId) return { ok: false, error: 'No hay nada que Aurora haya anotado para deshacer.' };
        const r = await data.reverse(req.entryId);
        if (!r.ok) return { ok: false, error: r.error };
        return { ok: true, message: 'Listo, lo quité de Ábaco.' };
      }
      if (req.action !== 'add') return { ok: false, error: 'Ábaco no sabe hacer «' + req.action + '».' };
      const kind = ['gasto', 'ingreso', 'pago_tarjeta', 'traspaso'].includes(req.kind) ? req.kind : null;
      if (!kind) return { ok: false, error: 'Solo puedo anotar gastos o ingresos.' };
      const amount = Math.round(Number(req.amount) * 100) / 100;
      if (!isFinite(amount) || amount <= 0) return { ok: false, error: 'El monto no es válido.' };
      if (amount > MAX_AMOUNT) return { ok: false, error: 'Ese monto es demasiado grande; anótalo a mano si es correcto.' };
      const done = (r, message, extra) => {
        if (!r.ok) return { ok: false, error: r.error };
        const entryId = (r.result && (r.result.id || (r.result.entry && r.result.entry.id))) || null;
        return Object.assign({ ok: true, entryId, message }, extra);
      };
      // una compra puede cargarse a una tarjeta de crédito: si el nombre no es de una cuenta, se busca entre las tarjetas
      const asCard = kind === 'gasto' && norm(req.account) && pickAccount(data.view(), req.account).code === 'ACCOUNT_UNKNOWN'
        ? pickCard(data.view(), req.account) : null;
      if (asCard && asCard.card) {
        const r = await data.cardCharge({
          cardId: asCard.card.id, amount, source: 'aurora', category: pickCategory(categories, req.category),
          description: String(req.description || '').trim().slice(0, 120) || 'Gasto'
        });
        const debt = ((data.view().cards || []).find((c) => c.id === asCard.card.id) || {}).balance;
        return done(r, 'Anotado en Ábaco. Ahora debes ' + money(debt) + ' en ' + asCard.card.name + '.', { account: asCard.card.name });
      }
      const pick = pickAccount(data.view(), req.account);
      if (pick.error) return { ok: false, error: pick.error, code: pick.code };
      if (kind === 'pago_tarjeta') {
        const target = pickCard(data.view(), req.card);
        if (target.error) return { ok: false, error: target.error };
        const r = await data.cardPayment({ cardId: target.card.id, accountId: pick.account.id, amount });
        return done(r, 'Pago anotado. Te quedan ' + money(balanceOf(data.view(), pick.account.id)) + ' en ' + pick.account.name + '.', { account: pick.account.name });
      }
      if (kind === 'traspaso') {
        const to = pickAccount(data.view(), req.to);
        if (to.error) return { ok: false, error: to.error, code: to.code };
        const r = await data.transfer({ fromId: pick.account.id, toId: to.account.id, amount });
        return done(r, 'Traspaso anotado. Quedan ' + money(balanceOf(data.view(), pick.account.id)) + ' en ' + pick.account.name + '.', { account: pick.account.name });
      }
      const description = String(req.description || '').trim().slice(0, 120) || (kind === 'gasto' ? 'Gasto' : 'Ingreso');
      const r = kind === 'gasto'
        ? await data.expense({ amount, description, category: pickCategory(categories, req.category), accountId: pick.account.id, source: 'aurora' })
        : await data.income({ amount, description, type: INCOME_TYPES[norm(req.category)] || 'otro', accountId: pick.account.id });
      if (!r.ok) return { ok: false, error: r.error };
      const entryId = r.result && (r.result.id || (r.result.entry && r.result.entry.id)) || null;
      const balance = balanceOf(data.view(), pick.account.id);
      return {
        ok: true, entryId, account: pick.account.name, balance,
        message: 'Anotado en Ábaco.' + (balance != null ? ' Te quedan ' + money(balance) + ' en ' + pick.account.name + '.' : '')
      };
    } catch (e) {
      return { ok: false, error: 'Ábaco no pudo guardarlo: ' + (e && e.message ? e.message : 'error desconocido') };
    }
  }

  /* ---------- navegador ---------- */

  let live = null;   // { getData, getCategories, after, sync } cuando la pantalla de Ábaco está abierta

  /* La pantalla de Ábaco se registra al arrancar: así lo aplica ella misma (un solo escritor). */
  function attach(getData, getCategories, after, sync) { live = { getData, getCategories, after, sync }; }

  const toolsApi = () => globalThis.AbacoAuroraTools || (typeof require === 'function' ? require('./abaco-aurora-tools.js') : null);

  /* Una petición completa: herramienta nueva (run) o puente de antes (add, undo). */
  async function answer(data, requestId, req, { categories, sync } = {}) {
    const T = toolsApi();
    if (req && req.action === 'run') return T.run(data, { id: requestId, tool: req.tool, args: req.args }, sync);
    const result = await applyRequest(data, req, { categories });
    if (result.ok && T) {
      const label = req.action === 'undo' ? null : (req.kind === 'pago_tarjeta' ? 'pago de tarjeta' : req.kind) + ' de ' + money(req.amount) + (req.description ? ' en ' + String(req.description).slice(0, 60) : '');
      try { await T.noteLegacy(data, requestId, req.action === 'undo' ? req.entryId : result.entryId, label, sync); } catch (e) { /* el movimiento ya está guardado; solo faltaría en la lista de deshacer */ }
    }
    return result;
  }

  /* Programa o quita los avisos de los recordatorios que cambió Aurora (mismo identificador que usa js/app.js). */
  function notifId(id) { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return String(h % 2147483647); }
  function ring(alarms, native) {
    if (!native || !native.scheduleLocalNotification) return;
    for (const r of alarms || []) {
      native.cancelLocalNotification(notifId(r.id));
      if (!r.cancel) native.scheduleLocalNotification(notifId(r.id), 'Ábaco · Recordatorio', String(r.text || ''), r.when);
    }
  }

  /* Página invisible (Ábaco cerrada): abre la base igual que la app. */
  let headless = null;
  function bootHeadless() {
    const w = globalThis;
    headless = w.AbacoStore.open({
      idb: w.indexedDB, storage: w.localStorage,
      Ledger: w.AbacoCore.Ledger, migrate: w.AbacoMigrate.migrateLegacy, now: () => Date.now()
    }).then((r) => {
      const cats = (r.app && r.app.categories) || null;
      const data = w.AbacoData.createDataService({
        ledger: r.ledger, app: r.app, store: r.store,
        onCommit: () => { if (w.AbacoShare) { const v = data.view(); w.AbacoShare.publish(v, { categories: v.app.categories || cats }); } }
      });
      return { data, categories: cats };
    });
    return headless;
  }

  /* Punto de entrada desde Android: aplica y responde por el puente con el resultado. */
  async function handle(requestId, reqJson) {
    let result;
    try {
      const req = JSON.parse(reqJson);
      if (live) {
        const data = await live.getData();
        if (!data) result = { ok: false, error: 'Ábaco aún está abriendo tus datos; intenta en un momento.' };
        else {
          result = await answer(data, String(requestId), req, { categories: live.getCategories(), sync: live.sync });
          const looked = req.action === 'run' && toolsApi().reads(req.tool); // una consulta no repinta: puede haber algo a medio escribir
          if (result.ok && !looked && live.after) { try { live.after(); } catch (e) { /* repintar no debe cambiar el resultado */ } }
        }
      } else {
        const h = await (headless || bootHeadless());
        result = await answer(h.data, String(requestId), req, { categories: h.categories });
      }
      if (result.alarms) {
        try { ring(result.alarms, globalThis.AndroidBridge); } catch (e) { /* el recordatorio quedó guardado aunque el aviso falle */ }
        delete result.alarms;
      }
    } catch (e) {
      result = { ok: false, error: 'Ábaco no pudo abrir tus datos: ' + (e && e.message ? e.message : 'error desconocido') };
    }
    try { globalThis.AuroraInBridge.done(String(requestId), JSON.stringify(result)); } catch (e) { /* sin puente: pruebas */ }
    return result;
  }

  return { applyRequest, answer, ring, notifId, pickAccount, pickCategory, attach, bootHeadless, handle, MAX_AMOUNT };
});
