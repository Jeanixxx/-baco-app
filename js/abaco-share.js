/* Ábaco · copia de solo lectura para Aurora (el asistente de voz).
 *
 * Ábaco guarda sus datos dentro del WebView, donde ninguna otra app puede verlos. Si la persona lo
 * activa en Ajustes, cada vez que se guarda algo esta pieza arma una copia RESUMIDA (totales, cuentas,
 * presupuestos, deudas y los últimos movimientos) y se la pasa a Android, que solo la entrega a Aurora
 * (app/src/main/java/mx/abaco/app/AuroraProvider.kt). Nunca incluye el PIN ni identificadores internos.
 * Apagado por defecto. En el navegador (sin AndroidBridge) no hace nada.
 */
(function (root) {
  'use strict';

  const MAX_MOVEMENTS = 400;

  /* La siguiente cuota sin pagar de cada compra a meses (la única fecha de pago que Ábaco conoce). */
  function upcoming(v, now) {
    const card = new Map((v.cards || []).map((c) => [c.id, c.name]));
    return (v.msiPlans || []).map((p) => {
      const next = (p.installments || []).filter((i) => !i.paid).sort((a, b) => a.due - b.due)[0];
      return next ? { concept: p.concept, card: card.get(p.cardId) || '', amount: next.amount, due: next.due } : null;
    }).filter((x) => x && x.due >= now - 31 * 86400000).sort((a, b) => a.due - b.due).slice(0, 8);
  }

  /* Arma la copia a partir de la vista de AbacoData (en pesos). Pura: sin DOM ni Android. */
  function buildSnapshot(view, now, { maxMovements = MAX_MOVEMENTS, categories = null } = {}) {
    const v = view || {};
    const accounts = (v.accounts || []).filter((a) => !a.internal && !a.archived);
    const nameOf = new Map((v.accounts || []).map((a) => [a.id, a.name]));
    const category = new Map();
    (v.expenses || []).forEach((e) => category.set(e.id, e.category || 'general'));
    (v.incomes || []).forEach((e) => category.set(e.id, e.type || 'otro'));
    const movements = (v.historial || [])
      .slice()
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, maxMovements)
      .map((e) => ({
        at: e.created_at, type: e.type, description: e.description || '', amount: e.amount, direction: e.direction,
        category: category.get(e.id) || '', account: nameOf.get(e.accountId) || ''
      }));
    return {
      v: 1,
      at: now,
      totals: v.totals || {},
      accounts: accounts.map((a) => ({ name: a.name, type: a.type, balance: a.balance })),
      cards: (v.cards || []).map((c) => ({ name: c.name, limit: c.limit, owed: c.balance })),
      budgets: (v.budgets || []).map((b) => ({ category: b.category, amount: b.amount, spent: b.spent, remaining: b.remaining })),
      loans: (v.loans || []).filter((l) => !l.paid && l.current > 0).map((l) => ({ name: l.name, owed: l.current, payment: l.payment })),
      owedToMe: (v.debtors || []).filter((d) => !d.settled && d.remaining > 0).map((d) => ({ person: d.person, concept: d.concept, amount: d.remaining })),
      movements,
      // para que Aurora pregunte con tus categorías reales y sepa que esta versión de Ábaco acepta anotaciones
      categories: (categories || []).map((c) => (typeof c === 'string' ? c : c && c.name)).filter(Boolean),
      upcoming: upcoming(v, now),
      accepts: ['gasto', 'ingreso', 'deshacer', 'tarjeta', 'pago_tarjeta', 'traspaso']
    };
  }

  const bridge = () => (typeof window !== 'undefined' ? window.AndroidBridge : null);
  const available = () => { const b = bridge(); return !!(b && typeof b.publishSnapshot === 'function'); };
  const enabled = () => { try { return available() && !!bridge().auroraShareEnabled(); } catch (e) { return false; } };

  function setEnabled(on, view, opts) {
    if (!available()) return;
    bridge().setAuroraShareEnabled(!!on);
    if (on && view) publish(view, opts); // al encender, la copia queda lista de inmediato
  }

  /* Pasa la copia a Android si la persona la activó. Devuelve si se publicó. */
  function publish(view, opts) {
    if (!enabled()) return false;
    try { bridge().publishSnapshot(JSON.stringify(buildSnapshot(view, Date.now(), opts || {}))); return true; } catch (e) { return false; }
  }

  const api = { buildSnapshot, available, enabled, setEnabled, publish };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') root.AbacoShare = api;
})(typeof window !== 'undefined' ? window : globalThis);
