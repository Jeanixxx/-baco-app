/* Ábaco · herramientas para Aurora (contrato v2; ver docs/aurora.md).
 *
 * El catálogo de todo lo que Aurora puede hacer aquí y su ejecución, sobre la MISMA capa de datos que usa la
 * pantalla (núcleo + datos no financieros). Nada mueve dinero real: Ábaco solo registra.
 *
 *  - Cada orden es todo o nada: trabaja sobre una copia (data.transact) y, si falta algo o es ambiguo, contesta con
 *    una pregunta corta sin cambiar nada.
 *  - Mismo id de orden, misma respuesta: queda anotado junto con el cambio, en el mismo guardado.
 *  - Todo se puede deshacer: se guarda qué registros cambió la orden (antes y después) y qué movimientos agregó.
 *    Deshacer revierte esa orden y solo esa; si la persona cambió eso después, no lo pisa.
 *
 * Agregar una herramienta = un tool(...) aquí, su prueba en tests/aurora-tools.test.js y `node tests/catalogo.js`
 * (aurora-tools.json es lo que Android entrega sin abrir la app). Pura: sin DOM ni Android.
 * Browser: window.AbacoAuroraTools. Node: module.exports.
 */
(function (root, factory) {
  const dep = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const api = factory(dep('AbacoFinance', './abaco-finance.js'), dep('AbacoExtras', './abaco-extras.js'), dep('AbacoSimulate', './abaco-simulate.js'),
    dep('AbacoIntent', './abaco-intent.js'), dep('AbacoData', './abaco-data.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AbacoAuroraTools = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (F, X, SIM, INTENT, DATA) {
  'use strict';

  const KEEP = 40;                 // órdenes de Aurora que se recuerdan (el contrato pide 20 o más)
  const MAX_AMOUNT = 10000000;     // diez millones: más que eso casi seguro es un error al dictar
  const MAX_TEXT = 120;
  const DEFAULT_CATS = [
    { id: 'comida', name: 'Comida', icon: '🍽️' }, { id: 'transporte', name: 'Transporte', icon: '🚗' }, { id: 'hogar', name: 'Hogar', icon: '🏠' },
    { id: 'ocio', name: 'Ocio', icon: '🎬' }, { id: 'salud', name: 'Salud', icon: '💊' }, { id: 'general', name: 'General', icon: '📦' }];
  const INCOME = { salario: 'salario', sueldo: 'salario', nomina: 'salario', quincena: 'salario', pago: 'salario', freelance: 'freelance', extra: 'extra', otro: 'otro' };
  const COLS = { todo: 'Por hacer', doing: 'En curso', done: 'Hecho' };

  /* ---------- palabras, montos y fechas ---------- */

  /* Lo que falta o no se entiende: se le contesta a la persona y no cambia nada. */
  class Ask extends Error {}
  const ask = (text) => { throw new Ask(text); };

  const fold = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const words = (s) => fold(s).split(/[^a-z0-9.]+/).map((w) => w.replace(/^\.+|\.+$/g, '')).filter(Boolean);
  const blank = (v) => v === undefined || v === null || String(v).trim() === '';
  const money = F.pesos;
  const two = (n) => String(n).padStart(2, '0');
  const iso = (t) => { const d = new Date(t); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); };
  const human = (t) => new Date(t).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' }) + (new Date(t).getFullYear() === new Date().getFullYear() ? '' : ' de ' + new Date(t).getFullYear());
  const clock = (t) => two(new Date(t).getHours()) + ':' + two(new Date(t).getMinutes());
  const join = (list, last = 'y') => list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' ' + last + ' ' + list[list.length - 1];
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const sentences = (parts) => parts.filter(Boolean).join(' ');

  const text = (a, k, question) => {
    const v = blank(a[k]) ? '' : String(a[k]).trim().replace(/\s+/g, ' ').slice(0, MAX_TEXT);
    return v || (question ? ask(question) : '');
  };

  /* Texto largo con varias cosas. Aurora corta cada dato en 500 letras: si llegó al tope, el final puede faltar. */
  const many = (a, k, question) => {
    const v = blank(a[k]) ? ask(question) : String(a[k]);
    if (v.length >= 500) ask('Son demasiados de una vez y puede faltar el final. Dímelos en dos partes.');
    return v.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
  };

  /* Monto en pesos. Sin `question` es opcional (devuelve null). */
  function amount(a, k, question, { zero = false } = {}) {
    if (blank(a[k])) return question ? ask(question) : null;
    const n = F.readMoney(a[k]);
    if (!Number.isFinite(n) || n < 0 || (!zero && n === 0)) ask('No entendí el monto «' + String(a[k]).slice(0, 40) + '». ' + (question || '¿Cuánto es, en pesos?'));
    if (n > MAX_AMOUNT) ask('Ese monto es demasiado grande; anótalo a mano si es correcto.');
    return n;
  }

  function number(a, k, question, { min = 0, max = 1000, whole = false } = {}) {
    if (blank(a[k])) return question ? ask(question) : null;
    const n = Number(String(a[k]).replace('%', '').trim());
    if (!Number.isFinite(n) || n < min || n > max || (whole && !Number.isInteger(n))) ask('«' + String(a[k]).slice(0, 40) + '» no me sirve ahí: ' + (question || 'necesito un número de ' + min + ' a ' + max + '.'));
    return n;
  }

  /* Fecha AAAA-MM-DD (también hoy, ayer, mañana). Devuelve una fecha a medianoche o null si no viene. */
  function date(ctx, a, k, question) {
    if (blank(a[k])) return question ? ask(question) : null;
    const s = fold(a[k]);
    const near = { hoy: 0, ayer: -1, manana: 1 }[s];
    const d = near === undefined ? F.parseDay(s) : F.plusDays(F.midnight(ctx.now), near);
    return d || ask('No entendí la fecha «' + String(a[k]).slice(0, 40) + '». ' + (question || '¿Qué día es?'));
  }

  /* Uno de varios valores cerrados. options: { valor: [sinónimos] }. */
  function option(a, k, options, question) {
    if (blank(a[k])) return question ? ask(question) : null;
    const q = fold(a[k]);
    const hit = Object.keys(options).find((key) => key === q || options[key].includes(q));
    return hit || ask('«' + String(a[k]).slice(0, 40) + '» no me sirve ahí. ¿' + cap(join(Object.keys(options), 'o')) + '?');
  }
  const YESNO = { si: ['s', 'yes', 'true', '1', 'claro'], no: ['n', 'false', '0'] };
  const RANGE = { mensual: ['mes', 'cada mes', 'al mes'], quincenal: ['quincena', 'cada quincena'], semanal: ['semana', 'cada semana'], anual: ['ano', 'cada ano', 'al ano'], pago: ['cada pago', 'cada dia de pago', 'dia de pago'] };

  /* Elige un registro por lo que la persona dijo: nombre exacto, o todas las palabras. Si hay duda, pregunta. */
  const FILLER = new Set(['el', 'la', 'los', 'las', 'de', 'del', 'mi', 'mis', 'a', 'al', 'lo', 'que', 'tarjeta', 'cuenta', 'deuda', 'suscripcion', 'sobre', 'meta', 'ahorro', 'prestamo', 'recordatorio']);
  function choose(list, wanted, { what, name, detail = () => '' }) {
    const show = (x) => name(x) + (detail(x) ? ' (' + detail(x) + ')' : '');
    const options = (xs) => join(xs.slice(0, 6).map(show), 'o');
    if (!list.length) ask('En Ábaco no tienes ' + what[1] + '.');
    if (blank(wanted)) return list.length === 1 ? list[0] : ask('¿Cuál ' + what[0] + ': ' + options(list) + '?');
    const q = fold(wanted);
    const exact = list.filter((x) => fold(name(x)) === q || fold(show(x)) === q);
    if (exact.length === 1) return exact[0];
    const all = words(q);
    const useful = all.filter((w) => !FILLER.has(w));
    const tokens = useful.length ? useful : all;
    const match = (x, from) => { const have = words(from(x)); return tokens.length && tokens.every((w) => have.some((h) => h.startsWith(w))); };
    const pool = exact.length ? exact : list;
    let hits = pool.filter((x) => match(x, name));
    if (hits.length !== 1) { const finer = pool.filter((x) => match(x, (y) => show(y).replace(/,(\d{3})/g, '$1'))); if (finer.length) hits = finer; }
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return ask('Hay ' + (hits.length === 2 ? 'dos' : hits.length) + ' así: ¿' + options(hits) + '?');
    return ask('No encontré «' + String(wanted).slice(0, 60) + '». Tienes: ' + join(list.slice(0, 8).map(name)) + '.');
  }

  /* ---------- lo que cada herramienta usa ---------- */

  /* L: ledger, A: datos no financieros. En las que escriben, los dos son copias (data.transact). */
  function context(L, A, now) {
    const ctx = {
      L, A, now,
      view: () => DATA.buildView(L, A),
      extras() { A.extras = X.normalize(A.extras); return A.extras; },
      list(k) { if (!Array.isArray(A[k])) A[k] = []; return A[k]; },
      item: (fields) => ({ id: L.uid(), ...fields, user_id: A.user_id || null, created_at: now }),
      cats: () => (Array.isArray(A.categories) && A.categories.length ? A.categories : DEFAULT_CATS),
      cat: (id) => { const c = ctx.cats().find((x) => x.id === id); return c ? c.name : cap(String(id)); },
      money: (v, what) => choose(v.accounts.filter((a) => a.kind === 'liquid' && !a.internal), what, { what: ['cuenta', 'cuentas'], name: (a) => a.name }),
      left: (id) => { const a = ctx.view().accounts.find((x) => x.id === id); return a ? 'Te quedan ' + money(a.balance) + ' en ' + a.name + '.' : ''; }
    };
    /* Cuenta de dinero de un dato opcional: vacío solo sirve si hay una. */
    ctx.account = (a, k = 'cuenta') => ctx.money(ctx.view(), a[k]);
    ctx.card = (a, k = 'tarjeta') => choose(ctx.view().cards, a[k], { what: ['tarjeta', 'tarjetas'], name: (c) => c.name });
    /* De dónde sale un gasto: una cuenta o una tarjeta de crédito. */
    ctx.payer = (a, k = 'cuenta') => {
      const v = ctx.view();
      const accounts = v.accounts.filter((x) => x.kind === 'liquid' && !x.internal);
      if (blank(a[k]) && accounts.length === 1) return { account: accounts[0] };
      const all = accounts.concat(v.cards.map((c) => ({ ...c, card: true })));
      const hit = choose(all, a[k], { what: ['cuenta', 'cuentas'], name: (x) => x.name });
      return hit.card ? { card: hit } : { account: hit };
    };
    /* Categoría por nombre. strict: si no existe, pregunta; si no, adivina por la descripción o usa general. */
    ctx.category = (wanted, description, strict) => {
      const cats = ctx.cats();
      if (blank(wanted)) return { id: strict ? ask('¿De qué categoría? Tienes: ' + join(cats.map((c) => c.name)) + '.') : (INTENT && description && INTENT.guessCategory(description, cats)) || 'general' };
      const q = fold(wanted);
      const hit = cats.find((c) => fold(c.id) === q || fold(c.name) === q) || cats.find((c) => fold(c.name).startsWith(q) || q.startsWith(fold(c.name)));
      if (hit) return { id: hit.id };
      return strict ? ask('No tienes la categoría «' + wanted + '». Tienes: ' + join(cats.map((c) => c.name)) + '. Si quieres, la creo primero.') : { id: 'general', missing: wanted };
    };
    return ctx;
  }

  /* Cuándo pasó: hoy = ahora mismo; otro día = a mediodía. No se anota nada en el futuro. */
  function when(ctx, a, k = 'fecha') {
    const d = date(ctx, a, k);
    if (!d) return null;
    if (d > ctx.now) ask('Esa fecha todavía no llega. ¿Qué día fue?');
    return d.getTime() === F.midnight(ctx.now).getTime() ? ctx.now : F.noon(d);
  }
  const onDay = (ctx, at) => (at == null || iso(at) === iso(ctx.now) ? '' : ' del ' + human(at));

  /* Próximo cobro: AAAA-MM-DD o solo el día del mes («15»). */
  function chargeDate(ctx, a, k, question) {
    if (blank(a[k])) return question ? ask(question) : null;
    const n = Number(String(a[k]).trim());
    if (Number.isInteger(n) && n >= 1 && n <= 31) return iso(F.nextCharge({ date: iso(new Date(2000, 0, n)) }, ctx.now));
    return iso(date(ctx, a, k, question));
  }

  const EVERY = { mensual: 'al mes', quincenal: 'cada quincena', semanal: 'cada semana', anual: 'al año', pago: 'cada día de pago' };
  const subText = (ctx, s) => {
    const d = s.active === false ? null : F.nextCharge(s, ctx.now, ctx.A.extras);
    return s.name + ', ' + money(s.amount) + ' ' + (EVERY[s.range] || EVERY.mensual) + (s.active === false ? ' (en pausa)' : d ? ', se cobra el ' + human(d) : '');
  };
  const pickSub = (ctx, a, filter) => choose(ctx.list('subscriptions').filter(filter || (() => true)), a.suscripcion, { what: ['suscripción', 'suscripciones'], name: (s) => s.name, detail: (s) => money(s.amount) });
  const pickLoan = (ctx, a) => choose(ctx.view().loans.filter((l) => l.current > 0), a.deuda, { what: ['deuda', 'deudas pendientes'], name: (l) => l.name, detail: (l) => money(l.current) });
  const pickDebtor = (ctx, a) => choose(ctx.view().debtors.filter((d) => !d.settled), a.persona, { what: ['persona', 'personas que te deban'], name: (d) => d.person, detail: (d) => d.concept + ' ' + money(d.remaining) });
  const pickSaving = (ctx, a, k = 'ahorro') => choose(ctx.view().savings, a[k], { what: ['ahorro', 'ahorros ni metas'], name: (s) => s.name, detail: (s) => money(s.current) });
  const pickBudget = (ctx, wanted) => choose(ctx.view().budgets, wanted, { what: ['sobre', 'sobres'], name: (b) => ctx.cat(b.category) });
  const pickPlan = (ctx, a) => choose(ctx.view().msiPlans, a.compra, { what: ['compra a meses', 'compras a meses'], name: (p) => p.concept, detail: (p) => money(p.total) });
  const goalText = (g) => g.name + ': llevas ' + money(g.current) + (g.target > 0 ? ' de ' + money(g.target) : '') + (g.due ? ', para el ' + human(F.parseDay(g.due)) : '');
  const reminderText = (r) => r.text + ', el ' + human(r.when) + ' a las ' + clock(r.when);
  const planText = (v, p) => { const next = p.installments.find((i) => !i.paid); return p.concept + (next ? ': faltan ' + p.installments.filter((i) => !i.paid).length + ' de ' + p.months + ', la siguiente de ' + money(next.amount) + ' el ' + human(next.due) : ': ya está pagada'); };

  /* Un movimiento por lo que se dijo: «lo último», «tacos», «85» o «tacos 85». Los idénticos cuentan como el más nuevo. */
  function pickMovement(ctx, wanted, types) {
    const name = (e) => e.description;
    const detail = (e) => money(amountOf(e)) + ' del ' + human(e.at);
    const list = ctx.L.entries.filter((e) => !e.reversed && types.includes(e.type)).sort((a, b) => b.at - a.at);
    if (!list.length) ask('En Ábaco no hay movimientos así.');
    if (blank(wanted)) ask('¿Qué movimiento? Dime qué fue o de cuánto.');
    if (/^(lo |el |la )?(ultimo|ultima)( gasto| ingreso| movimiento| compra)?$/.test(fold(wanted))) {
      const newest = [...ctx.L.entries].reverse().filter((e) => !e.reversed && types.includes(e.type));
      const only = /gasto|compra/.test(fold(wanted)) ? 'gasto' : /ingreso/.test(fold(wanted)) ? 'ingreso' : null;
      return newest.find((e) => !only || e.type === only) || list[0];
    }
    const q = fold(wanted).replace(/\$/g, '').replace(/(\d),(\d{3})/g, '$1$2');
    const tokens = q.split(/[^a-z0-9.-]+/).filter((w) => w && !FILLER.has(w) && !['pesos', 'gasto', 'ingreso', 'compra'].includes(w));
    const hits = list.filter((e) => {
      const have = words(e.description + ' ' + ctx.cat((e.meta || {}).category || ''));
      return tokens.length && tokens.every((w) => (/^\d+(\.\d+)?$/.test(w) ? Number(w) === amountOf(e) || have.includes(w) : /^\d{4}-\d{2}-\d{2}$/.test(w) ? iso(e.at) === w : have.some((h) => h.startsWith(w))));
    });
    const distinct = hits.filter((e, i) => hits.findIndex((x) => name(x) === name(e) && detail(x) === detail(e)) === i);
    if (distinct.length === 1) return distinct[0];
    if (!distinct.length) ask('No encontré «' + String(wanted).slice(0, 60) + '» en tus movimientos. ¿De cuánto fue o qué día?');
    return ask('Hay ' + (distinct.length === 2 ? 'dos' : 'varios') + ' así: ¿' + join(distinct.slice(0, 4).map((e) => name(e) + ', ' + detail(e)), 'o') + '?');
  }
  const own = (e) => e.postings.find((p) => p.account.indexOf('ext:') !== 0) || e.postings[0];
  const amountOf = (e) => Math.max(...e.postings.map((p) => Math.abs(p.amount))) / 100;

  /* Anota un gasto (en cuenta o tarjeta) o un ingreso y devuelve lo que hay que decir. */
  function addExpense(ctx, { amount: n, description, category, from, at }) {
    const e = from.card
      ? ctx.L.cardCharge({ cardId: from.card.id, amount: n, description, category, source: 'aurora', at })
      : ctx.L.expense({ amount: n, description, category, accountId: from.account.id, source: 'aurora', at });
    return e;
  }
  const afterPay = (ctx, from) => (from.card ? 'Ahora debes ' + money(ctx.view().cards.find((c) => c.id === from.card.id).balance) + ' en ' + from.card.name + '.' : ctx.left(from.account.id));

  /* ---------- catálogo ---------- */

  const tools = [];
  /* kind: 'read' o, si cambia algo, 'create' | 'change' | 'delete' (delete pide el sí antes, con `confirm`). */
  function tool(name, kind, description, params, fn, confirm) { tools.push({ name, kind, description, params, fn, confirm }); }

  const P = {
    cuenta: '(opcional) nombre de la cuenta; vacío = la única que haya',
    pagador: '(opcional) de qué cuenta o tarjeta de crédito sale; vacío = la única cuenta que haya',
    fecha: '(opcional) AAAA-MM-DD; vacío = hoy',
    cada: 'mensual, quincenal, semanal, anual o pago (cada día de pago)'
  };

  /* --- resumen y movimientos --- */

  tool('ver_resumen', 'read', 'Cuánto dinero hay, cuánto se debe y cuánto es libre de verdad (sin el colchón ni lo que se cobra antes del siguiente pago)', {}, (ctx) => {
    const v = ctx.view();
    const r = F.free(v, ctx.A, ctx.now);
    return sentences(['Disponible: ' + money(v.totals.available) + '.', 'Libre: ' + money(Math.max(0, r.free)) + ' (quitando ' + money(r.cushion) + ' de colchón y ' + money(r.due) + ' que se cobran antes del ' + human(r.until) + ').',
      v.totals.debt ? 'Debes ' + money(v.totals.debt) + '.' : 'No debes nada.', 'Patrimonio: ' + money(v.totals.netWorth) + '.']);
  });

  tool('ver_cuentas', 'read', 'Saldo de cada cuenta y lo que se debe en cada tarjeta', {}, (ctx) => {
    const v = ctx.view();
    const acc = v.accounts.filter((a) => !a.internal).map((a) => a.name + ' ' + money(a.balance));
    const cards = v.cards.map((c) => c.name + ' debes ' + money(c.balance) + (c.limit ? ' de ' + money(c.limit) : ''));
    return sentences([acc.length ? 'Cuentas: ' + join(acc) + '.' : 'No hay cuentas.', cards.length ? 'Tarjetas: ' + join(cards) + '.' : '']);
  });

  tool('ver_movimientos', 'read', 'Busca movimientos y dice cuánto suman', {
    texto: '(opcional) palabra de la descripción', categoria: '(opcional) nombre de la categoría', tipo: '(opcional) gasto o ingreso',
    desde: '(opcional) AAAA-MM-DD', hasta: '(opcional) AAAA-MM-DD', cantidad: '(opcional) cuántos decir, hasta 30; vacío = 10'
  }, (ctx, a) => {
    const v = ctx.view();
    const from = date(ctx, a, 'desde');
    const to = date(ctx, a, 'hasta');
    const type = option(a, 'tipo', { gasto: ['gastos'], ingreso: ['ingresos'] });
    const cat = blank(a.categoria) ? null : ctx.category(a.categoria, '', true).id;
    const q = words(a.texto);
    const list = [...v.expenses.map((e) => ({ ...e, t: 'gasto' })), ...v.incomes.map((e) => ({ ...e, t: 'ingreso' }))]
      .filter((e) => (!type || e.t === type) && (!cat || (e.t === 'gasto' && e.category === cat)) && (!from || e.created_at >= from.getTime()) && (!to || e.created_at < F.plusDays(to, 1).getTime()) &&
        q.every((w) => words(e.description).some((h) => h.startsWith(w)))).sort((x, y) => y.created_at - x.created_at);
    if (!list.length) return 'No hay movimientos así.';
    const total = (t) => list.filter((e) => e.t === t).reduce((s, e) => s + e.amount, 0);
    const shown = list.slice(0, number(a, 'cantidad', '', { min: 1, max: 30, whole: true }) || 10);
    return plural(list.length, 'movimiento', 'movimientos') + ': gastos ' + money(total('gasto')) + ', ingresos ' + money(total('ingreso')) + '. ' +
      shown.map((e) => (e.t === 'ingreso' ? '+' : '') + money(e.amount) + ' ' + e.description + ' (' + (e.t === 'gasto' ? ctx.cat(e.category) + ', ' : '') + human(e.created_at) + ')').join('; ') + '.';
  });

  tool('registrar_gasto', 'create', 'Anota un gasto', { monto: 'pesos', que: 'en qué fue', categoria: '(opcional) nombre de la categoría; vacío = se adivina', cuenta: P.pagador, fecha: P.fecha }, (ctx, a) => {
    const n = amount(a, 'monto', '¿De cuánto fue el gasto?');
    const que = text(a, 'que', '¿En qué fue el gasto?');
    const from = ctx.payer(a);
    const cat = ctx.category(a.categoria, que);
    const at = when(ctx, a);
    addExpense(ctx, { amount: n, description: que, category: cat.id, from, at });
    return { label: 'gasto de ' + money(n) + ' en ' + que, message: sentences(['Anoté ' + money(n) + ' de ' + que + onDay(ctx, at) + ' en ' + ctx.cat(cat.id) + ', con ' + (from.card || from.account).name + '.',
      cat.missing ? 'No tienes la categoría «' + cat.missing + '».' : '', afterPay(ctx, from)]) };
  });

  tool('registrar_ingreso', 'create', 'Anota dinero que llegó', { monto: 'pesos', que: '(opcional) de qué fue', tipo: '(opcional) salario, freelance, extra u otro', cuenta: '(opcional) a qué cuenta llegó; vacío = la única que haya', fecha: P.fecha }, (ctx, a) => {
    const n = amount(a, 'monto', '¿Cuánto te llegó?');
    const que = text(a, 'que') || 'Ingreso';
    const type = blank(a.tipo) ? INCOME[fold(que)] || 'otro' : INCOME[fold(a.tipo)] || ask('¿Qué tipo de ingreso es: salario, freelance, extra u otro?');
    const acc = ctx.account(a);
    const at = when(ctx, a);
    ctx.L.income({ amount: n, description: que, type, accountId: acc.id, at });
    return { label: 'ingreso de ' + money(n), message: 'Anoté un ingreso de ' + money(n) + ' (' + que + ')' + onDay(ctx, at) + ' en ' + acc.name + '. Ahora hay ' + money(ctx.view().accounts.find((x) => x.id === acc.id).balance) + '.' };
  });

  tool('registrar_varios', 'create', 'Anota varios gastos o ingresos de una vez; si uno no se entiende, no anota ninguno', {
    movimientos: 'monto y en qué fue, separados por punto y coma; con + si es un ingreso: «85 tacos; 40 camión; +500 venta»', cuenta: P.pagador, fecha: P.fecha
  }, (ctx, a) => {
    const pieces = many(a, 'movimientos', '¿Qué movimientos anoto? Dime cada monto y en qué fue.');
    const from = ctx.payer(a);
    const at = when(ctx, a);
    const said = [];
    for (const piece of pieces) {
      const m = /\$?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:pesos)?/i.exec(piece);
      const n = m ? F.readMoney(m[1]) : NaN;
      const income = /^\+|^ingreso\b/i.test(piece);
      const que = m ? (piece.slice(0, m.index) + ' ' + piece.slice(m.index + m[0].length)).replace(/^\s*(\+|ingreso|gasto)\s*/i, '').replace(/\s+/g, ' ').trim().replace(/^(de|en|para)\s+/i, '').slice(0, MAX_TEXT) : '';
      if (!(n > 0) || n > MAX_AMOUNT) ask('No entendí el monto de «' + piece.slice(0, 60) + '». ¿De cuánto fue?');
      if (!que) ask('¿En qué fueron los ' + money(n) + '?');
      if (income && from.card) ask('Un ingreso no puede llegar a una tarjeta de crédito. ¿A qué cuenta llegó «' + que + '»?');
      if (income) ctx.L.income({ amount: n, description: que, type: INCOME[fold(que)] || 'otro', accountId: from.account.id, at });
      else addExpense(ctx, { amount: n, description: que, category: ctx.category('', que).id, from, at });
      said.push((income ? '+' : '') + money(n) + ' ' + que);
    }
    if (!said.length) ask('¿Qué movimientos anoto? Dime cada monto y en qué fue.');
    return { label: plural(said.length, 'movimiento', 'movimientos') + ' (' + join(said.slice(0, 3)) + ')', message: 'Anoté ' + plural(said.length, 'movimiento', 'movimientos') + onDay(ctx, at) + ' con ' + (from.card || from.account).name + ': ' + join(said) + '. ' + afterPay(ctx, from) };
  });

  tool('corregir_movimiento', 'change', 'Corrige un gasto o ingreso ya anotado: monto, descripción, categoría, cuenta o fecha', {
    movimiento: 'cuál: «el último», qué fue o de cuánto («tacos 85»)', monto: '(opcional) monto correcto', que: '(opcional) descripción correcta', categoria: '(opcional) categoría correcta, si es gasto',
    tipo: '(opcional) si es ingreso: salario, freelance, extra u otro', cuenta: '(opcional) cuenta o tarjeta correcta', fecha: '(opcional) fecha correcta, AAAA-MM-DD'
  }, (ctx, a) => {
    const e = pickMovement(ctx, a.movimiento, ['gasto', 'ingreso']);
    const n = amount(a, 'monto');
    const que = text(a, 'que');
    const income = e.type === 'ingreso';
    if (income && !blank(a.categoria)) ask('Los ingresos no llevan categoría; pueden ser salario, freelance, extra u otro.');
    const cat = blank(a.categoria) ? null : ctx.category(a.categoria, '', true).id;
    const type = blank(a.tipo) ? null : income ? INCOME[fold(a.tipo)] || ask('¿Qué tipo de ingreso es: salario, freelance, extra u otro?') : ask('Eso es un gasto: puedo cambiarle la categoría, no el tipo.');
    const at = when(ctx, a);
    const to = blank(a.cuenta) ? null : income ? { account: ctx.account(a) } : ctx.payer(a);
    if (n === null && !que && !cat && !type && at === null && !to) ask('¿Qué le corrijo a «' + e.description + '»: monto, descripción, categoría, cuenta o fecha?');
    const before = e.description + ', ' + money(amountOf(e));
    const now = n === null && at === null && !to ? ctx.L.annotate(e.id, { description: que, category: cat, incomeType: type })
      : ctx.L.correct(e.id, { amount: n, description: que, category: cat, incomeType: type, at, accountId: to ? (to.card ? to.card.wallet_id : to.account.id) : null });
    const where = ctx.L.accounts.get(own(now).account).name;
    return { label: 'corrección de ' + before, message: 'Corregí «' + before + '»: quedó ' + now.description + ', ' + money(amountOf(now)) + (income ? '' : ', en ' + ctx.cat(now.meta.category)) + ', con ' + where + ', del ' + human(now.at) + '.' };
  });

  const DELETABLE = ['gasto', 'ingreso', 'transferencia', 'pago_tarjeta', 'aporte_ahorro'];
  tool('borrar_movimiento', 'delete', 'Borra un gasto, ingreso, traspaso, pago de tarjeta o aporte a un ahorro, y corrige el saldo', { movimiento: 'cuál: «el último», qué fue o de cuánto («tacos 85»)' }, (ctx, a) => {
    const e = pickMovement(ctx, a.movimiento, DELETABLE);
    ctx.L.reverse(e.id);
    const what = e.description + ', ' + money(amountOf(e)) + ' del ' + human(e.at);
    return { label: 'borrar ' + what, message: 'Borré ' + what + ', y corregí el saldo.' };
  }, '¿Borro el movimiento {movimiento}?');

  /* --- cuentas y tarjetas --- */

  const free = (ctx, name, list, what) => { if (list.some((x) => fold(x.name) === fold(name))) ask('Ya tienes ' + what + ' «' + name + '». ¿Qué otro nombre le pongo?'); };

  tool('crear_cuenta', 'create', 'Agrega una cuenta de dinero', { nombre: 'nombre de la cuenta', tipo: '(opcional) efectivo, débito o ahorro; vacío = débito', saldo: '(opcional) cuánto tiene hoy' }, (ctx, a) => {
    const name = text(a, 'nombre', '¿Cómo se llama la cuenta?');
    const type = option(a, 'tipo', { efectivo: [], debito: ['banco'], ahorro: [] }) || 'debito';
    const saldo = amount(a, 'saldo', '', { zero: true }) || 0;
    free(ctx, name, ctx.view().accounts, 'la cuenta');
    ctx.L.createAccount({ name, type: type === 'debito' ? 'débito' : type, balance: saldo });
    return { label: 'cuenta ' + name, message: 'Agregué la cuenta ' + name + ' con ' + money(saldo) + '.' };
  });

  const plainAccounts = (ctx) => ctx.view().accounts.filter((x) => !x.internal);
  tool('cambiar_cuenta', 'change', 'Cambia el nombre de una cuenta o ajusta su saldo a lo que tiene de verdad', { cuenta: 'nombre de la cuenta', nombre: '(opcional) nombre nuevo', saldo: '(opcional) saldo real de hoy' }, (ctx, a) => {
    const acc = choose(plainAccounts(ctx), a.cuenta, { what: ['cuenta', 'cuentas'], name: (x) => x.name });
    const name = text(a, 'nombre');
    const saldo = amount(a, 'saldo', '', { zero: true });
    if (!name && saldo === null) ask('¿Qué le cambio a ' + acc.name + ': el nombre o el saldo?');
    if (name && fold(name) !== fold(acc.name)) free(ctx, name, ctx.view().accounts, 'la cuenta');
    if (name) ctx.L.renameAccount(acc.id, name);
    if (saldo !== null) ctx.L.adjustBalance(acc.id, saldo);
    return { label: 'cambio en la cuenta ' + acc.name, message: (name && name !== acc.name ? acc.name + ' ahora se llama ' + name : 'Cuenta ' + acc.name) + (saldo !== null ? ': ajusté el saldo de ' + money(acc.balance) + ' a ' + money(saldo) : '') + '.' };
  });

  tool('quitar_cuenta', 'delete', 'Archiva una cuenta que ya está en cero (sus movimientos se conservan)', { cuenta: 'nombre de la cuenta' }, (ctx, a) => {
    const acc = choose(plainAccounts(ctx), a.cuenta, { what: ['cuenta', 'cuentas'], name: (x) => x.name });
    if (acc.balance !== 0) ask(acc.name + ' todavía tiene ' + money(acc.balance) + '. ¿A qué cuenta paso ese dinero primero?');
    ctx.L.archiveAccount(acc.id);
    return { label: 'quitar la cuenta ' + acc.name, message: 'Archivé la cuenta ' + acc.name + '.' };
  }, '¿Quito la cuenta {cuenta}?');

  tool('traspasar', 'create', 'Anota que se pasó dinero de una cuenta a otra', { monto: 'pesos', desde: 'cuenta de donde sale', hacia: 'cuenta a donde llega', fecha: P.fecha }, (ctx, a) => {
    const n = amount(a, 'monto', '¿Cuánto pasaste?');
    const v = ctx.view();
    if (blank(a.desde)) ask('¿De qué cuenta salió?');
    if (blank(a.hacia)) ask('¿A qué cuenta llegó?');
    const from = ctx.money(v, a.desde);
    const to = ctx.money(v, a.hacia);
    const at = when(ctx, a);
    ctx.L.transfer({ fromId: from.id, toId: to.id, amount: n, at });
    return { label: 'traspaso de ' + money(n) + ' de ' + from.name + ' a ' + to.name, message: 'Anoté el traspaso de ' + money(n) + onDay(ctx, at) + ' de ' + from.name + ' a ' + to.name + '. ' + ctx.left(from.id) };
  });

  tool('crear_tarjeta', 'create', 'Agrega una tarjeta de crédito', { nombre: 'nombre o banco', limite: '(opcional) límite de crédito en pesos' }, (ctx, a) => {
    const name = text(a, 'nombre', '¿Cómo se llama la tarjeta?');
    const limit = amount(a, 'limite', '', { zero: true }) || 0;
    free(ctx, name, ctx.view().cards, 'la tarjeta');
    ctx.L.createCard({ name, limit });
    return { label: 'tarjeta ' + name, message: 'Agregué la tarjeta ' + name + (limit ? ' con límite de ' + money(limit) : '') + '.' };
  });

  tool('cambiar_tarjeta', 'change', 'Cambia el nombre o el límite de una tarjeta', { tarjeta: 'nombre de la tarjeta', nombre: '(opcional) nombre nuevo', limite: '(opcional) límite nuevo' }, (ctx, a) => {
    const c = ctx.card(a);
    const name = text(a, 'nombre');
    const limit = amount(a, 'limite', '', { zero: true });
    if (!name && limit === null) ask('¿Qué le cambio a ' + c.name + ': el nombre o el límite?');
    if (name && fold(name) !== fold(c.name)) free(ctx, name, ctx.view().cards, 'la tarjeta');
    ctx.L.updateCard({ cardId: c.id, ...(name ? { name } : {}), ...(limit !== null ? { limit } : {}) });
    return { label: 'cambio en la tarjeta ' + c.name, message: 'La tarjeta ' + c.name + ' quedó como ' + (name || c.name) + (limit !== null ? ', con límite de ' + money(limit) : '') + '.' };
  });

  tool('pagar_tarjeta', 'create', 'Anota un pago a la tarjeta (las compras a meses se pagan con pagar_mensualidad)', { tarjeta: 'nombre de la tarjeta', monto: '(opcional) pesos; vacío = todo lo que se debe fuera de las compras a meses', cuenta: P.cuenta }, (ctx, a) => {
    const c = ctx.card(a);
    const inMonths = ctx.view().msiPlans.filter((p) => p.cardId === c.id).reduce((s, p) => s + p.installments.filter((i) => !i.paid).reduce((x, i) => x + i.amount, 0), 0);
    const owed = Math.max(0, Math.round((c.balance - inMonths) * 100) / 100);
    const n = amount(a, 'monto') || owed || ask('En ' + c.name + ' no debes nada fuera de las compras a meses.');
    const acc = ctx.account(a);
    ctx.L.cardPayment({ cardId: c.id, accountId: acc.id, amount: n });
    return { label: 'pago de ' + money(n) + ' a ' + c.name, message: 'Anoté el pago de ' + money(n) + ' a ' + c.name + '; ahora debes ' + money(ctx.view().cards.find((x) => x.id === c.id).balance) + '. ' + ctx.left(acc.id) };
  });

  tool('quitar_tarjeta', 'delete', 'Quita una tarjeta sin deuda, con sus compras a meses ya pagadas', { tarjeta: 'nombre de la tarjeta' }, (ctx, a) => {
    const c = ctx.card(a);
    if (c.balance > 0) ask('No puedo quitar ' + c.name + ': todavía debes ' + money(c.balance) + '.');
    ctx.L.deleteCard(c.id);
    return { label: 'quitar la tarjeta ' + c.name, message: 'Quité la tarjeta ' + c.name + '.' };
  }, '¿Quito la tarjeta {tarjeta}?');

  /* --- meses sin intereses --- */

  tool('ver_compras_a_meses', 'read', 'Compras a meses sin intereses: cuántas mensualidades faltan y cuándo toca la siguiente', {}, (ctx) => {
    const v = ctx.view();
    return v.msiPlans.length ? v.msiPlans.map((p) => planText(v, p)).join('; ') + '.' : 'No tienes compras a meses.';
  });

  tool('crear_compra_a_meses', 'create', 'Anota una compra a meses sin intereses en una tarjeta', { que: 'qué se compró', total: 'precio total en pesos', meses: 'número de meses, de 2 a 48', tarjeta: '(opcional) nombre de la tarjeta; vacío = la única que haya', ya_pagadas: '(opcional) mensualidades ya pagadas', fecha: '(opcional) día de la compra, AAAA-MM-DD; vacío = hoy' }, (ctx, a) => {
    const que = text(a, 'que', '¿Qué compraste a meses?');
    const total = amount(a, 'total', '¿Cuánto costó en total?');
    const months = number(a, 'meses', '¿A cuántos meses, de 2 a 48?', { min: 2, max: 48, whole: true });
    const paidBefore = number(a, 'ya_pagadas', '', { max: months, whole: true }) || 0;
    const card = ctx.card(a);
    const at = when(ctx, a);
    const plan = ctx.L.msiPurchase({ cardId: card.id, concept: que, total, months, paidBefore, purchaseDate: iso(at || ctx.now) });
    return { label: que + ' a ' + months + ' meses', message: 'Anoté ' + que + ' por ' + money(total) + ' a ' + months + ' meses en ' + card.name + ': ' + money(plan.installments[0].amount / 100) + ' al mes' + (paidBefore ? ', con ' + plural(paidBefore, 'ya pagada', 'ya pagadas') : '') + '.' };
  });

  tool('pagar_mensualidad', 'create', 'Marca como pagada la siguiente mensualidad de una compra a meses', { compra: 'qué se compró', mes: '(opcional) número de mensualidad; vacío = la siguiente', cuenta: P.cuenta }, (ctx, a) => {
    const plan = pickPlan(ctx, a);
    const num = number(a, 'mes', '', { min: 1, max: plan.months, whole: true });
    const inst = num ? plan.installments[num - 1] : plan.installments.find((i) => !i.paid);
    if (!inst || inst.paid) ask(num ? 'La mensualidad ' + num + ' de ' + plan.concept + ' ya está pagada.' : plan.concept + ' ya está pagada completa.');
    const acc = ctx.account(a);
    ctx.L.msiPayInstallment({ planId: plan.id, number: inst.number, accountId: acc.id });
    return { label: 'mensualidad ' + inst.number + ' de ' + plan.concept, message: 'Anoté la mensualidad ' + inst.number + ' de ' + plan.months + ' de ' + plan.concept + ', ' + money(inst.amount) + '. ' + ctx.left(acc.id) };
  });

  tool('desmarcar_mensualidad', 'change', 'Quita el pago de una mensualidad marcada por error; el dinero vuelve a su cuenta', { compra: 'qué se compró', mes: '(opcional) número de mensualidad; vacío = la última pagada' }, (ctx, a) => {
    const plan = pickPlan(ctx, a);
    const real = ctx.L.msiPlans.get(plan.id).installments;
    const num = number(a, 'mes', '', { min: 1, max: plan.months, whole: true });
    const inst = num ? real[num - 1] : real.filter((i) => i.paid && i.entryId).pop();
    if (!inst || !inst.paid || !inst.entryId) ask('Esa mensualidad de ' + plan.concept + ' no se pagó desde Ábaco, así que no hay pago que quitar.');
    ctx.L.msiRevertInstallment({ planId: plan.id, number: inst.number });
    return { label: 'desmarcar la mensualidad ' + inst.number + ' de ' + plan.concept, message: 'La mensualidad ' + inst.number + ' de ' + plan.concept + ' volvió a quedar pendiente y regresaron ' + money(inst.amount / 100) + ' a su cuenta.' };
  });

  /* --- suscripciones --- */

  tool('ver_suscripciones', 'read', 'Suscripciones: cuánto cuestan, cada cuánto y cuándo se cobran', {}, (ctx) => {
    const subs = ctx.list('subscriptions');
    if (!subs.length) return 'No tienes suscripciones anotadas.';
    const total = subs.filter((s) => s.active !== false).reduce((n, s) => n + F.monthly(s, ctx.A.extras), 0);
    return plural(subs.length, 'suscripción', 'suscripciones') + ', ' + money(total) + ' al mes en total: ' + subs.map((s) => subText(ctx, s)).join('; ') + '.';
  });

  tool('crear_suscripcion', 'create', 'Agrega una suscripción o un pago fijo que se repite', { nombre: 'nombre', monto: 'pesos de cada cobro', cada: '(opcional) ' + P.cada + '; vacío = mensual', proximo_cobro: '(opcional) próximo cobro AAAA-MM-DD, o solo el día del mes («15»); hace falta salvo que sea cada pago', cuenta: '(opcional) cuenta o tarjeta de donde sale' }, (ctx, a) => {
    const name = text(a, 'nombre', '¿Cómo se llama la suscripción?');
    const n = amount(a, 'monto', '¿Cuánto cuesta cada cobro?');
    const range = option(a, 'cada', RANGE) || 'mensual';
    const day = chargeDate(ctx, a, 'proximo_cobro', range === 'pago' ? '' : '¿Qué día se cobra ' + name + '?');
    const from = blank(a.cuenta) ? null : ctx.payer(a);
    const list = ctx.list('subscriptions');
    const same = list.find((s) => fold(s.name) === fold(name));
    if (same) ask('Ya tienes ' + subText(ctx, same) + '. ¿Quieres que la cambie?');
    const s = ctx.item({ name, amount: n, date: day || '', range });
    if (from) s.accountId = (from.card || from.account).id;
    list.push(s);
    return { label: 'suscripción ' + name, message: 'Agregué ' + subText(ctx, s) + (from ? ', con ' + (from.card || from.account).name : '') + '.' };
  });

  tool('cambiar_suscripcion', 'change', 'Cambia nombre, monto, frecuencia, fecha o cuenta de una suscripción', { suscripcion: 'nombre de la suscripción', nombre: '(opcional) nombre nuevo', monto: '(opcional) monto nuevo', cada: '(opcional) ' + P.cada, proximo_cobro: '(opcional) próximo cobro AAAA-MM-DD, o solo el día del mes', cuenta: '(opcional) cuenta o tarjeta de donde sale' }, (ctx, a) => {
    const s = pickSub(ctx, a);
    const old = s.name;
    const name = text(a, 'nombre');
    const n = amount(a, 'monto');
    const range = option(a, 'cada', RANGE);
    const day = chargeDate(ctx, a, 'proximo_cobro');
    const from = blank(a.cuenta) ? null : ctx.payer(a);
    if (!name && n === null && !range && !day && !from) ask('¿Qué le cambio a ' + old + ': nombre, monto, cada cuánto, fecha o cuenta?');
    if (range && range !== 'pago' && !day && !s.date) ask('¿Qué día se cobra ' + old + '?');
    if (name) s.name = name;
    if (n !== null) s.amount = n;
    if (range) s.range = range;
    if (day) s.date = day;
    if (from) s.accountId = (from.card || from.account).id;
    return { label: 'cambio en la suscripción ' + old, message: old + ' quedó así: ' + subText(ctx, s) + (from ? ', con ' + (from.card || from.account).name : '') + '.' };
  });

  tool('pausar_suscripcion', 'change', 'Pone una suscripción en pausa: se conserva pero deja de contar', { suscripcion: 'nombre de la suscripción' }, (ctx, a) => {
    const s = pickSub(ctx, a, (x) => x.active !== false);
    s.active = false;
    return { label: 'pausar ' + s.name, message: s.name + ' quedó en pausa en Ábaco; ya no cuenta en tus cobros. Cancelarla con quien te cobra es aparte.' };
  });

  tool('reanudar_suscripcion', 'change', 'Vuelve a contar una suscripción que estaba en pausa', { suscripcion: 'nombre de la suscripción' }, (ctx, a) => {
    const paused = ctx.list('subscriptions').filter((x) => x.active === false);
    if (!paused.length) ask('No tienes suscripciones en pausa.');
    const s = pickSub(ctx, a, (x) => x.active === false);
    delete s.active;
    return { label: 'reanudar ' + s.name, message: 'Reanudé ' + subText(ctx, s) + '.' };
  });

  tool('quitar_suscripcion', 'delete', 'Quita una suscripción de Ábaco (no la cancela con quien la cobra)', { suscripcion: 'nombre de la suscripción' }, (ctx, a) => {
    const s = pickSub(ctx, a);
    ctx.A.subscriptions = ctx.A.subscriptions.filter((x) => x !== s);
    return { label: 'quitar la suscripción ' + s.name, message: 'Quité ' + s.name + ' (' + money(s.amount) + ') de Ábaco. Cancelarla con quien te cobra es aparte.' };
  }, '¿Quito la suscripción {suscripcion}?');

  /* --- deudas y me deben --- */

  tool('ver_deudas', 'read', 'Lo que se debe: préstamos y tarjetas', {}, (ctx) => {
    const v = ctx.view();
    const loans = v.loans.filter((l) => l.current > 0).map((l) => { const d = F.nextLoanPayment(l, ctx.now); return l.name + ' ' + money(l.current) + ', pagas ' + money(Math.min(l.payment, l.current)) + ' al mes' + (d ? ', el siguiente el ' + human(d) : ''); });
    const cards = v.cards.filter((c) => c.balance > 0).map((c) => 'tarjeta ' + c.name + ' ' + money(c.balance));
    return loans.length + cards.length ? 'Debes ' + money(v.totals.debt) + ' en total: ' + loans.concat(cards).join('; ') + '.' : 'No debes nada.';
  });

  tool('crear_deuda', 'create', 'Anota un préstamo o una deuda que hay que pagar', { nombre: 'con quién o de qué es', monto: 'cuánto se debe hoy', meses: '(opcional) en cuántos meses se paga', mensualidad: '(opcional) cuánto se paga cada mes', tasa: '(opcional) interés anual en %', dia_de_pago: '(opcional) día del mes en que se paga, de 1 a 31', cuenta: '(opcional) a qué cuenta entró ese dinero; vacío = no entró nada nuevo a tus cuentas' }, (ctx, a) => {
    const name = text(a, 'nombre', '¿Con quién o de qué es la deuda?');
    const n = amount(a, 'monto', '¿Cuánto debes?');
    const pay = amount(a, 'mensualidad');
    const months = number(a, 'meses', '', { min: 1, max: 600, whole: true });
    const rate = number(a, 'tasa', '', { max: 1000 }) || 0;
    const day = number(a, 'dia_de_pago', '', { min: 1, max: 31, whole: true });
    const acc = blank(a.cuenta) ? null : ctx.account(a);
    if (pay && pay <= n * rate / 1200) ask('Con ' + money(pay) + ' al mes no alcanza ni para los intereses. ¿Cuánto pagas cada mes?');
    if (ctx.view().loans.some((l) => l.current > 0 && fold(l.name) === fold(name))) ask('Ya tienes una deuda «' + name + '». ¿Qué otro nombre le pongo?');
    const term = months || (pay ? Math.max(1, SIM.debtPayoff({ principal: n, annualRate: rate, payment: pay }).months) : 1);
    const l = ctx.L.loan({ name, principal: n, annualRate: rate, term, paymentCents: pay ? Math.round(pay * 100) : undefined, payDay: day, disburse: !!acc, accountId: acc ? acc.id : undefined });
    return { label: 'deuda ' + name, message: sentences(['Anoté la deuda ' + name + ' por ' + money(n) + (term > 1 ? ': ' + money(l.paymentC / 100) + ' al mes, ' + term + ' meses' : '') + (day ? ', se paga el día ' + day : '') + '.', acc ? 'El dinero entró a ' + acc.name + '.' : '']) };
  });

  tool('cambiar_deuda', 'change', 'Cambia nombre, mensualidad o día de pago de una deuda (no cambia lo que se debe)', { deuda: 'nombre de la deuda', nombre: '(opcional) nombre nuevo', mensualidad: '(opcional) cuánto se paga cada mes', dia_de_pago: '(opcional) día del mes, de 1 a 31' }, (ctx, a) => {
    const l = pickLoan(ctx, a);
    const name = text(a, 'nombre');
    const pay = amount(a, 'mensualidad');
    const day = number(a, 'dia_de_pago', '', { min: 1, max: 31, whole: true });
    if (!name && pay === null && !day) ask('¿Qué le cambio a ' + l.name + ': nombre, mensualidad o día de pago?');
    const r = ctx.L.updateLoan({ loanId: l.id, ...(name ? { name } : {}), ...(pay !== null ? { payment: pay } : {}), ...(day ? { payDay: day } : {}) });
    return { label: 'cambio en la deuda ' + l.name, message: 'La deuda ' + l.name + ' quedó como ' + r.name + ', ' + money(r.paymentC / 100) + ' al mes' + (r.payDay ? ', el día ' + r.payDay : '') + '.' };
  });

  tool('abonar_deuda', 'create', 'Anota un pago a una deuda', { deuda: 'nombre de la deuda', monto: '(opcional) pesos; vacío = la mensualidad', cuenta: P.cuenta }, (ctx, a) => {
    const l = pickLoan(ctx, a);
    const n = amount(a, 'monto');
    const acc = ctx.account(a);
    const r = ctx.L.loanPayment({ loanId: l.id, accountId: acc.id, amount: n == null ? undefined : n });
    const paid = (r.interestC + r.principalC) / 100;
    return { label: 'pago de ' + money(paid) + ' a ' + l.name, message: 'Anoté ' + money(paid) + ' a ' + l.name + (r.interestC ? ' (' + money(r.interestC / 100) + ' de intereses)' : '') + (n > paid ? ', que era todo lo que faltaba' : '') + (r.remainingC ? '; te falta ' + money(r.remainingC / 100) : '; quedó liquidada') + '. ' + ctx.left(acc.id) };
  });

  tool('quitar_deuda', 'delete', 'Quita una deuda anotada por error, con todos sus pagos; el dinero de esos pagos vuelve a las cuentas', { deuda: 'nombre de la deuda' }, (ctx, a) => {
    const l = pickLoan(ctx, a);
    ctx.L.deleteRecord(l.id);
    return { label: 'quitar la deuda ' + l.name, message: 'Quité la deuda ' + l.name + ' (debías ' + money(l.current) + ')' + (l.paid ? ' y sus pagos; ese dinero volvió a tus cuentas' : '') + '.' };
  }, '¿Quito la deuda {deuda} con todos sus pagos?');

  tool('ver_me_deben', 'read', 'Quién le debe dinero a la persona y cuánto', {}, (ctx) => {
    const list = ctx.view().debtors.filter((d) => !d.settled && d.remaining > 0);
    return list.length ? 'Te deben ' + money(list.reduce((s, d) => s + d.remaining, 0)) + ': ' + list.map((d) => d.person + ' ' + money(d.remaining) + ' (' + d.concept + ')').join('; ') + '.' : 'Nadie te debe.';
  });

  tool('prestar_dinero', 'create', 'Anota que alguien le debe dinero a la persona', { persona: 'quién debe', monto: 'pesos', concepto: '(opcional) de qué es', fecha: '(opcional) día acordado para pagar, AAAA-MM-DD', cuenta: '(opcional) de qué cuenta salió; «ninguna» si ya lo debía y no se descuenta; vacío = la única que haya' }, (ctx, a) => {
    const person = text(a, 'persona', '¿Quién te debe?');
    const n = amount(a, 'monto', '¿Cuánto te debe?');
    const concept = text(a, 'concepto') || 'Préstamo';
    const day = date(ctx, a, 'fecha');
    const none = /^ningun[ao]?$/.test(fold(a.cuenta));
    const acc = none ? null : ctx.account(a);
    if (acc) ctx.L.lend({ person, concept, amount: n, date: day ? iso(day) : '', accountId: acc.id });
    else ctx.L.importReceivable({ person, concept, amount: n, date: day ? iso(day) : '' });
    return { label: person + ' te debe ' + money(n), message: sentences(['Anoté que ' + person + ' te debe ' + money(n) + ' (' + concept + ')' + (day ? ', para el ' + human(day) : '') + '.', acc ? ctx.left(acc.id) : 'No lo desconté de ninguna cuenta.']) };
  });

  tool('registrar_cobro', 'create', 'Anota que alguien pagó lo que debía, todo o una parte', { persona: 'quién pagó', monto: '(opcional) pesos; vacío = todo lo que debe', cuenta: '(opcional) a qué cuenta llegó; vacío = la única que haya' }, (ctx, a) => {
    const d = pickDebtor(ctx, a);
    const n = amount(a, 'monto');
    if (n > d.remaining) ask(d.person + ' solo te debe ' + money(d.remaining) + '. ¿Cuánto te pagó de eso?');
    const acc = ctx.account(a);
    ctx.L.collect({ debtorId: d.id, accountId: acc.id, amount: n == null ? undefined : n });
    const left = Math.round((d.remaining - (n == null ? d.remaining : n)) * 100) / 100;
    return { label: 'cobro a ' + d.person, message: 'Anoté que ' + d.person + ' te pagó ' + money(n == null ? d.remaining : n) + ' en ' + acc.name + (left > 0 ? '; todavía te debe ' + money(left) : '; ya no te debe') + '.' };
  });

  tool('quitar_me_deben', 'delete', 'Quita algo que alguien debía, anotado por error; el dinero vuelve a la cuenta de donde salió', { persona: 'quién debía' }, (ctx, a) => {
    const d = pickDebtor(ctx, a);
    ctx.L.deleteRecord(d.id);
    return { label: 'quitar lo que debía ' + d.person, message: 'Quité lo de ' + d.person + ' (' + d.concept + ', ' + money(d.remaining) + ').' };
  }, '¿Quito lo que te debe {persona}?');

  /* --- sobres --- */

  tool('ver_sobres', 'read', 'Sobres del mes: lo planeado, lo gastado y lo que queda', {}, (ctx) => {
    const list = ctx.view().budgets;
    return list.length ? list.map((b) => ctx.cat(b.category) + ': ' + money(b.spent) + ' de ' + money(b.amount) + (b.remaining < 0 ? ', ' + money(-b.remaining) + ' por encima' : ', quedan ' + money(b.remaining))).join('; ') + '.' : 'No tienes sobres.';
  });

  tool('crear_sobre', 'create', 'Crea un sobre: cuánto se quiere gastar al mes en una categoría', { categoria: 'nombre de la categoría', monto: 'pesos al mes' }, (ctx, a) => {
    const cat = ctx.category(a.categoria, '', true).id;
    const n = amount(a, 'monto', '¿Cuánto quieres gastar al mes en ' + ctx.cat(cat) + '?');
    const same = ctx.view().budgets.find((b) => b.category === cat);
    if (same) ask('Ya tienes el sobre de ' + ctx.cat(cat) + ' con ' + money(same.amount) + '. ¿Lo cambio?');
    ctx.L.setBudget({ category: cat, amount: n });
    return { label: 'sobre de ' + ctx.cat(cat), message: 'Creé el sobre de ' + ctx.cat(cat) + ' con ' + money(n) + ' al mes.' };
  });

  tool('cambiar_sobre', 'change', 'Cambia lo planeado en un sobre', { sobre: 'categoría del sobre', monto: 'pesos al mes' }, (ctx, a) => {
    const b = pickBudget(ctx, a.sobre);
    const n = amount(a, 'monto', '¿Cuánto le pongo al sobre de ' + ctx.cat(b.category) + '?', { zero: true });
    ctx.L.setBudget({ category: b.category, amount: n, description: b.description });
    return { label: 'cambio en el sobre de ' + ctx.cat(b.category), message: 'El sobre de ' + ctx.cat(b.category) + ' pasó de ' + money(b.amount) + ' a ' + money(n) + ' al mes.' };
  });

  tool('mover_entre_sobres', 'change', 'Pasa dinero planeado de un sobre a otro', { desde: 'sobre de donde sale', hacia: 'sobre a donde va', monto: 'pesos', nota: '(opcional) por qué' }, (ctx, a) => {
    if (blank(a.desde)) ask('¿De qué sobre lo tomo?');
    if (blank(a.hacia)) ask('¿A qué sobre lo paso?');
    const from = pickBudget(ctx, a.desde);
    const to = pickBudget(ctx, a.hacia);
    const n = amount(a, 'monto', '¿Cuánto paso?');
    const plan = X.borrowPlan(ctx.view().budgets, from.category, to.category, n);
    if (!plan.ok) ask(plan.error + '.');
    ctx.L.setBudget({ category: from.category, amount: plan.fromAmount, description: from.description });
    ctx.L.setBudget({ category: to.category, amount: plan.toAmount, description: to.description });
    X.recordBorrow(ctx.extras(), { from: from.category, to: to.category, amount: n, note: text(a, 'nota'), now: ctx.now });
    return { label: money(n) + ' del sobre de ' + ctx.cat(from.category) + ' al de ' + ctx.cat(to.category), message: 'Pasé ' + money(n) + ' del sobre de ' + ctx.cat(from.category) + ' (queda en ' + money(plan.fromAmount) + ') al de ' + ctx.cat(to.category) + ' (queda en ' + money(plan.toAmount) + ').' };
  });

  tool('quitar_sobre', 'delete', 'Quita un sobre (los gastos se conservan)', { sobre: 'categoría del sobre' }, (ctx, a) => {
    const b = pickBudget(ctx, a.sobre);
    ctx.L.deleteBudget(b.id);
    return { label: 'quitar el sobre de ' + ctx.cat(b.category), message: 'Quité el sobre de ' + ctx.cat(b.category) + ' (' + money(b.amount) + ').' };
  }, '¿Quito el sobre de {sobre}?');

  /* --- ahorros, metas e inversiones --- */

  tool('ver_ahorros_y_metas', 'read', 'Ahorros, apartados y metas: cuánto llevan, cuánto falta y para cuándo', {}, (ctx) => {
    const list = ctx.view().savings;
    if (!list.length) return 'No tienes ahorros ni metas.';
    return 'Llevas ' + money(list.reduce((s, g) => s + g.current, 0)) + ' apartados. ' + list.map((g) => { const need = perPay(ctx, g.target - g.current, F.parseDay(g.due)); return goalText(g) + (g.target > g.current && need ? ' (' + money(need.each) + ' por pago)' : ''); }).join('; ') + '.';
  });

  tool('crear_ahorro', 'create', 'Crea un ahorro o apartado sin meta fija', { nombre: 'para qué es', monto: '(opcional) cuánto se aparta ya', cuenta: '(opcional) de qué cuenta sale; vacío = la única que haya' }, (ctx, a) => {
    const name = text(a, 'nombre', '¿Para qué es el ahorro?');
    const n = amount(a, 'monto', '', { zero: true }) || 0;
    const acc = n ? ctx.account(a) : null;
    free(ctx, name, ctx.view().savings, 'el ahorro');
    ctx.L.createGoal({ name, amount: n, accountId: acc ? acc.id : undefined });
    return { label: 'ahorro ' + name, message: sentences(['Creé el ahorro ' + name + ' con ' + money(n) + '.', acc ? ctx.left(acc.id) : '']) };
  });

  tool('crear_meta', 'create', 'Crea una meta: cuánto se quiere juntar y para cuándo', { nombre: 'para qué es', monto: 'cuánto se quiere juntar', fecha: '(opcional) para cuándo, AAAA-MM-DD', apartado: '(opcional) cuánto se lleva ya', cuenta: '(opcional) de qué cuenta sale lo apartado; vacío = ya estaba aparte y no se descuenta de ninguna' }, (ctx, a) => {
    const name = text(a, 'nombre', '¿Para qué es la meta?');
    const target = amount(a, 'monto', '¿Cuánto quieres juntar para ' + name + '?');
    const day = date(ctx, a, 'fecha');
    if (day && day <= ctx.now) ask('Esa fecha ya pasó. ¿Para cuándo quieres juntarlo?');
    const saved = amount(a, 'apartado', '', { zero: true }) || 0;
    const acc = saved && !blank(a.cuenta) ? ctx.account(a) : null;
    free(ctx, name, ctx.view().savings, 'la meta');
    ctx.L.createGoal({ name, amount: saved, type: 'target', target, due: day ? iso(day) : '', accountId: acc ? acc.id : undefined, outside: !acc });
    const need = perPay(ctx, target - saved, day);
    return { label: 'meta ' + name, message: sentences(['Creé la meta ' + name + ' de ' + money(target) + (day ? ' para el ' + human(day) : '') + ', con ' + money(saved) + ' apartados.', need ? 'Serían ' + money(need.each) + ' en cada uno de los ' + need.count + ' pagos que faltan.' : '', acc ? ctx.left(acc.id) : '']) };
  });

  tool('apartar_ahorro', 'create', 'Aparta dinero de una cuenta para un ahorro o una meta que ya existe', { ahorro: 'nombre del ahorro o la meta', monto: 'pesos', cuenta: P.cuenta }, (ctx, a) => {
    const g = pickSaving(ctx, a);
    const n = amount(a, 'monto', '¿Cuánto aparto para ' + g.name + '?');
    const acc = ctx.account(a);
    ctx.L.contributeGoal({ goalId: g.id, amount: n, accountId: acc.id });
    return { label: money(n) + ' para ' + g.name, message: 'Aparté ' + money(n) + ' para ' + goalText(ctx.view().savings.find((x) => x.id === g.id)) + '. ' + ctx.left(acc.id) };
  });

  tool('cambiar_meta', 'change', 'Cambia nombre, monto o fecha de una meta o ahorro (no mueve dinero)', { meta: 'nombre de la meta o el ahorro', nombre: '(opcional) nombre nuevo', monto: '(opcional) cuánto se quiere juntar; 0 = sin meta', fecha: '(opcional) para cuándo, AAAA-MM-DD; «no» = sin fecha' }, (ctx, a) => {
    const g = pickSaving(ctx, a, 'meta');
    const name = text(a, 'nombre');
    const target = amount(a, 'monto', '', { zero: true });
    const clear = ['no', 'ninguna', 'sin fecha'].includes(fold(a.fecha));
    const day = clear ? null : date(ctx, a, 'fecha');
    if (!name && target === null && !day && !clear) ask('¿Qué le cambio a ' + g.name + ': nombre, monto o fecha?');
    if (name && fold(name) !== fold(g.name)) free(ctx, name, ctx.view().savings, 'la meta');
    ctx.L.updateGoal({ goalId: g.id, ...(name ? { name } : {}), ...(target !== null ? { target } : {}), ...(day ? { due: iso(day) } : clear ? { due: '' } : {}) });
    return { label: 'cambio en la meta ' + g.name, message: 'Quedó ' + goalText(ctx.view().savings.find((x) => x.id === g.id)) + '.' };
  });

  tool('quitar_ahorro', 'delete', 'Quita un ahorro o meta; lo apartado vuelve a las cuentas de donde salió', { ahorro: 'nombre del ahorro o la meta' }, (ctx, a) => {
    const g = pickSaving(ctx, a);
    ctx.L.deleteRecord(g.id);
    return { label: 'quitar el ahorro ' + g.name, message: 'Quité ' + g.name + '; tenía ' + money(g.current) + ' y volvió a las cuentas de donde salió.' };
  }, '¿Quito el ahorro {ahorro} y regreso ese dinero a tus cuentas?');

  tool('ver_inversiones', 'read', 'Inversiones: cuánto hay en cada una y su rendimiento anual', {}, (ctx) => {
    const list = ctx.view().investments;
    return list.length ? 'Tienes ' + money(list.reduce((s, i) => s + i.current, 0)) + ' invertidos: ' + list.map((i) => i.name + ' ' + money(i.current) + (i.rate ? ' al ' + i.rate + '% anual' : '')).join('; ') + '.' : 'No tienes inversiones.';
  });
  const pickHolding = (ctx, wanted, onlyInvest) => { const v = ctx.view(); return choose(onlyInvest ? v.investments : v.investments.concat(v.savings), wanted, { what: ['inversión', onlyInvest ? 'inversiones' : 'inversiones ni ahorros'], name: (i) => i.name, detail: (i) => money(i.current) }); };

  tool('crear_inversion', 'create', 'Anota dinero que se invirtió', { nombre: 'dónde se invirtió', monto: 'pesos', tasa: '(opcional) rendimiento anual en %', fecha: '(opcional) AAAA-MM-DD', nota: '(opcional) nota', cuenta: P.cuenta }, (ctx, a) => {
    const name = text(a, 'nombre', '¿En qué invertiste?');
    const n = amount(a, 'monto', '¿Cuánto invertiste?');
    const rate = number(a, 'tasa', '', { max: 1000 }) || 0;
    const day = date(ctx, a, 'fecha');
    const acc = ctx.account(a);
    free(ctx, name, ctx.view().investments, 'la inversión');
    ctx.L.invest({ name, amount: n, rate, date: day ? iso(day) : '', note: text(a, 'nota'), accountId: acc.id });
    return { label: 'inversión ' + name, message: 'Anoté la inversión ' + name + ' por ' + money(n) + (rate ? ' al ' + rate + '% anual' : '') + '. ' + ctx.left(acc.id) };
  });

  tool('registrar_rendimiento', 'create', 'Anota lo que ganó una inversión o un ahorro', { donde: 'nombre de la inversión o el ahorro', monto: 'pesos que ganó' }, (ctx, a) => {
    const i = pickHolding(ctx, a.donde);
    const n = amount(a, 'monto', '¿Cuánto ganó ' + i.name + '?');
    ctx.L.accrue({ holdingId: i.id, amount: n, description: 'Rendimiento: ' + i.name });
    return { label: 'rendimiento de ' + i.name, message: 'Anoté ' + money(n) + ' de rendimiento en ' + i.name + '; ahora hay ' + money(i.current + n) + '.' };
  });

  tool('quitar_inversion', 'delete', 'Quita una inversión; el dinero vuelve a la cuenta de donde salió', { inversion: 'nombre de la inversión' }, (ctx, a) => {
    const i = pickHolding(ctx, a.inversion, true);
    ctx.L.deleteRecord(i.id);
    return { label: 'quitar la inversión ' + i.name, message: 'Quité la inversión ' + i.name + ' (' + money(i.current) + '); lo invertido volvió a su cuenta.' };
  }, '¿Quito la inversión {inversion}?');

  /* --- categorías --- */

  tool('ver_categorias', 'read', 'Categorías de gasto y lo gastado este mes en cada una', {}, (ctx) => {
    const { from, to } = X.monthRange(X.monthKeyOf(ctx.now));
    const exp = ctx.view().expenses.filter((e) => e.created_at >= from && e.created_at < to);
    return ctx.cats().map((c) => c.name + ' ' + money(exp.filter((e) => e.category === c.id).reduce((s, e) => s + e.amount, 0))).join(', ') + ' este mes.';
  });

  tool('crear_categoria', 'create', 'Crea una categoría de gasto', { nombre: 'nombre de la categoría', icono: '(opcional) un emoji' }, (ctx, a) => {
    const name = text(a, 'nombre', '¿Cómo se llama la categoría?');
    const id = fold(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || ask('¿Cómo se llama la categoría?');
    if (ctx.cats().some((c) => c.id === id || fold(c.name) === fold(name))) ask('La categoría «' + name + '» ya existe.');
    ctx.A.categories = ctx.cats().concat({ id, name, icon: text(a, 'icono').slice(0, 4) || '📦' });
    return { label: 'categoría ' + name, message: 'Creé la categoría ' + name + '.' };
  });

  tool('quitar_categoria', 'delete', 'Quita una categoría creada por la persona (sus gastos se conservan)', { categoria: 'nombre de la categoría' }, (ctx, a) => {
    const id = ctx.category(a.categoria, '', true).id;
    if (DEFAULT_CATS.some((c) => c.id === id)) ask(ctx.cat(id) + ' es una categoría base y no se puede quitar.');
    const name = ctx.cat(id);
    ctx.A.categories = ctx.cats().filter((c) => c.id !== id);
    return { label: 'quitar la categoría ' + name, message: 'Quité la categoría ' + name + '. Sus gastos siguen en tus movimientos.' };
  }, '¿Quito la categoría {categoria}?');

  /* --- recordatorios, lista y pendientes --- */

  const pickReminder = (ctx, a) => choose(ctx.list('reminders').filter((r) => !r.done), a.recordatorio, { what: ['recordatorio', 'recordatorios pendientes'], name: (r) => r.text, detail: (r) => human(r.when) });

  tool('ver_recordatorios', 'read', 'Recordatorios de dinero pendientes en Ábaco', {}, (ctx) => {
    const list = ctx.list('reminders').filter((r) => !r.done).sort((x, y) => x.when - y.when);
    return list.length ? list.slice(0, 15).map((r) => reminderText(r) + (r.when < ctx.now ? ' (ya pasó)' : '')).join('; ') + '.' : 'No tienes recordatorios pendientes en Ábaco.';
  });

  tool('crear_recordatorio', 'create', 'Crea un recordatorio en Ábaco, con aviso en el teléfono', { que: 'qué recordar', fecha: 'AAAA-MM-DD', hora: '(opcional) HH:MM; vacío = 09:00' }, (ctx, a) => {
    const que = text(a, 'que', '¿Qué te recuerdo?');
    const day = date(ctx, a, 'fecha', '¿Qué día te lo recuerdo?');
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(blank(a.hora) ? '09:00' : String(a.hora).trim()) || ask('¿A qué hora? Dímela como HH:MM.');
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), +m[1], +m[2]).getTime();
    if (at <= ctx.now) ask('Esa hora ya pasó. ¿Cuándo te lo recuerdo?');
    const r = ctx.item({ text: que, when: at, done: false, notified: false, source: 'aurora' });
    ctx.list('reminders').push(r);
    return { label: 'recordatorio ' + que, message: 'Te lo recuerdo en Ábaco: ' + reminderText(r) + '.' };
  });

  tool('completar_recordatorio', 'change', 'Marca un recordatorio como hecho', { recordatorio: 'qué recordaba' }, (ctx, a) => {
    const r = pickReminder(ctx, a);
    r.done = true;
    return { label: 'recordatorio hecho: ' + r.text, message: 'Marqué como hecho «' + r.text + '».' };
  });

  tool('quitar_recordatorio', 'delete', 'Borra un recordatorio', { recordatorio: 'qué recordaba' }, (ctx, a) => {
    const r = pickReminder(ctx, a);
    ctx.A.reminders = ctx.A.reminders.filter((x) => x !== r);
    return { label: 'quitar el recordatorio ' + r.text, message: 'Borré el recordatorio «' + r.text + '».' };
  }, '¿Borro el recordatorio {recordatorio}?');

  const SECTIONS = { super: ['supermercado', 'mandado'], papeleria: [], despensa: [], otro: ['otros'] };
  const pickProduct = (ctx, a, filter) => choose(ctx.list('checklist').filter(filter || (() => true)), a.producto, { what: ['producto', 'productos en la lista'], name: (p) => p.text, detail: (p) => p.qty || '' });

  tool('ver_lista_de_compras', 'read', 'Lo que falta por comprar en la lista «Qué comprar»', {}, (ctx) => {
    const list = ctx.list('checklist').filter((p) => !p.done);
    return list.length ? 'Falta comprar: ' + join(list.map((p) => p.text + (p.qty ? ' (' + p.qty + ')' : ''))) + '.' : 'No falta nada por comprar.';
  });

  tool('agregar_a_la_lista', 'create', 'Agrega productos a la lista «Qué comprar»', { productos: 'uno o varios, separados por punto y coma', seccion: '(opcional) super, papeleria, despensa u otro; vacío = super' }, (ctx, a) => {
    const names = many(a, 'productos', '¿Qué agrego a la lista?').map((s) => s.slice(0, MAX_TEXT));
    const cat = option(a, 'seccion', SECTIONS) || 'super';
    if (!names.length) ask('¿Qué agrego a la lista?');
    names.forEach((t) => ctx.list('checklist').push(ctx.item({ text: t, qty: '', cat, done: false, source: 'aurora' })));
    return { label: join(names) + ' en la lista', message: 'Agregué a tu lista: ' + join(names) + '.' };
  });

  tool('marcar_comprado', 'change', 'Marca un producto de la lista como ya comprado', { producto: 'nombre del producto' }, (ctx, a) => {
    const p = pickProduct(ctx, a, (x) => !x.done);
    p.done = true;
    return { label: p.text + ' comprado', message: 'Marqué ' + p.text + ' como comprado.' };
  });

  tool('quitar_de_la_lista', 'delete', 'Quita un producto de la lista, o todos los ya comprados', { producto: 'nombre del producto, o «comprados» para vaciar los ya comprados' }, (ctx, a) => {
    if (fold(a.producto) === 'comprados') {
      const done = ctx.list('checklist').filter((p) => p.done);
      if (!done.length) ask('No hay productos comprados que quitar.');
      ctx.A.checklist = ctx.A.checklist.filter((p) => !p.done);
      return { label: 'vaciar comprados', message: 'Quité ' + plural(done.length, 'producto ya comprado', 'productos ya comprados') + '.' };
    }
    const p = pickProduct(ctx, a);
    ctx.A.checklist = ctx.A.checklist.filter((x) => x !== p);
    return { label: 'quitar ' + p.text + ' de la lista', message: 'Quité ' + p.text + ' de la lista.' };
  }, '¿Quito de la lista {producto}?');

  const COL = { todo: ['por hacer', 'pendiente'], doing: ['en curso', 'haciendo'], done: ['hecho', 'hecha', 'terminado'] };
  const pickTask = (ctx, a) => choose(ctx.list('kanban'), a.tarea, { what: ['tarea', 'tareas'], name: (k) => k.text, detail: (k) => COLS[k.col] || '' });
  const colOf = (a) => { if (blank(a.estado)) return null; const q = fold(a.estado); return Object.keys(COL).find((k) => k === q || COL[k].includes(q)) || ask('¿En qué estado: por hacer, en curso o hecho?'); };

  tool('ver_tareas', 'read', 'Tareas del tablero «Pendientes» de Ábaco', {}, (ctx) => {
    const list = ctx.list('kanban');
    return list.length ? Object.keys(COLS).map((c) => { const xs = list.filter((k) => k.col === c); return xs.length ? COLS[c] + ': ' + join(xs.map((k) => k.text)) + '.' : ''; }).filter(Boolean).join(' ') : 'No tienes tareas en Ábaco.';
  });

  tool('crear_tarea', 'create', 'Agrega una tarea al tablero «Pendientes» de Ábaco', { tarea: 'qué hay que hacer', estado: '(opcional) por hacer, en curso o hecho; vacío = por hacer' }, (ctx, a) => {
    const k = ctx.item({ text: text(a, 'tarea', '¿Qué tarea agrego?'), scope: 'individual', col: colOf(a) || 'todo' });
    ctx.list('kanban').push(k);
    return { label: 'tarea ' + k.text, message: 'Agregué «' + k.text + '» en ' + COLS[k.col] + '.' };
  });

  tool('cambiar_tarea', 'change', 'Mueve una tarea de estado o cambia su texto', { tarea: 'cuál tarea', estado: '(opcional) por hacer, en curso o hecho', texto: '(opcional) texto nuevo' }, (ctx, a) => {
    const k = pickTask(ctx, a);
    const col = colOf(a);
    const t = text(a, 'texto');
    if (!col && !t) ask('¿Qué le cambio a «' + k.text + '»: el estado o el texto?');
    const old = k.text;
    if (col) k.col = col;
    if (t) k.text = t;
    return { label: 'cambio en la tarea ' + old, message: '«' + k.text + '» quedó en ' + COLS[k.col] + '.' };
  });

  tool('quitar_tarea', 'delete', 'Borra una tarea del tablero', { tarea: 'cuál tarea' }, (ctx, a) => {
    const k = pickTask(ctx, a);
    ctx.A.kanban = ctx.A.kanban.filter((x) => x !== k);
    return { label: 'quitar la tarea ' + k.text, message: 'Borré la tarea «' + k.text + '».' };
  }, '¿Borro la tarea {tarea}?');

  /* --- decisiones y pactos --- */

  const pickDecision = (ctx, a) => choose(ctx.extras().decisions, a.decision, { what: ['decisión', 'decisiones guardadas'], name: (d) => d.title, detail: (d) => human(d.ts) });
  const VERDICT = { si: 'valió la pena', no: 'no valió la pena' };

  tool('ver_decisiones', 'read', 'Compras y decisiones guardadas, con su motivo y si valieron la pena', {}, (ctx) => {
    const list = ctx.extras().decisions;
    return list.length ? list.slice(-10).reverse().map((d) => d.title + (d.amount ? ', ' + money(d.amount) : '') + (d.kind === 'no-compre' ? ', no lo compraste' : '') + (d.reason ? ', porque ' + d.reason : '') + (d.verdict ? ', ' + VERDICT[d.verdict] : '')).join('; ') + '.' : 'No tienes decisiones guardadas.';
  });

  tool('guardar_decision', 'create', 'Guarda una decisión de compra con su motivo, para revisarla después', { que: 'qué se decidió', monto: '(opcional) pesos', por_que: '(opcional) motivo', compro: '(opcional) sí o no: si al final lo compró; vacío = sí' }, (ctx, a) => {
    const no = option(a, 'compro', YESNO) === 'no';
    const r = X.addDecision(ctx.extras(), { title: text(a, 'que', '¿Qué decidiste?'), amount: amount(a, 'monto', '', { zero: true }) || 0, reason: text(a, 'por_que'), kind: no ? 'no-compre' : 'compra', now: ctx.now });
    const d = r.decision;
    return { label: 'decisión ' + d.title, message: 'Guardé la decisión: ' + (no ? 'no comprar ' : '') + d.title + (d.amount ? ', ' + money(d.amount) : '') + (d.reason ? ', porque ' + d.reason : '') + '.' };
  });

  tool('responder_decision', 'change', 'Anota si una compra guardada valió la pena', { decision: 'cuál', respuesta: 'sí, no o luego' }, (ctx, a) => {
    const d = pickDecision(ctx, a);
    const v = option(a, 'respuesta', { ...YESNO, luego: ['despues'] }, '¿Valió la pena «' + d.title + '»: sí, no o luego?');
    X.answerDecision(ctx.extras(), d.id, v, ctx.now);
    return { label: 'respuesta sobre ' + d.title, message: v === 'luego' ? 'Te lo vuelvo a preguntar en dos semanas.' : 'Anotado: «' + d.title + '» ' + VERDICT[v] + '.' };
  });

  tool('quitar_decision', 'delete', 'Quita una decisión guardada', { decision: 'cuál' }, (ctx, a) => {
    const d = pickDecision(ctx, a);
    X.removeDecision(ctx.extras(), d.id);
    return { label: 'quitar la decisión ' + d.title, message: 'Quité la decisión «' + d.title + '».' };
  }, '¿Quito la decisión {decision}?');

  const pickPact = (ctx, a) => choose(ctx.extras().pacts, a.pacto, { what: ['pacto', 'pactos'], name: (p) => p.title });

  tool('ver_pactos', 'read', 'Pactos con uno mismo y cuántas veces se cumplieron', {}, (ctx) => {
    const list = ctx.extras().pacts;
    return list.length ? list.map((p) => { const s = X.pactStats(p); return p.title + (s.total ? ': cumplido ' + s.done + ' de ' + s.total : ': sin anotar todavía'); }).join('; ') + '.' : 'No tienes pactos.';
  });

  tool('crear_pacto', 'create', 'Crea un pacto con uno mismo sobre el dinero', { pacto: 'en qué consiste' }, (ctx, a) => {
    const r = X.addPact(ctx.extras(), { title: text(a, 'pacto', '¿En qué consiste el pacto?'), now: ctx.now });
    return { label: 'pacto ' + r.pact.title, message: 'Creé el pacto «' + r.pact.title + '».' };
  });

  tool('anotar_pacto', 'change', 'Anota si se cumplió un pacto', { pacto: 'cuál', cumplido: 'sí o no', nota: '(opcional) nota' }, (ctx, a) => {
    const p = pickPact(ctx, a);
    const ok = option(a, 'cumplido', YESNO, '¿Lo cumpliste, sí o no?') === 'si';
    X.logPact(ctx.extras(), p.id, { ok, note: text(a, 'nota'), now: ctx.now });
    return { label: 'pacto ' + p.title, message: 'Anotado en «' + p.title + '»: ' + (ok ? 'cumplido' : 'esta vez no') + '.' };
  });

  tool('quitar_pacto', 'delete', 'Quita un pacto', { pacto: 'cuál' }, (ctx, a) => {
    const p = pickPact(ctx, a);
    X.removePact(ctx.extras(), p.id);
    return { label: 'quitar el pacto ' + p.title, message: 'Quité el pacto «' + p.title + '».' };
  }, '¿Quito el pacto {pacto}?');

  /* --- fechas de pago, colchón, ahorro por pago y dinero para gastar --- */

  tool('ver_finanzas', 'read', 'Fechas y monto de pago, ingreso extra, colchón, ahorro por pago, dinero para gastar y cuánto queda libre', {}, (ctx) => {
    const v = ctx.view();
    const e = ctx.A.extras;
    const f = F.of(e);
    const days = F.payDays(e);
    const next = F.comingPayday(v, e, ctx.now);
    const s = F.spending(v, e, ctx.now);
    const r = F.free(v, ctx.A, ctx.now);
    return sentences([
      f.payDays.length ? 'Cobras los días ' + F.dayList(days) + '.' : 'No has dicho qué días cobras' + (days.length ? '; uso ' + F.dayList(days) : '') + '.',
      F.payAmount(e) ? 'Cada pago: ' + money(F.payAmount(e)) + '.' : '', next ? 'El siguiente es el ' + human(next) + '.' : '',
      f.extra ? 'Extra el día ' + F.dayList([f.extra.day]) + (f.extra.amount ? ' de ' + money(f.extra.amount) : '') + '.' : '',
      'Colchón: ' + money(f.cushion) + '.', f.savePerPay ? 'Ahorro por pago: ' + (f.savePerPay.kind === 'percent' ? f.savePerPay.value + '%' + (F.savingPerPay(e) ? ' (' + money(F.savingPerPay(e)) + ')' : '') : money(f.savePerPay.value)) + '.' : '',
      s ? 'Para gastar: llevas ' + money(s.spent) + ' de ' + money(s.amount) + (s.until ? ', hasta el ' + human(s.until) : '') + '.' : '', 'Libre hoy: ' + money(Math.max(0, r.free)) + '.']);
  });

  tool('configurar_finanzas', 'change', 'Cambia fechas de pago, colchón, ahorro por pago o dinero para gastar; solo toca los datos que lleguen, y «no» quita uno', {
    dias_de_pago: '(opcional) días del mes en que cobra: «10 y 24»', monto_de_pago: '(opcional) cuánto llega en cada pago', dia_extra: '(opcional) día del mes del ingreso extra', monto_extra: '(opcional) monto del ingreso extra',
    colchon: '(opcional) monto que nunca cuenta como dinero libre', ahorro_por_pago: '(opcional) monto o porcentaje («10%») que se aparta en cada pago',
    dinero_para_gastar: '(opcional) cuánto se asigna para gastar', gastar_desde: '(opcional) AAAA-MM-DD; vacío = desde ahora', gastar_hasta: '(opcional) AAAA-MM-DD, o «pago» = hasta un día antes del siguiente pago'
  }, (ctx, a) => {
    const r = F.configure(ctx.extras(), {
      payDays: a.dias_de_pago, payAmount: a.monto_de_pago, extraDay: a.dia_extra, extraAmount: a.monto_extra, cushion: a.colchon, save: a.ahorro_por_pago,
      spend: a.dinero_para_gastar, spendFrom: a.gastar_desde, spendUntil: a.gastar_hasta
    }, ctx.now);
    if (!r.ok) ask(r.error);
    return { label: 'configuración: ' + join(r.said), message: 'Listo: ' + join(r.said) + '.' };
  });

  tool('ver_lo_que_viene', 'read', 'Lo que se va a cobrar pronto: suscripciones, mensualidades y deudas con fecha', { dias: '(opcional) cuántos días ver, hasta 90; vacío = hasta el siguiente pago' }, (ctx, a) => {
    const n = number(a, 'dias', '', { min: 1, max: 90, whole: true });
    const r = n ? { until: F.plusDays(F.midnight(ctx.now), n), charges: F.charges(ctx.view(), ctx.A, ctx.now, F.plusDays(F.midnight(ctx.now), n)) } : F.free(ctx.view(), ctx.A, ctx.now);
    const total = r.charges.reduce((s, c) => s + c.amount, 0);
    return r.charges.length ? 'Antes del ' + human(r.until) + ' se cobran ' + money(total) + ': ' + r.charges.slice(0, 15).map((c) => c.name + ' ' + money(c.amount) + ' el ' + human(c.at)).join('; ') + '.' : 'No se cobra nada antes del ' + human(r.until) + '.';
  });

  tool('cambiar_ajustes', 'change', 'Cambia cómo habla Ábaco, la pausa antes de pagar, el silencio o la unidad con que compara los gastos', {
    tono: '(opcional) directo, amable o silencioso', pausa: '(opcional) segundos de pausa en compras por impulso: 3, 5 o 10; «no» la quita', silencio: '(opcional) sí = sin avisos hasta el lunes; no = avisar como siempre', unidad: '(opcional) cafe, cine, comida, pasaje o una propia; «ninguna» = no comparar'
  }, (ctx, a) => {
    const e = ctx.extras();
    const said = [];
    const tone = option(a, 'tono', { directo: [], amable: [], silencioso: ['callado'] });
    if (tone) { e.prefs.tone = tone; said.push('hablo en tono ' + tone); }
    if (!blank(a.pausa)) {
      if (option({ p: fold(a.pausa) === 'no' ? 'no' : 'si' }, 'p', YESNO) === 'no') { e.prefs.pause = false; said.push('sin pausa antes de pagar'); } else {
        const n = number(a, 'pausa', '¿Pausa de 3, 5 o 10 segundos?', { min: 1, max: 60, whole: true });
        e.prefs.pause = true; e.prefs.pauseSeconds = n; said.push('pausa de ' + n + ' segundos en compras por impulso');
      }
    }
    const quiet = option(a, 'silencio', YESNO);
    if (quiet === 'si') { X.setSilence(e, X.nextMonday(ctx.now)); said.push('sin avisos hasta el lunes'); } else if (quiet) { X.clearSilence(e); said.push('vuelvo a avisar'); }
    if (!blank(a.unidad)) {
      if (['ninguna', 'no'].includes(fold(a.unidad))) { X.setUnit(e, null); said.push('ya no comparo tus gastos'); } else {
        const u = choose(X.units(e), a.unidad, { what: ['unidad', 'unidades'], name: (x) => x.singular });
        X.setUnit(e, u.id); said.push('comparo tus gastos en ' + u.plural);
      }
    }
    if (!said.length) ask('¿Qué cambio: tono, pausa, silencio o unidad?');
    return { label: 'ajustes: ' + join(said), message: 'Listo: ' + join(said) + '.' };
  });

  /* --- simulador: «¿y si…?» (no guarda nada) --- */

  /* Cuánto tocaría por pago para juntar `missing` antes de `due` (null si no hay fecha o no se sabe cuándo cobra). */
  function perPay(ctx, missing, due) {
    if (!due || !(missing > 0)) return null;
    let d = F.comingPayday(ctx.view(), ctx.A.extras, ctx.now);
    let count = 0;
    while (d && d <= due && count < 600) { count++; d = F.nextPayday(ctx.A.extras, F.plusDays(d, 1)); }
    return count ? { count, each: Math.ceil(missing / count * 100) / 100 } : null;
  }

  tool('simular_compra', 'read', '¿Me alcanza para esto? Compara con el dinero libre: disponible menos colchón y menos lo que se cobra antes del siguiente pago', { monto: 'precio en pesos', que: '(opcional) qué es', meses: '(opcional) a cuántos meses sin intereses se pagaría' }, (ctx, a) => {
    const n = amount(a, 'monto', '¿Cuánto cuesta?');
    const months = number(a, 'meses', '', { min: 2, max: 48, whole: true });
    const v = ctx.view();
    const r = F.free(v, ctx.A, ctx.now);
    const s = F.spending(v, ctx.A.extras, ctx.now);
    const now = months ? Math.round(n / months * 100) / 100 : n;
    const left = Math.round((r.free - now) * 100) / 100;
    const pay = F.payAmount(ctx.A.extras);
    return sentences([
      (left >= 0 ? 'Sí alcanza' : 'No alcanza sin tocar el colchón o lo que ya se debe') + (text(a, 'que') ? ' para ' + text(a, 'que') : '') + ': ' + (months ? 'serían ' + money(now) + ' al mes durante ' + months + ' meses, y ' : 'cuesta ' + money(n) + ' y ') + 'tienes ' + money(Math.max(0, r.free)) + ' libres.',
      'Cuenta: ' + money(r.available) + ' disponibles, menos ' + money(r.cushion) + ' de colchón y ' + money(r.due) + ' que se cobran antes del ' + human(r.until) + '.',
      left >= 0 ? 'Te quedarían ' + money(left) + '.' : 'Faltan ' + money(-left) + (r.next ? '; tu siguiente pago es el ' + human(r.next) + (pay ? ', de ' + money(pay) : '') : '') + '.',
      s && now > s.amount - s.spent ? 'De tu dinero para gastar solo quedan ' + money(Math.max(0, s.amount - s.spent)) + '.' : '']);
  });

  tool('simular_deuda', 'read', '¿Y si pago más de una deuda cada mes? Dice cuánto antes se termina y cuánto se ahorra en intereses', { deuda: '(opcional) nombre de la deuda; vacío = la única que haya', extra: 'pesos de más cada mes' }, (ctx, a) => {
    const l = pickLoan(ctx, a);
    const extra = amount(a, 'extra', '¿Cuánto más pagarías cada mes?');
    const go = (x) => SIM.debtPayoff({ principal: l.current, annualRate: l.annualRate, payment: l.payment, extra: x });
    const base = go(0);
    const more = go(extra);
    if (!more.payable) return 'Ni con ' + money(extra) + ' más al mes se cubren los intereses de ' + l.name + '.';
    return l.name + ' con ' + money(extra) + ' más al mes se termina en ' + plural(more.months, 'mes', 'meses') + (base.payable ? ' en vez de ' + base.months + ', y pagas ' + money(base.totalInterest - more.totalInterest) + ' menos de intereses.' : '; con el pago de ahora no se termina nunca.');
  });

  tool('simular_meta', 'read', '¿Cuánto tengo que apartar, o cuándo llego? Para una meta existente o un monto cualquiera', { meta: '(opcional) nombre de una meta que ya existe', monto: '(opcional) cuánto juntar, si no es una meta existente', fecha: '(opcional) para cuándo, AAAA-MM-DD', por_pago: '(opcional) cuánto se apartaría en cada pago' }, (ctx, a) => {
    const g = blank(a.meta) ? null : pickSaving(ctx, a, 'meta');
    const target = amount(a, 'monto') || (g && g.target) || ask('¿Cuánto quieres juntar?');
    const missing = Math.round((target - (g ? g.current : 0)) * 100) / 100;
    if (missing <= 0) return 'Ya lo juntaste: llevas ' + money(g.current) + ' de ' + money(target) + '.';
    const each = amount(a, 'por_pago');
    const next = F.comingPayday(ctx.view(), ctx.A.extras, ctx.now) || ask('¿Qué días del mes cobras? Con eso puedo hacer la cuenta.');
    if (each) {
      const count = Math.ceil(missing / each);
      if (count > 600) return 'Apartando ' + money(each) + ' por pago tardarías demasiado: ' + count + ' pagos.';
      let d = next;
      for (let i = 1; i < count; i++) d = F.nextPayday(ctx.A.extras, F.plusDays(d, 1));
      return 'Te faltan ' + money(missing) + '. Apartando ' + money(each) + ' en cada pago llegas en ' + plural(count, 'pago', 'pagos') + ', el ' + human(d) + '.';
    }
    const due = date(ctx, a, 'fecha') || (g && F.parseDay(g.due)) || ask('¿Para cuándo lo quieres, o cuánto apartarías en cada pago?');
    const need = perPay(ctx, missing, due);
    return need ? 'Te faltan ' + money(missing) + ': son ' + money(need.each) + ' en cada uno de los ' + need.count + ' pagos que hay antes del ' + human(due) + '.' : 'No te cae ningún pago antes del ' + human(due) + '; te faltan ' + money(missing) + '.';
  });

  tool('simular_inversion', 'read', '¿Cuánto tendría si invierto?', { inicial: '(opcional) con cuánto se empieza', al_mes: '(opcional) cuánto se agrega cada mes', tasa: 'rendimiento anual en %', anos: 'plazo en años' }, (ctx, a) => {
    const initial = amount(a, 'inicial', '', { zero: true }) || 0;
    const monthly = amount(a, 'al_mes', '', { zero: true }) || 0;
    if (!initial && !monthly) ask('¿Con cuánto empezarías o cuánto agregarías cada mes?');
    const years = number(a, 'anos', '¿A cuántos años?', { min: 0.1, max: 60 });
    const r = SIM.investmentGrowth({ initial, monthlyContribution: monthly, annualRate: number(a, 'tasa', '¿Qué rendimiento anual, en %?', { max: 1000 }), years });
    return 'En ' + years + ' años tendrías ' + money(r.finalBalance) + ': ' + money(r.contributed) + ' tuyos y ' + money(r.interest) + ' de rendimiento.';
  });

  tool('simular_cancelar_suscripcion', 'read', '¿Cuánto me ahorro si cancelo una suscripción?', { suscripcion: 'nombre de la suscripción' }, (ctx, a) => {
    const s = pickSub(ctx, a, (x) => x.active !== false);
    const m = F.monthly(s, ctx.A.extras);
    return 'Sin ' + s.name + ' te ahorras ' + money(m) + ' al mes, ' + money(m * 12) + ' al año.';
  });

  /* ---------- qué cambió una orden y cómo se regresa ---------- */

  const LEDGER = ['accounts', 'cards', 'msiPlans', 'loans', 'debtors', 'goals', 'investments', 'budgets'];
  const LISTS = ['subscriptions', 'reminders', 'categories', 'checklist', 'kanban'];
  const EXTRA_LISTS = ['decisions', 'pacts', 'borrows'];

  /* Texto estable para comparar registros (sin importar el orden de los campos ni marcas que se ponen solas). */
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).filter((k) => v[k] !== undefined && k !== 'notified').sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
    return v === undefined ? 'null' : JSON.stringify(v);
  }
  const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  /* Todos los registros que una herramienta puede tocar: clave -> { s: texto para comparar, v: copia, i: posición }. */
  function units(L, A) {
    const out = new Map();
    const put = (k, v, i) => out.set(k, { s: stable(v), v: copy(v), i });
    for (const c of LEDGER) [...L[c].values()].forEach((r, i) => { if (r.kind !== 'external') put('led.' + c + '/' + r.id, r, i); });
    for (const c of LISTS) (Array.isArray(A[c]) ? A[c] : c === 'categories' ? DEFAULT_CATS : []).forEach((r, i) => { if (r && r.id) put('app.' + c + '/' + r.id, r, i); });
    const e = A.extras || {};
    for (const c of EXTRA_LISTS) (Array.isArray(e[c]) ? e[c] : []).forEach((r, i) => put('x.' + c + '/' + r.id, r, i));
    const f = F.of(e);
    Object.keys(f).forEach((k) => put('x.finance/' + k, f[k]));
    const p = X.normalize(e).prefs;
    Object.keys(p).forEach((k) => put('x.prefs/' + k, p[k]));
    return out;
  }

  /* Pone un registro como estaba (undefined = no existía). */
  function restore(L, A, key, value, index) {
    const cut = key.indexOf('/');
    const [area, col] = key.slice(0, cut).split('.');
    const id = key.slice(cut + 1);
    if (area === 'x' && (col === 'finance' || col === 'prefs')) {
      A.extras = X.normalize(A.extras);
      if (col === 'finance') A.extras.finance = F.of(A.extras);
      A.extras[col][id] = value;
      return;
    }
    if (area === 'x') A.extras = X.normalize(A.extras);
    const home = area === 'app' ? A : A.extras;
    const list = area === 'led' ? [...L[col].values()] : Array.isArray(home[col]) ? home[col].slice() : col === 'categories' ? DEFAULT_CATS.slice() : [];
    const at = list.findIndex((r) => r.id === id);
    if (value === undefined) {
      // una cuenta con movimientos (aunque ya deshechos) no se puede borrar: el registro los sigue nombrando
      if (area === 'led' && col === 'accounts' && L.entries.some((e) => e.postings.some((p) => p.account === id))) { list[at] = { ...list[at], archived: true }; } else if (at >= 0) {
        list.splice(at, 1);
        if (area === 'led' && col === 'accounts') L.balances.delete(id);
      }
    } else if (at >= 0) list[at] = value;
    else list.splice(Math.min(index == null ? list.length : index, list.length), 0, value);
    if (area === 'led') L[col] = new Map(list.map((r) => [r.id, r]));
    else home[col] = list;
  }

  const entrySign = (e) => stable({ d: e.description, m: e.meta || {} });
  const picture = (L, A) => ({ units: units(L, A), entries: new Map(L.entries.map((e) => [e.id, { r: !!e.reversed, s: entrySign(e), d: e.description, m: e.meta }])) });

  /* La diferencia entre dos fotos: lo que hace falta para regresar la orden y para saber si alguien la tocó después. */
  function difference(before, L, A) {
    const after = units(L, A);
    const changes = [];
    for (const [k, b] of before.units) { const a = after.get(k); if (!a || a.s !== b.s) changes.push({ k, b: b.v === undefined ? null : b.v, i: b.i, ...(a ? { a: a.s } : {}) }); }
    for (const [k, a] of after) if (!before.units.has(k)) changes.push({ k, n: 1, a: a.s });
    const added = [];
    const edited = [];
    for (const e of L.entries) {
      const b = before.entries.get(e.id);
      if (!b) added.push({ id: e.id, r: !!e.reversed, s: entrySign(e) });
      else if (b.s !== entrySign(e)) edited.push({ id: e.id, d: b.d, m: copy(b.m), s: entrySign(e) });
    }
    return { changes, added, edited };
  }

  const log = (A) => {
    const l = A.auroraLog && typeof A.auroraLog === 'object' ? A.auroraLog : {};
    A.auroraLog = { orders: Array.isArray(l.orders) ? l.orders : [], undos: Array.isArray(l.undos) ? l.undos : [] };
    return A.auroraLog;
  };

  function remember(L, A, before, { id, tool: name, label, message, at }) {
    const l = log(A);
    l.orders.push({ id, tool: name, label, message, at, ...difference(before, L, A) });
    if (l.orders.length > KEEP) l.orders.splice(0, l.orders.length - KEEP);
  }

  const MISSING = 'No hay nada que Aurora haya hecho en Ábaco para deshacer.';

  /* Revierte una orden. Si algo de lo que tocó cambió después, no toca nada y dice por qué. */
  function undo(L, A, wanted) {
    const { orders } = log(A);
    const want = blank(wanted) ? '' : String(wanted).trim();
    const o = !want ? orders[orders.length - 1] : fold(want) === 'anterior' ? [...orders].reverse().find((x) => !x.undone) : orders.find((x) => x.id === want);
    if (!o) ask(want && fold(want) !== 'anterior' ? 'No encuentro esa orden; quizá es muy vieja. Puedes corregirla en Ábaco.' : MISSING);
    if (o.undone) {
      const prev = [...orders].reverse().find((x) => !x.undone);
      ask('Eso ya estaba deshecho: ' + o.label + '.' + (!want && prev ? ' Lo anterior fue: ' + prev.label + '.' : ''));
    }
    const later = () => {
      const keys = new Set(o.changes.map((c) => c.k));
      const mine = new Set(o.added.map((e) => e.id).concat(o.edited.map((e) => e.id)));
      const next = orders.slice(orders.indexOf(o) + 1).reverse().find((x) => !x.undone && (x.changes.some((c) => keys.has(c.k)) || x.edited.some((e) => mine.has(e.id)) ||
        x.added.some((e) => { const entry = L.entries.find((y) => y.id === e.id); return entry && (mine.has(entry.meta.reverses) || entry.postings.some((p) => keys.has('led.accounts/' + p.account))); })));
      return ask(next ? 'Después de eso hice otro cambio ahí mismo: ' + next.label + '. Deshaz primero ese.' : 'Eso cambió después en Ábaco, así que no lo toqué: ' + o.label + '. Corrígelo a mano si hace falta.');
    };
    const now = units(L, A);
    for (const c of o.changes) { const cur = now.get(c.k); if ((cur ? cur.s : undefined) !== c.a) later(); }
    const byId = new Map(L.entries.map((e) => [e.id, e]));
    for (const e of o.added) { const cur = byId.get(e.id); if (!cur || !!cur.reversed !== e.r || entrySign(cur) !== e.s) later(); }
    for (const e of o.edited) { const cur = byId.get(e.id); if (!cur || cur.reversed || entrySign(cur) !== e.s) later(); }
    // una cuenta, ahorro o deuda que nació con la orden no se quita si ya tiene otros movimientos
    const mine = new Set(o.added.map((e) => e.id));
    const born = new Set(o.changes.filter((c) => c.n && c.k.startsWith('led.accounts/')).map((c) => c.k.slice(13)));
    if (L.entries.some((e) => !e.reversed && e.type !== 'reversa' && !mine.has(e.id) && e.postings.some((p) => born.has(p.account)))) later();

    const touched = new Set(o.added.flatMap((e) => byId.get(e.id).postings.map((p) => p.account)));
    try { L.undoEntries(o.added.map((e) => e.id), 'Deshecho por Aurora: ' + o.label); } catch (e) {
      if (e.code === 'INSUFFICIENT_FUNDS') ask('No puedo deshacer «' + o.label + '»: ese dinero ya se usó. ' + e.message + '.');
      throw e;
    }
    for (const id of touched) {
      const kind = L.accounts.get(id).kind;
      const b = L.balance(id);
      if ((['goal', 'investment', 'receivable', 'holding'].includes(kind) && b < 0) || (['credit', 'loan'].includes(kind) && b > 0)) later();
    }
    for (const e of o.edited) { const cur = byId.get(e.id); cur.description = e.d; cur.meta = copy(e.m); }
    for (const c of o.changes) if (c.n) restore(L, A, c.k, undefined);
    for (const c of o.changes.filter((x) => !x.n).sort((x, y) => (x.i || 0) - (y.i || 0))) restore(L, A, c.k, copy(c.b), c.i);
    o.undone = true;
    return { label: o.label, message: 'Deshecho: ' + o.label + '.' };
  }

  tools.push({
    name: 'deshacer_aurora', kind: 'change', description: 'Deshace algo que Aurora hizo en Ábaco, y solo eso', fn: null,
    params: { orden: '(opcional) id de la orden; vacío = lo último que hizo Aurora; «anterior» = lo último que siga sin deshacer' }
  });

  /* Lo que se entrega como catálogo (contrato v2). */
  const catalog = () => tools.map((t) => ({
    name: t.name, description: t.description, effect: t.kind === 'read' ? 'read' : 'write', ...(t.kind === 'read' ? {} : { kind: t.kind, undo: true }), params: t.params, ...(t.confirm ? { confirm: t.confirm } : {})
  }));

  /* ---------- ejecutar ---------- */

  const answered = (A, id) => { const l = log(A); const hit = l.orders.find((o) => o.id === id) || l.undos.find((o) => o.id === id); return hit ? { ok: true, message: hit.message } : null; };

  /* Recordatorios que hay que programar o quitar en el teléfono después de una orden. */
  function alarms(before, after, now) {
    const old = new Map((before || []).map((r) => [r.id, r]));
    const cur = new Map((after || []).map((r) => [r.id, r]));
    const live = (r) => !!r && !r.done && r.when > now;
    const same = (a, b) => live(a) && live(b) && a.when === b.when && a.text === b.text;
    return [...new Set([...old.keys(), ...cur.keys()])].filter((id) => !same(old.get(id), cur.get(id)) && (live(old.get(id)) || live(cur.get(id))))
      .map((id) => (live(cur.get(id)) ? { id, text: cur.get(id).text, when: cur.get(id).when } : { id, cancel: true }));
  }

  /**
   * Usa una herramienta. data: createDataService; order: { id, tool, args }; live: ver data.transact.
   * Devuelve { ok, message } o { ok: false, error }; `alarms` son avisos del teléfono por programar. Nunca lanza.
   */
  async function run(data, order, live) {
    const id = String((order && order.id) || '');
    const args = order && order.args && typeof order.args === 'object' ? order.args : {};
    const t = tools.find((x) => x.name === (order && order.tool));
    if (!t) return { ok: false, error: 'Ábaco no sabe hacer «' + String((order && order.tool) || '') + '».' };
    const extra = Object.keys(args).filter((k) => !(k in t.params));
    if (extra.length) return { ok: false, error: '«' + t.name + '» no acepta ' + extra.join(', ') + '. Acepta: ' + (Object.keys(t.params).join(', ') || 'nada') + '.' };
    const guard = (fn) => { try { return fn(); } catch (e) { if (e instanceof Ask || (e && e.name === 'CoreError')) return { ok: false, error: e.message + (/[.?!]$/.test(e.message) ? '' : '.') }; throw e; } };
    try {
      if (t.kind === 'read') return await data.read((L, A) => guard(() => ({ ok: true, message: t.fn(context(L, copy(A), L.now()), args) })), live);
      if (!id) return { ok: false, error: 'Falta el identificador de la orden.' };
      let due = [];
      const out = await data.transact((L, A) => {
        const again = answered(A, id);
        if (again) return { ok: false, again };
        return guard(() => {
          const now = L.now();
          const reminders = copy(A.reminders);
          const before = t.fn ? picture(L, A) : null;
          const r = t.fn ? t.fn(context(L, A, now), args) : undo(L, A, args.orden);
          if (t.fn) remember(L, A, before, { id, tool: t.name, label: r.label, message: r.message, at: now });
          else { const l = log(A); l.undos.push({ id, message: r.message }); l.undos.splice(0, Math.max(0, l.undos.length - KEEP)); }
          due = alarms(reminders, A.reminders, now);
          return { ok: true, message: r.message };
        });
      }, live);
      if (out.again) return out.again;
      return out.ok ? { ok: true, message: out.message, ...(due.length ? { alarms: due } : {}) } : { ok: false, error: out.error };
    } catch (e) {
      return { ok: false, error: 'Ábaco no pudo hacerlo: ' + ((e && e.message) || 'error desconocido') };
    }
  }

  /* Lo que llega por el puente de antes («add»/«undo») también queda en la lista, para que deshacer_aurora lo encuentre.
   * `entryId` es el movimiento que ya se guardó (o se quitó, con label null). */
  async function noteLegacy(data, id, entryId, label, live) {
    if (!id || !entryId) return;
    await data.transact((L, A) => {
      const e = L.entries.find((x) => x.id === entryId);
      const l = log(A);
      if (label === null) {
        const o = l.orders.find((x) => !x.undone && x.added.some((y) => y.id === entryId));
        if (o) o.undone = true;
        return { ok: !!o };
      }
      if (!e || answered(A, id)) return { ok: false };
      l.orders.push({ id, tool: 'add', label, message: label, at: L.now(), changes: [], added: [{ id: e.id, r: false, s: entrySign(e) }], edited: [] });
      l.orders.splice(0, Math.max(0, l.orders.length - KEEP));
      return { ok: true };
    }, live);
  }

  const reads = (name) => tools.some((t) => t.name === name && t.kind === 'read');

  return { catalog, run, reads, noteLegacy, alarms, DEFAULT_CATS, KEEP };
});
