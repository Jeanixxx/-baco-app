/* Ábaco · fechas de pago y reglas del dinero (lógica pura).
 *
 * Un solo lugar para lo que otras pantallas (Hoy, Lo que viene, Ajustes) y Aurora preguntan:
 *   ¿hoy es día de pago?, ¿cuándo es el siguiente?, ¿cuándo se cobra esto?, ¿cuánto es dinero libre?
 *
 * Vive en state.extras.finance (se guarda y viaja en la copia como lo demás). Sin configurar, todo se
 * comporta como antes: quincena = 15 y último día, mes = último día, semana = viernes (lo del tour).
 *
 * Sin DOM. Browser: window.AbacoFinance. Node: module.exports.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AbacoFinance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DAY = 86400000;
  const CUSHION = 300;                                  // pesos que nunca cuentan como dinero libre, si no se dice otra cosa
  const RANGES = ['mensual', 'quincenal', 'semanal', 'anual', 'pago'];
  const RANGE_LABELS = { mensual: 'Mensual', quincenal: 'Quincenal', semanal: 'Semanal', anual: 'Anual', pago: 'Cada día de pago' };
  const LEGACY_DAYS = { quincenal: [15, 31], mensual: [31] };   // 31 = último día del mes

  const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const positive = (n) => (Number(n) > 0 ? cents(n) : null);
  const midnight = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };
  const plusDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  /* Mediodía: la misma fecha se lee igual aunque quien la reciba tenga otra zona horaria cercana. */
  const noon = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime();
  const isDay = (n) => Number.isInteger(n) && n >= 1 && n <= 31;
  /* Día del mes; si el mes es más corto, su último día. */
  const dayOf = (y, m, day) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()));
  const parseDay = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null;
  };

  /* ---------- lo que la persona configura ---------- */

  function normalize(raw) {
    const f = raw && typeof raw === 'object' ? raw : {};
    const days = [...new Set((Array.isArray(f.payDays) ? f.payDays : []).map(Number).filter(isDay))].sort((a, b) => a - b);
    const extra = f.extra && isDay(Number(f.extra.day)) ? { day: Number(f.extra.day), amount: positive(f.extra.amount) } : null;
    const save = f.savePerPay && ['amount', 'percent'].includes(f.savePerPay.kind) && Number(f.savePerPay.value) > 0
      ? { kind: f.savePerPay.kind, value: cents(f.savePerPay.value) } : null;
    const s = f.spending;
    const spending = s && Number(s.amount) > 0 && Number(s.from) > 0
      ? { amount: cents(s.amount), from: Number(s.from), until: Number(s.until) > 0 ? Number(s.until) : null } : null;
    return {
      payDays: days, payAmount: positive(f.payAmount), extra,
      cushion: f.cushion == null || !(Number(f.cushion) >= 0) ? CUSHION : cents(f.cushion),
      savePerPay: save, spending
    };
  }

  const of = (extras) => normalize(extras && extras.finance);
  const payFreq = (extras) => (extras && extras.profile && extras.profile.payFreq) || null;

  /* Días del mes en que cobra: los configurados o, si no hay, los del tour. */
  function payDays(extras) {
    const f = of(extras);
    return f.payDays.length ? f.payDays : LEGACY_DAYS[payFreq(extras)] || [];
  }

  function payAmount(extras) {
    return of(extras).payAmount || positive(extras && extras.profile && extras.profile.payAmount);
  }

  /* ---------- día de pago ---------- */

  function isPayday(extras, t) {
    const d = midnight(t);
    const days = payDays(extras);
    if (days.length) return days.some((n) => dayOf(d.getFullYear(), d.getMonth(), n).getTime() === d.getTime());
    return payFreq(extras) === 'semanal' && d.getDay() === 5;
  }

  function isExtraDay(extras, t) {
    const { extra } = of(extras);
    const d = midnight(t);
    return !!extra && dayOf(d.getFullYear(), d.getMonth(), extra.day).getTime() === d.getTime();
  }

  /* Primer día de esos a partir de t (contando hoy). */
  function nextOf(days, t) {
    const d = midnight(t);
    for (let k = 0; k < 2; k++) {
      const hit = days.map((n) => dayOf(d.getFullYear(), d.getMonth() + k, n)).sort((a, b) => a - b).find((x) => x >= d);
      if (hit) return hit;
    }
    return null;
  }

  /* Próximo día de pago desde t (hoy cuenta), o null si no se sabe cada cuánto cobra. */
  function nextPayday(extras, t) {
    const days = payDays(extras);
    if (days.length) return nextOf(days, t);
    if (payFreq(extras) !== 'semanal') return null;
    const d = midnight(t);
    return plusDays(d, (5 - d.getDay() + 7) % 7);
  }

  const nextExtra = (extras, t) => { const { extra } = of(extras); return extra ? nextOf([extra.day], t) : null; };

  /* ¿El pago de hoy ya está anotado? Cuenta un ingreso de hoy marcado como salario o de al menos la mitad del pago habitual. */
  function paidToday(view, extras, t) {
    const from = midnight(t).getTime();
    const amount = payAmount(extras);
    return ((view && view.incomes) || []).some((i) => i.created_at >= from && i.created_at < from + DAY &&
      (i.type === 'salario' || (amount && Number(i.amount) >= amount / 2)));
  }

  /* El pago que falta por llegar: hoy, si toca y no está anotado; si ya entró, el siguiente. */
  function comingPayday(view, extras, t) {
    const d = nextPayday(extras, t);
    return d && d.getTime() === midnight(t).getTime() && paidToday(view, extras, t) ? nextPayday(extras, plusDays(d, 1)) : d;
  }

  /* ---------- cobros que se repiten ---------- */

  /* Lo quincenal cae en los días de pago cuando la persona configuró sus dos días; si no, cada 14 días como siempre. */
  const followsPay = (sub, extras) => sub.range === 'pago' || (sub.range === 'quincenal' && of(extras).payDays.length === 2);

  /* Próximo cobro de una suscripción (hoy cuenta), o null si no tiene fecha. */
  function nextCharge(sub, t, extras) {
    if (!sub) return null;
    const today = midnight(t);
    const ref = parseDay(sub.date);
    if (followsPay(sub, extras)) {
      const from = ref && ref > today ? ref : today;
      return nextPayday(extras, from) || nextOf(LEGACY_DAYS.quincenal, from);
    }
    if (!ref) return null;
    if (ref >= today) return ref;
    const step = sub.range === 'semanal' ? 7 : sub.range === 'quincenal' ? 14 : 0;
    if (step) return plusDays(ref, Math.ceil(Math.round((today - ref) / DAY) / step) * step);
    if (sub.range === 'anual') {
      const d = dayOf(today.getFullYear(), ref.getMonth(), ref.getDate());
      return d >= today ? d : dayOf(today.getFullYear() + 1, ref.getMonth(), ref.getDate());
    }
    return nextOf([ref.getDate()], today);
  }

  /* Cuánto cuesta al mes, para sumar lo que se cobra con distinto ritmo. */
  function monthly(sub, extras) {
    const a = Number(sub && sub.amount) || 0;
    if (sub.range === 'semanal') return a * 52 / 12;
    if (sub.range === 'anual') return a / 12;
    if (sub.range === 'pago') return a * (payDays(extras).length || (payFreq(extras) === 'semanal' ? 52 / 12 : 2));
    return sub.range === 'quincenal' ? a * 2 : a;
  }

  /* Próximo pago de una deuda con día fijo. Si ya se pagó en los 15 días anteriores, es el del mes que sigue. */
  function nextLoanPayment(loan, t) {
    if (!loan || !isDay(Number(loan.payDay)) || !(Number(loan.current) > 0)) return null;
    const d = nextOf([Number(loan.payDay)], t);
    return loan.lastPaymentAt && d - midnight(loan.lastPaymentAt) <= 15 * DAY ? nextOf([Number(loan.payDay)], plusDays(d, 1)) : d;
  }

  /* Todo lo que se va a cobrar desde hoy y antes de `until`: suscripciones, mensualidades a meses y deudas con fecha.
   * Incluye lo repetido (algo semanal puede salir dos veces) y las mensualidades ya vencidas. */
  function charges(view, app, t, until) {
    const a = app || {};
    const today = midnight(t);
    const end = midnight(until).getTime();
    const out = [];
    for (const s of a.subscriptions || []) {
      if (s.active === false) continue;
      let d = nextCharge(s, today, a.extras);
      while (d && d.getTime() < end) {
        out.push({ kind: 'suscripcion', name: s.name, amount: cents(s.amount), at: noon(d) });
        d = nextCharge(s, plusDays(d, 1), a.extras);
      }
    }
    for (const p of (view && view.msiPlans) || []) {
      for (const i of p.installments || []) if (!i.paid && midnight(i.due).getTime() < end) out.push({ kind: 'meses', name: p.concept, amount: cents(i.amount), at: noon(new Date(i.due)) });
    }
    for (const l of (view && view.loans) || []) {
      let d = nextLoanPayment(l, today);
      let left = Number(l.current) || 0;
      while (d && d.getTime() < end && left > 0) {
        const pay = Math.min(left, Number(l.payment) || left);
        out.push({ kind: 'deuda', name: l.name, amount: cents(pay), at: noon(d) });
        left -= pay;
        d = nextOf([Number(l.payDay)], plusDays(d, 1));
      }
    }
    return out.sort((x, y) => x.at - y.at);
  }

  /* ---------- cuánto es libre ---------- */

  /* Dinero para gastar del periodo: lo asignado y lo que ya se gastó en él (null si no hay o ya terminó). */
  function spending(view, extras, t) {
    const { spending: s } = of(extras);
    if (!s || (s.until && s.until < midnight(t).getTime())) return null;
    const spent = ((view && view.expenses) || []).filter((e) => e.created_at >= s.from && (!s.until || e.created_at <= s.until)).reduce((n, e) => n + (Number(e.amount) || 0), 0);
    return { ...s, spent: cents(spent) };
  }

  /* Lo que se aparta para ahorrar cada vez que cobra, en pesos (null si no se sabe). */
  function savingPerPay(extras) {
    const s = of(extras).savePerPay;
    if (!s) return null;
    if (s.kind === 'amount') return s.value;
    const amount = payAmount(extras);
    return amount ? cents(amount * s.value / 100) : null;
  }

  /* La cuenta completa: disponible − colchón − lo que se cobra antes del siguiente pago. Sin fecha de pago, mira 15 días. */
  function free(view, app, t) {
    const extras = app && app.extras;
    const available = cents(view && view.totals && view.totals.available);
    const { cushion } = of(extras);
    const next = comingPayday(view, extras, t);
    // si el pago es hoy y todavía no se anota, lo de hoy ya se paga con lo que llega
    const until = next || plusDays(midnight(t), 15);
    const list = charges(view, app, t, until);
    const due = cents(list.reduce((n, c) => n + c.amount, 0));
    return { available, cushion, next, until, charges: list, due, free: cents(available - cushion - due) };
  }

  /* ---------- leer y guardar la configuración (la usan Ajustes y Aurora) ---------- */

  const NONE = /^(no|ninguno|ninguna|nada|quitar|quita|0)$/i;
  const blank = (v) => v === undefined || v === null || String(v).trim() === '';
  const pesos = (n) => '$' + cents(n).toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

  /* «80», 80, «$1,500.50», «80 pesos». Devuelve NaN si no es un monto. */
  function readMoney(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? cents(v) : NaN;
    let s = String(v == null ? '' : v).toLowerCase().replace(/pesos?|mxn|\$|\s/g, '');
    if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
    else if (/^-?\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
    return /^-?\d+(\.\d+)?$/.test(s) ? cents(s) : NaN;
  }

  /* «10 y 24», «15, último». Devuelve la lista o null si algo no es un día del mes. */
  function readDays(v) {
    const words = String(v == null ? '' : v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ultimo( dia)?( del? mes)?/g, '31').match(/\d+|[a-z]+/g) || [];
    const days = words.filter((w) => /\d/.test(w)).map(Number);
    if (!days.length || !days.every(isDay) || words.some((w) => /[a-z]/.test(w) && !['y', 'e', 'el', 'los', 'dia', 'dias', 'de', 'cada', 'mes', 'del'].includes(w))) return null;
    return [...new Set(days)].sort((a, b) => a - b);
  }

  const dayList = (days) => days.map((d) => (d === 31 ? 'último' : String(d))).join(', ').replace(/, ([^,]*)$/, ' y $1');
  const shortDay = (t) => new Date(t).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });

  /* Cambia solo lo que venga en `input` (vacío = no tocar, «no» = quitar). Todo o nada: con un dato malo no guarda
   * nada. input: { payDays, payAmount, extraDay, extraAmount, cushion, save, spend, spendFrom, spendUntil }.
   * Devuelve { ok, said: [frases de lo que quedó] } o { ok: false, error }. */
  function configure(extras, input, t) {
    const f = of(extras);
    const said = [];
    const bad = (error) => ({ ok: false, error });
    const money = (v) => { const n = readMoney(v); return n >= 0 && n <= 10000000 ? n : null; };
    if (!blank(input.payDays)) {
      if (NONE.test(String(input.payDays).trim())) { f.payDays = []; said.push('quité tus fechas de pago'); } else {
        const days = readDays(input.payDays);
        if (!days) return bad('¿Qué días del mes cobras? Dímelos con número, del 1 al 31.');
        f.payDays = days;
        said.push('cobras ' + (days.length === 1 ? 'el día ' : 'los días ') + dayList(days));
      }
    }
    if (!blank(input.payAmount)) {
      const n = NONE.test(String(input.payAmount).trim()) ? 0 : money(input.payAmount);
      if (n === null) return bad('¿De cuánto es tu pago? No entendí el monto.');
      f.payAmount = n || null;
      said.push(n ? 'cada pago es de ' + pesos(n) : 'quité el monto de tu pago');
    }
    if (!blank(input.extraDay) || !blank(input.extraAmount)) {
      if (NONE.test(String(input.extraDay == null ? '' : input.extraDay).trim())) { f.extra = null; said.push('quité tu ingreso extra del mes'); } else {
        const day = blank(input.extraDay) ? f.extra && f.extra.day : (readDays(input.extraDay) || [])[0];
        if (!day) return bad('¿Qué día del mes te llega el ingreso extra?');
        const none = !blank(input.extraAmount) && NONE.test(String(input.extraAmount).trim());
        const n = blank(input.extraAmount) ? (f.extra && f.extra.amount) || null : none ? null : money(input.extraAmount);
        if (n === null && !blank(input.extraAmount) && !none) return bad('¿De cuánto es el ingreso extra? No entendí el monto.');
        f.extra = { day, amount: n || null };
        said.push('el día ' + dayList([day]) + ' te llega un extra' + (n ? ' de ' + pesos(n) : ''));
      }
    }
    if (!blank(input.cushion)) {
      const n = NONE.test(String(input.cushion).trim()) ? 0 : money(input.cushion);
      if (n === null) return bad('¿De cuánto quieres el colchón? No entendí el monto.');
      f.cushion = n;
      said.push('tu colchón es de ' + pesos(n));
    }
    if (!blank(input.save)) {
      const s = String(input.save).trim();
      if (NONE.test(s)) { f.savePerPay = null; said.push('ya no apartas ahorro en cada pago'); } else {
        const pct = /^(\d+(?:\.\d+)?)\s*(%|por ?ciento)$/i.exec(s);
        const n = pct ? Number(pct[1]) : money(s);
        if (!(n > 0) || (pct && n > 100)) return bad('¿Cuánto ahorras de cada pago? Dime un monto o un porcentaje, como 10%.');
        f.savePerPay = { kind: pct ? 'percent' : 'amount', value: n };
        said.push('de cada pago ahorras ' + (pct ? n + '%' : pesos(n)));
      }
    }
    if (!blank(input.spend) || !blank(input.spendFrom) || !blank(input.spendUntil)) {
      if (!blank(input.spend) && NONE.test(String(input.spend).trim())) { f.spending = null; said.push('quité tu dinero para gastar'); } else {
        const n = blank(input.spend) ? f.spending && f.spending.amount : money(input.spend);
        if (!n) return bad('¿Cuánto te asignas para gastar?');
        // sin fecha cuenta desde este momento: lo que ya gastó hoy no se come lo que se acaba de asignar
        const from = blank(input.spendFrom) ? new Date(blank(input.spend) && f.spending ? f.spending.from : t) : typeof input.spendFrom === 'number' ? new Date(input.spendFrom) : parseDay(input.spendFrom);
        if (!from) return bad('¿Desde qué día? Necesito la fecha como AAAA-MM-DD.');
        let until = blank(input.spendUntil) ? (blank(input.spend) && f.spending ? f.spending.until : null) : null;
        if (!blank(input.spendUntil) && !NONE.test(String(input.spendUntil).trim())) {
          const toPay = /^(el )?((proximo|próximo|siguiente) )?(dia de |día de )?pago$/i.test(String(input.spendUntil).trim());
          const pay = toPay ? nextPayday({ ...extras, finance: f }, plusDays(midnight(t), 1)) : null;
          if (toPay && !pay) return bad('No sé cuándo cobras. ¿Qué días del mes te pagan?');
          const last = toPay ? plusDays(pay, -1) : parseDay(input.spendUntil);
          if (!last) return bad('¿Hasta qué día? Necesito la fecha como AAAA-MM-DD, o «pago».');
          if (last < midnight(from)) return bad('Esa fecha final es antes de que empiece. ¿Hasta qué día?');
          until = plusDays(last, 1).getTime() - 1;
        }
        f.spending = { amount: n, from: from.getTime(), until };
        said.push('tienes ' + pesos(n) + ' para gastar' + (until ? ' hasta el ' + shortDay(until) : ' desde el ' + shortDay(from)));
      }
    }
    if (!said.length) return bad('¿Qué quieres cambiar: días de pago, monto, ingreso extra, colchón, ahorro por pago o dinero para gastar?');
    extras.finance = f;
    return { ok: true, said };
  }

  return {
    configure, readMoney, readDays, dayList, shortDay, pesos,
    DAY, CUSHION, RANGES, RANGE_LABELS, normalize, of, payDays, payAmount, isPayday, isExtraDay, nextPayday, nextExtra, comingPayday, paidToday,
    followsPay, nextCharge, monthly, nextLoanPayment, charges, spending, savingPerPay, free, parseDay, noon, midnight, plusDays
  };
});
