/* Our lovely house — shared expenses app for Paul & Grace */
(() => {
  'use strict';
  const CFG = window.HOUSE_CONFIG || {api: 'mock'};
  const LS = {
    get: (k, d) => { try { const v = localStorage.getItem('house.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem('house.' + k, JSON.stringify(v)); } catch {} },
    del: (k) => { try { localStorage.removeItem('house.' + k); } catch {} },
  };

  // ---------------- state ----------------
  const S = {
    pin: LS.get('pin', ''),
    me: LS.get('me', ''),
    data: LS.get('data', null),
    tab: 'home',
    month: null,
    xq: '', xMonth: 'month', xCat: '', xWho: '',
    busy: false,
    picking: false, picked: new Set(),
    stack: [], mainY: 0, reopening: false,
  };
  let D = null; // derived

  // ---------------- utils ----------------
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const r2 = (v) => Math.round((+v || 0) * 100) / 100;
  const money = (v) => { // always to the cent, never rounded to the dollar
    const n = r2(v), neg = n < 0, a = Math.abs(n);
    const s = a.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
    return (neg ? '−' : '') + '$' + s;
  };
  const moneyAbs = (v) => money(Math.abs(v)); // exact amount, sign written by the caller
  const MN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const mLong = (m) => MN[+m.slice(5) - 1] + ' ' + m.slice(0, 4);
  const mShort = (m) => MN[+m.slice(5) - 1].slice(0, 3);
  const pad = (n) => String(n).padStart(2, '0');
  const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const dayLabel = (iso) => {
    const t = todayISO();
    const y = new Date(); y.setDate(y.getDate() - 1);
    const yi = y.getFullYear() + '-' + pad(y.getMonth() + 1) + '-' + pad(y.getDate());
    if (iso === t) return 'Today';
    if (iso === yi) return 'Yesterday';
    const d = new Date(iso + 'T12:00:00');
    return d.toLocaleDateString('en-GB', {weekday: 'short', day: 'numeric', month: 'short'});
  };
  const other = (p) => (p === 'Paul' ? 'Grace' : 'Paul');
  const tint = (hex, a) => { const h = hex.replace('#', ''); const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };

  // ---------------- api ----------------
  const api = {
    async load() {
      if (CFG.api === 'mock') return Mock.snapshot();
      const res = await fetch(CFG.api + '?pin=' + encodeURIComponent(S.pin), {cache: 'no-store'});
      return check(await res.json());
    },
    async post(action, payload) {
      if (CFG.api === 'mock') return Mock.post(action, payload, S.me);
      const res = await fetch(CFG.api, {method: 'POST', body: JSON.stringify({pin: S.pin, action, payload, user: S.me})});
      return check(await res.json());
    },
  };
  function check(j) { if (!j.ok) { const e = new Error(j.error || 'Something went wrong.'); e.pin = /PIN/i.test(j.error || ''); throw e; } return j; }

  // Local stand-in for the Google script, used for testing (config api: "mock").
  // Apply one change to a copy of the data. Same rules as the Google script.
  function applyAction(db, action, p, user) {
    const id = () => p._tmp || p.client_id || Math.random().toString(36).slice(2, 10), info = {};
    if (p.client_id && NEW_ID[action]) { // a resent save: don't add it twice (same rule as the Google script)
      const pre = {addExpense: 'e', addPayment: 'p', addCategory: 'c', addRule: 'r'}[action] + p.client_id;
      const list = action === 'addCategory' ? db.categories : action === 'addRule' ? db.rules : db.expenses;
      if (list.some((x) => x.id === pre)) return {id: pre, repeat: true};
      p = {...p, _tmp: pre};
    }
      const ex = (i) => { const e = db.expenses.find((x) => x.id === i); if (!e) throw new Error('Item not found.'); return e; };
      if (action === 'addExpense') db.expenses.push({...(({_tmp, ...q}) => q)(p), id: p._tmp || 'e' + id(), type: 'expense', month: p.date.slice(0, 7), created_by: user, created_at: new Date().toISOString()});
      else if (action === 'updateExpense') { const {_tmp, ...q} = p; Object.assign(ex(p.id), {...q, month: p.date.slice(0, 7)}); }
      else if (action === 'deleteExpense') db.expenses = db.expenses.filter((x) => x.id !== p.id);
      else if (action === 'addPayment') db.expenses.push({id: p._tmp || 'p' + id(), date: p.date, month: p.date.slice(0, 7), title: 'Payment ' + p.from + ' → ' + p.to, amount: r2(p.amount), category_id: '', paid_by: p.from, grace_share: p.to === 'Grace' ? r2(p.amount) : 0, paul_share: p.to === 'Paul' ? r2(p.amount) : 0, type: 'payment', note: '', created_by: user});
      else if (action === 'addCategory') db.categories.push({id: p._tmp || 'c' + id(), name: p.name, emoji: p.emoji, color: p.color, sort: db.categories.length + 1, archived: false});
      else if (action === 'updateCategory') { const {_tmp, ...q} = p; Object.assign(db.categories.find((c) => c.id === p.id), q); }
      else if (action === 'mergeCategory') { let n = 0; db.expenses.forEach((e) => { if (e.category_id === p.from) { e.category_id = p.to; n++; } }); db.categories.find((c) => c.id === p.from).archived = true; info.changed = n; }
      else if (action === 'addRule' || action === 'applyRule') {
        let rule = p;
        if (action === 'addRule') { rule = {id: p._tmp || 'r' + id(), match: p.match, category_id: p.category_id}; db.rules.push(rule); } else rule = db.rules.find((r) => r.id === p.id);
        let n = 0;
        if (action === 'applyRule' || p.apply) db.expenses.forEach((e) => { if (e.type !== 'payment' && e.title.toLowerCase().includes(rule.match.toLowerCase()) && e.category_id !== rule.category_id) { e.category_id = rule.category_id; n++; } });
        info.changed = n;
      } else if (action === 'deleteRule') db.rules = db.rules.filter((r) => r.id !== p.id);
      else if (action === 'bulkUpdate') { let n = 0; db.expenses.forEach((e) => { if (p.ids.includes(e.id)) { if (p.category_id) e.category_id = p.category_id; if (p.sub !== undefined) e.sub = p.sub; if (p.oneoff !== undefined) e.oneoff = p.oneoff; n++; } }); info.changed = n; }
      else if (action === 'setBudgets') p.ids.forEach((cid, i) => { const c = db.categories.find((x) => x.id === cid); if (c) c.budget = p.amounts[i]; });
      else if (action === 'setSub') { let n = 0; db.expenses.forEach((e) => { if (p.ids.includes(e.id)) { e.sub = p.sub; n++; } }); info.changed = n; }
      else if (action === 'renameSub') { let n = 0; db.expenses.forEach((e) => { if (e.category_id === p.category_id && e.sub === p.from) { e.sub = p.to; n++; } }); info.changed = n; }
      if (NEW_ID[action]) { const list = action === 'addCategory' ? db.categories : action === 'addRule' ? db.rules : db.expenses; info.id = list[list.length - 1].id; }
      return info;
  }
  const NEW_ID = {addExpense: 1, addPayment: 1, addCategory: 1, addRule: 1};

  const Mock = {
    db: null,
    async init() {
      if (this.db) return;
      this.db = LS.get('mockdb', null) || (window.HOUSE_SEED ? JSON.parse(JSON.stringify(window.HOUSE_SEED)) : await (await fetch('seed.json')).json());
    },
    save() { LS.set('mockdb', this.db); },
    async snapshot() { await this.init(); if (S.pin !== (CFG.mockPin || '000000')) throw Object.assign(new Error('Wrong PIN.'), {pin: true}); return JSON.parse(JSON.stringify({ok: true, ...this.db})); },
    async post(action, p, user) {
      await this.init();
      if (action === 'changePin') CFG.mockPin = p.pin;
      const info = applyAction(this.db, action, p, user);
      if (window.__dropNextReply) { window.__dropNextReply = false; this.save(); throw new TypeError('Load failed'); } // test mode: saved, but the reply is lost
      this.save();
      await new Promise((r) => setTimeout(r, 250));
      return {ok: true, ...JSON.parse(JSON.stringify(this.db)), info};
    },
  };

  // ---------------- derive ----------------
  function derive() {
    const data = S.data;
    const cats = {};
    data.categories.forEach((c) => { cats[c.id] = c; });
    const months = new Set([todayISO().slice(0, 7)]);
    const byMonth = {};
    const blank = () => ({total: 0, grace_share: 0, paul_share: 0, grace_paid: 0, paul_paid: 0, net: 0, payments: 0, count: 0, cats: {}});
    data.expenses.forEach((e) => {
      const m = e.month || e.date.slice(0, 7);
      months.add(m);
      const b = byMonth[m] || (byMonth[m] = blank());
      const paulPaid = e.paid_by === 'Paul' ? e.amount : 0;
      b.net += paulPaid - e.paul_share;
      if (e.type === 'payment') { b.payments += e.amount; return; }
      b.total += e.amount; b.count++;
      b.grace_share += e.grace_share; b.paul_share += e.paul_share;
      if (e.paid_by === 'Paul') b.paul_paid += e.amount; else b.grace_paid += e.amount;
      const c = b.cats[e.category_id] || (b.cats[e.category_id] = {total: 0, grace: 0, paul: 0, count: 0});
      c.total += e.amount; c.grace += e.grace_share; c.paul += e.paul_share; c.count++;
    });
    const list = [...months].sort();
    let run = 0;
    const running = {};
    list.forEach((m) => { byMonth[m] = byMonth[m] || blank(); run += byMonth[m].net; running[m] = r2(run); });
    const usage = {};
    data.expenses.forEach((e) => { if (e.type !== 'payment') usage[e.category_id] = (usage[e.category_id] || 0) + 1; });
    D = {cats, months: list, byMonth, running, balance: r2(run), usage};
    if (!S.month || !byMonth[S.month]) S.month = list[list.length - 1];
  }
  const activeCats = () => S.data.categories.filter((c) => !c.archived).sort((a, b) => (D.usage[b.id] || 0) - (D.usage[a.id] || 0) || a.sort - b.sort);
  const cat = (id) => D.cats[id] || {name: 'Uncategorised', emoji: '🏷️', color: '#8A8F98'};
  const moved = (r) => { const n = (r.info && r.info.changed) || 0; return n === 1 ? '1 expense moved' : n + ' expenses moved'; };
  const subsOf = (cid) => { const n = {}; S.data.expenses.forEach((e) => { if (e.category_id === cid && e.sub) n[e.sub] = (n[e.sub] || 0) + 1; }); return Object.entries(n).sort((a, b) => b[1] - a[1]).map(([s, c]) => ({sub: s, n: c})); };
  const catLabel = (e) => esc(e.sub || cat(e.category_id).name);
  const matches = (e, q) => !q || [e.title, cat(e.category_id).name, e.sub || '', e.note || '', e.paid_by, String(e.amount), e.date].some((s) => String(s).toLowerCase().includes(q));
  const owesText = (net) => (Math.abs(net) < 0.005 ? 'All square' : net > 0 ? 'Grace owes Paul' : 'Paul owes Grace');

  // ---------------- icons ----------------
  const I = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    left: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg>',
    right: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M9 18l6-6-6-6"/></svg>',
    x: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="color:var(--muted)"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    house: '<svg class="mark" viewBox="0 0 64 64"><rect width="64" height="64" rx="18" fill="#2F5D50"/><path d="M14 30 32 16l18 14v18H14z" fill="#EEF1EE"/><rect x="14" y="40" width="12" height="8" fill="#C2577D"/><rect x="26" y="40" width="9" height="8" fill="#3D5AA8"/><rect x="35" y="40" width="15" height="8" fill="#D9982A"/></svg>',
  };

  // ---------------- render ----------------
  const app = () => $('#app');
  function render() {
    if (!S.pin || !S.me || !S.data) return renderLogin();
    derive();
    const views = {home: viewHome, list: viewList, insights: viewInsights, settings: viewSettings};
    app().innerHTML = views[S.tab]();
    renderNav();
  }

  function renderNav() {
    let nav = $('.nav');
    if (!nav) { nav = document.createElement('nav'); nav.className = 'nav'; nav.setAttribute('aria-label', 'Main'); document.body.append(nav); }
    const b = (t, icon, label) => `<button data-act="tab" data-tab="${t}" class="${S.tab === t ? 'on' : ''}" aria-current="${S.tab === t ? 'page' : 'false'}">${icon}<span>${label}</span></button>`;
    nav.innerHTML = `<div class="in">${b('home', I.home, 'Home')}${b('list', I.list, 'Expenses')}<button class="add" data-act="add" aria-label="Add expense">${I.plus}</button>${b('insights', I.chart, 'Insights')}${b('settings', I.gear, 'Settings')}</div>`;
  }

  function monthNav() {
    const i = D.months.indexOf(S.month);
    return `<div class="monthnav">
      <button data-act="month" data-d="-1" ${i <= 0 ? 'disabled' : ''} aria-label="Previous month">${I.left}</button>
      <button class="label" data-act="pickmonth">${mLong(S.month)}</button>
      <button data-act="month" data-d="1" ${i >= D.months.length - 1 ? 'disabled' : ''} aria-label="Next month">${I.right}</button></div>`;
  }
  const meBtn = () => `<span class="topr"><button class="iconbtn" data-act="search" aria-label="Search expenses">${I.search}</button><button class="me ${S.me}" data-act="tab" data-tab="settings" aria-label="Settings">${S.me[0]}</button></span>`;

  // Cash out vs own expenses, per person
  function cashCard(b, title, ms) {
    const at = `data-ms="${(ms || []).join(',')}"`;
    const max = Math.max(1, b.grace_paid, b.paul_paid, b.grace_share, b.paul_share);
    const person = (p) => {
      const k = p.toLowerCase(), paid = b[k + '_paid'], share = b[k + '_share'], diff = r2(paid - share);
      const line = Math.abs(diff) < .005 ? 'Paid exactly their own share' : diff > 0 ? `Paid ${money(diff)} more than ${p === 'Paul' ? 'his' : 'her'} share` : `Paid ${money(-diff)} less than ${p === 'Paul' ? 'his' : 'her'} share`;
      return `<div class="cash-p">
        <div class="cash-h"><span class="me ${p}" aria-hidden="true">${p[0]}</span><b>${p}</b><span class="cash-d ${diff > .005 ? 'over' : diff < -.005 ? 'under' : ''}">${line}</span></div>
        <button class="cash-l" data-act="person" data-p="${p}" data-k="paid" ${at}><span>Cash out</span><div class="cash-t"><i class="${p}" style="width:${(paid / max * 100).toFixed(1)}%"></i></div><span class="num">${money(paid)} ›</span></button>
        <button class="cash-l" data-act="person" data-p="${p}" data-k="share" ${at}><span>Own expenses</span><div class="cash-t"><i class="${p} soft" style="width:${(share / max * 100).toFixed(1)}%"></i></div><span class="num">${money(share)} ›</span></button>
      </div>`;
    };
    return `<section class="card" id="cash"><h2>${title}</h2>${person('Paul')}${person('Grace')}</section>`;
  }

  // ---------- budget ----------
  // Budgets sit on the categories in the Sheet. Each expense is regular, yearly or one-off (column "oneoff").
  // Yearly bills count as 1/12 a month for 12 months, from the month they are paid. One-offs stay out.
  const kindOf = (e) => (e.oneoff === 'yes' ? 'oneoff' : e.oneoff === 'yearly' ? 'yearly' : 'regular');
  const KINDS = [['regular', 'Regular'], ['yearly', 'Yearly'], ['oneoff', 'One-off']];
  const kindValue = {regular: '', yearly: 'yearly', oneoff: 'yes'};
  const KIND_NOTE = {regular: 'Counts in this month’s budget.', yearly: 'Counts as 1/12 a month in the budget, for 12 months.', oneoff: 'Stays out of the monthly budget.'};
  const monthNo = (k) => +k.slice(0, 4) * 12 + +k.slice(5, 7);
  const inYear = (from, m) => { const n = monthNo(m) - monthNo(from); return n >= 0 && n < 12; };
  function budgetData(m) {
    const cats = S.data.categories.filter((c) => !c.archived);
    const total = cats.reduce((s, c) => s + (+c.budget || 0), 0);
    const months = D.months.filter((x) => D.byMonth[x].count);
    const all = months.includes(m) ? months : [...months, m];
    const live = {}, once = {}, byCat = {}, yearly = [];
    S.data.expenses.forEach((e) => {
      if (e.type === 'payment') return;
      const k = e.month || e.date.slice(0, 7), kind = kindOf(e);
      if (kind === 'oneoff') { once[k] = (once[k] || 0) + e.amount; return; }
      const c = byCat[e.category_id] || (byCat[e.category_id] = {all: 0, now: 0, yearly: 0});
      const add = (x, v) => { live[x] = (live[x] || 0) + v; if (months.includes(x)) c.all += v; if (x === m) c.now += v; };
      if (kind === 'yearly') {
        all.forEach((x) => { if (inYear(k, x)) add(x, e.amount / 12); });
        if (inYear(k, m)) { yearly.push(e); c.yearly += e.amount / 12; }
      } else add(k, e.amount);
    });
    const n = months.length || 1;
    const rows = cats.map((c) => { const x = byCat[c.id] || {all: 0, now: 0, yearly: 0}; return {c, budget: +c.budget || 0, now: r2(x.now), yearly: x.yearly, avg: x.all / n}; })
      .filter((r) => r.budget || r.now).sort((a, b) => (b.now - b.budget) - (a.now - a.budget));
    const mean = (o) => months.reduce((s, x) => s + (o[x] || 0), 0) / n;
    return {total, months, live, once, rows, yearly: yearly.sort((a, b) => b.amount - a.amount), spent: r2(live[m] || 0), oneoff: once[m] || 0, avgLive: mean(live), avgOnce: mean(once)};
  }
  const meter = (v, max) => `<div class="meter"><i class="${v > max + .005 ? 'over' : v > max * .85 ? 'near' : ''}" style="width:${max ? Math.min(100, v / max * 100).toFixed(1) : v ? 100 : 0}%"></i></div>`;
  function budgetLeft(m, d) {
    const left = d.total - d.spent;
    if (left < -.005) return `<b style="color:var(--bad)">${money(-left)} over budget</b>`;
    const t = todayISO();
    if (m !== t.slice(0, 7)) return `<b style="color:var(--good)">${money(left)} under budget</b>`;
    const days = new Date(+t.slice(0, 4), +t.slice(5, 7), 0).getDate() - +t.slice(8, 10) + 1;
    return `<b style="color:var(--good)">${money(left)} left</b> · ${money(left / days)} a day for ${days} day${days === 1 ? '' : 's'}`;
  }
  function budgetCard() {
    const m = S.month, d = budgetData(m);
    if (!d.total) return `<section class="card"><h2>Budget</h2><p class="sub">Set a monthly amount per category to see how you’re doing.</p><button class="btn" data-act="editbudget">Set budgets</button></section>`;
    return `<section class="card" id="budget"><button class="bcard" data-act="budget">
      <h2>Budget <span class="chev">${I.right}</span></h2>
      <div class="bline num"><b>${money(d.spent)}</b> of ${money(d.total)}</div>${meter(d.spent, d.total)}
      <div class="bnote num">${budgetLeft(m, d)}</div>
    </button></section>`;
  }
  function budgetChart(d, m) {
    const ms = d.months.slice(-6), W = 340, H = 180, top = 18, bot = 24;
    const max = Math.max(d.total, ...ms.map((x) => (d.live[x] || 0) + (d.once[x] || 0)), 1), bw = W / (ms.length || 1);
    const y = (v) => H - bot - v / max * (H - top - bot);
    return `<svg class="chart" style="${labelSize(ms.length)}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly living costs and one-offs against the budget">
      ${ms.map((x, i) => { const a = d.live[x] || 0, t = a + (d.once[x] || 0), px = i * bw + bw * .2, w = bw * .6;
        return `<g class="hit" data-bm="${x}"><rect x="${i * bw}" y="0" width="${bw}" height="${H}" fill="transparent"/>
          <rect x="${px}" y="${y(t)}" width="${w}" height="${y(a) - y(t)}" fill="var(--muted)" opacity=".3"/>
          <rect x="${px}" y="${y(a)}" width="${w}" height="${H - bot - y(a)}" fill="${a > d.total ? 'var(--bad)' : 'var(--cedar)'}"/>
          <text x="${px + w / 2}" y="${y(t) - 5}" text-anchor="middle">${moneyAbs(t)}</text>
          <text x="${px + w / 2}" y="${H - 7}" text-anchor="middle" class="${x === m ? 'val' : ''}">${mShort(x)}</text></g>`; }).join('')}
      <line x1="0" x2="${W}" y1="${y(d.total)}" y2="${y(d.total)}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="5 4"/></svg>`;
  }
  function budgetSheet(m0) {
    let m = m0 || S.month;
    const sh = openSheet(`${head('Budget')}<div id="b-body"></div>`);
    sh.classList.add('tall');
    const isOver = (r) => r.now > r.budget + .005;
    const draw = () => {
      const d = budgetData(m), gap = d.avgLive - d.total;
      const ones = S.data.expenses.filter((e) => e.type !== 'payment' && kindOf(e) === 'oneoff' && (e.month || e.date.slice(0, 7)) === m).sort((a, b) => b.amount - a.amount);
      $('#b-body', sh).innerHTML = `
        <div class="chips">${d.months.slice().reverse().map((x) => `<button class="chip ${x === m ? 'on' : ''}" data-bm="${x}">${mShort(x)} ${x.slice(2, 4)}</button>`).join('')}</div>
        <div class="card"><div class="bline num"><b>${money(d.spent)}</b> of ${money(d.total)}</div>${meter(d.spent, d.total)}<div class="bnote num">${budgetLeft(m, d)}</div>
          ${d.oneoff ? `<div class="bnote num">Plus ${money(d.oneoff)} of one-offs, not counted here</div>` : ''}</div>
        <div class="card"><h2>Month by month</h2>
          <div class="legend"><span><i class="dot" style="background:var(--cedar)"></i>Living costs</span><span><i class="dot" style="background:var(--bad)"></i>Over budget</span><span><i class="dot" style="background:var(--muted);opacity:.4"></i>One-offs</span></div>
          ${budgetChart(d, m)}
          <div class="figs" style="margin:14px 0 0"><div><b class="num">${money(d.avgLive)}</b><span>Average living costs, ${money(Math.abs(gap))} ${gap > 0 ? 'over' : 'under'} budget</span></div><div><b class="num">${money(d.avgOnce)}</b><span>Average one-offs</span></div></div></div>
        ${[['Over budget', d.rows.filter(isOver)], ['Within budget', d.rows.filter((r) => !isOver(r))]].filter((g) => g[1].length).map(([t, rs], i) => `
        <div class="lbl"><span>${t}</span>${i ? '' : '<button class="linkbtn" data-act="editbudget">Edit budgets</button>'}</div>
        <div class="card" style="padding:4px 16px">${rs.map((r) => `<button class="brow" data-act="cat" data-cat="${esc(r.c.id)}" data-m="${m}">
          <span class="bt"><span class="bn">${esc(r.c.name)}</span><span class="num"><b>${money(r.now)}</b> of ${money(r.budget)}</span></span>${meter(r.now, r.budget)}
          ${r.yearly ? `<span class="bs num">Includes ${money(r.yearly)} of yearly bills</span>` : ''}</button>`).join('')}</div>`).join('')}
        ${d.yearly.length ? `<details class="fold"><summary><span>Yearly bills<small>1/12 counted each month</small></span><b class="num">${money(d.yearly.reduce((s, e) => s + e.amount / 12, 0))}</b></summary><ul class="plain">${d.yearly.map((e) => `<li data-act="edit" data-id="${esc(e.id)}"><span>${esc(e.title)}<small>${money(e.amount)} paid in ${mLong(e.month || e.date.slice(0, 7))}</small></span><b class="num">${money(e.amount / 12)}</b></li>`).join('')}</ul></details>` : ''}
        ${ones.length ? `<details class="fold"><summary><span>One-offs<small>Not counted in the budget</small></span><b class="num">${money(d.oneoff)}</b></summary><ul class="plain">${ones.map((e) => `<li data-act="edit" data-id="${esc(e.id)}"><span>${esc(e.title)}<small>${catLabel(e)}</small></span><b class="num">${money(e.amount)}</b></li>`).join('')}</ul></details>` : ''}`;
    };
    draw();
    sh.addEventListener('click', (ev) => { const b = ev.target.closest('[data-bm]'); if (b) { m = b.dataset.bm; draw(); } });
    sh._snap = () => { const k = m; return () => budgetSheet(k); };
    return sh;
  }
  function budgetEditor() {
    const d = budgetData(S.month), avg = Object.fromEntries(d.rows.map((r) => [r.c.id, r.avg]));
    const cats = S.data.categories.filter((c) => !c.archived).sort((a, b) => (+b.budget || 0) - (+a.budget || 0) || (avg[b.id] || 0) - (avg[a.id] || 0));
    const sh = openSheet(`${head('Edit budgets')}
      <div class="btotal"><span>Monthly total</span><b class="num" id="b-total"></b></div>
      <div class="list">${cats.map((c) => `<div><span class="grow">${c.emoji} ${esc(c.name)}<small class="num">average ${money(avg[c.id] || 0)}</small></span><input class="bin num" inputmode="decimal" data-cat="${esc(c.id)}" value="${+c.budget || ''}" placeholder="0" aria-label="Budget for ${esc(c.name)}"></div>`).join('')}</div>
      <div class="err" id="b-err"></div><div class="actions"><button class="btn" id="b-save">Save budgets</button></div>`);
    sh.classList.add('tall');
    const ins = [...sh.querySelectorAll('.bin')], val = (i) => +i.value.replace(',', '.');
    const sum = () => { $('#b-total', sh).textContent = money(ins.reduce((s, i) => s + (val(i) || 0), 0)); };
    sh.addEventListener('input', sum); sum();
    $('#b-save', sh).addEventListener('click', async () => {
      if (ins.some((i) => !(val(i) >= 0))) { $('#b-err', sh).textContent = 'Use numbers only, zero or more.'; return; }
      const ch = ins.filter((i) => r2(val(i)) !== r2((S.data.categories.find((c) => c.id === i.dataset.cat) || {}).budget));
      if (ch.length) await mutate('setBudgets', {ids: ch.map((i) => i.dataset.cat), amounts: ch.map((i) => r2(val(i)))});
      render(); closeSheet(); toast('Budgets saved');
    });
    return sh;
  }

  function balanceCard(b) {
    const net = b ? r2(b.net) : 0, bal = D.balance;
    return `<section class="balance">
        <div class="txt">
          <div class="lead">Overall balance</div>
          <div class="main num ${Math.abs(bal) < .005 ? 'even' : ''}">${owesText(bal)}${Math.abs(bal) >= .005 ? ' ' + money(Math.abs(bal)) : ''}</div>
          <div class="minor num">${b ? 'This month: ' + (Math.abs(net) < .005 ? 'no change' : (net > 0 ? 'Grace' : 'Paul') + ' fell behind by ' + money(Math.abs(net))) : ''}</div>
        </div>
        ${Math.abs(bal) >= .005 ? '<button class="btn" data-act="settle">Settle up</button>' : ''}
      </section>`;
  }

  const modeSeg = () => `<div class="seg" style="margin-bottom:18px" role="tablist">
      <button data-act="hmode" data-v="month" class="${S.hmode !== 'compare' ? 'on' : ''}" role="tab">One month</button>
      <button data-act="hmode" data-v="compare" class="${S.hmode === 'compare' ? 'on' : ''}" role="tab">Compare months</button></div>`;
  const syncLine = () => `<div class="sync">${syncText()}</div>`;

  function viewHome() {
    if (S.hmode === 'compare') return viewCompare();
    const m = S.month, b = D.byMonth[m];
    const i = D.months.indexOf(m), prev = i > 0 ? D.byMonth[D.months[i - 1]] : null;
    const rows = Object.entries(b.cats).sort((a, b2) => b2[1].total - a[1].total);
    let delta = '';
    if (prev && prev.total > 0) {
      const d = (b.total - prev.total) / prev.total * 100;
      delta = `<div class="delta"><b class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(1)}%</b> vs ${MN[+D.months[i - 1].slice(5) - 1]} (${money(prev.total)}) · ${b.count} expenses</div>`;
    } else delta = `<div class="delta">${b.count} expenses</div>`;
    const total = r2(b.total), whole = Math.floor(total), cents = Math.round((total - whole) * 100);
    return `
      <div class="top">${monthNav()}${meBtn()}</div>
      ${modeSeg()}
      <section class="hero">
        <div class="cap">Spent in ${MN[+m.slice(5) - 1]}</div>
        <div class="big num">$${whole.toLocaleString('en-US')}<small>.${pad(cents)}</small></div>
        ${delta}
      </section>
      ${budgetCard()}
      ${cashCard(b, 'Cash out vs own expenses', [m])}
      <section class="card">
        <h2>Where it went</h2>
        ${rows.length ? `<ul class="rows">${(S.allHome ? rows : rows.slice(0, 8)).map(([cid, v]) => {
          const c = cat(cid);
          return `<li><button class="crow" data-act="cat" data-cat="${esc(cid)}">
            <span class="ico" style="background:${tint(c.color, .16)}">${c.emoji}</span>
            <span style="min-width:0"><div class="name">${esc(c.name)}</div><div class="bar"><i style="width:${(v.total / rows[0][1].total * 100).toFixed(1)}%;background:${c.color}"></i></div></span>
            <span class="right"><div class="v num">${money(v.total)}</div><div class="pc num">${(v.total / b.total * 100).toFixed(1)}%</div></span>
          </button></li>`;
        }).join('')}</ul>${rows.length > 8 ? `<button class="morecats" data-act="more" data-v="allHome">${S.allHome ? 'Show fewer' : `Show all ${rows.length} categories`}</button>` : ''}` : `<div class="empty"><b>Nothing logged yet</b>Tap + to add the first expense of ${MN[+m.slice(5) - 1]}.</div>`}
      </section>
      ${balanceCard(b)}
      ${syncLine()}`;
  }

  function viewCompare() {
    const avail = D.months.filter((m) => D.byMonth[m].count);
    if (!S.cmp) S.cmp = avail.slice(-3);
    const ms = avail.filter((m) => S.cmp.includes(m));
    const sum = (k) => ms.reduce((s, m) => s + D.byMonth[m][k], 0);
    const cats = {};
    ms.forEach((m) => Object.entries(D.byMonth[m].cats).forEach(([cid, v]) => { cats[cid] = (cats[cid] || 0) + v.total; }));
    const order = Object.keys(cats).sort((a, b) => cats[b] - cats[a]);
    const last = ms[ms.length - 1], before = ms[ms.length - 2];
    const chg = (a, b) => (b ? (a - b >= 0 ? '+' : '−') + moneyAbs(Math.abs(a - b)) : '');
    const cell = (v, strong) => `<td class="num${strong ? ' strong' : ''}">${v ? money(v) : '·'}</td>`;
    const PK = {total: ['both', 'total'], paul_paid: ['Paul', 'paid'], paul_share: ['Paul', 'share'], grace_paid: ['Grace', 'paid'], grace_share: ['Grace', 'share']};
    const tap = (k, m, v) => `<td class="num tapcell${k === 'total' ? ' strong' : ''}" data-act="person" data-p="${PK[k][0]}" data-k="${PK[k][1]}" data-ms="${m}">${v ? money(v) : '·'}</td>`;
    const line = (label, k, cls) => `<tr class="${cls || ''}"><th scope="row">${label}</th>${ms.map((m) => tap(k, m, D.byMonth[m][k])).join('')}${before ? `<td class="num chg">${chg(D.byMonth[last][k], D.byMonth[before][k])}</td>` : ''}</tr>`;
    const combined = {grace_paid: sum('grace_paid'), paul_paid: sum('paul_paid'), grace_share: sum('grace_share'), paul_share: sum('paul_share')};
    return `
      <div class="top"><h1>Compare months</h1>${meBtn()}</div>
      ${modeSeg()}
      <div class="lbl" style="margin-top:0"><span>Pick the months to put side by side</span></div>
      <div class="chips">${avail.map((m) => `<button class="chip ${S.cmp.includes(m) ? 'on' : ''}" data-act="cmp" data-m="${m}">${mShort(m)} ${m.slice(2, 4)}</button>`).join('')}</div>
      ${ms.length ? `
      <section class="card">
        <h2>Spending, month by month</h2>
        <div class="legend"><span><i class="dot Grace"></i>Grace</span><span><i class="dot Paul"></i>Paul</span></div>
        ${trendChart(ms, 'open')}
      </section>
      <section class="card cmp">
        <h2>Side by side</h2>
        <div class="cmp-scroll"><table>
          <thead><tr><th></th>${ms.map((m) => `<th scope="col">${mShort(m)}</th>`).join('')}${before ? `<th scope="col">${mShort(last)} vs ${mShort(before)}</th>` : ''}</tr></thead>
          <tbody>
            ${line('Total spent', 'total', 'total')}
            <tr class="grp"><th colspan="${ms.length + 2}">Paul</th></tr>
            ${line('Cash out', 'paul_paid')}${line('Own expenses', 'paul_share')}
            <tr class="grp"><th colspan="${ms.length + 2}">Grace</th></tr>
            ${line('Cash out', 'grace_paid')}${line('Own expenses', 'grace_share')}
            <tr class="grp"><th colspan="${ms.length + 2}">Categories</th></tr>
            ${(S.allCmp ? order : order.slice(0, 10)).map((cid) => { const c = cat(cid); const v = (m) => (D.byMonth[m].cats[cid] || {}).total || 0;
              return `<tr class="crow-t" data-act="cat" data-cat="${esc(cid)}" data-ms="${ms.join(',')}"><th scope="row">${esc(c.name)}</th>${ms.map((m) => cell(v(m))).join('')}${before ? `<td class="num chg ${v(last) > v(before) ? 'up' : v(last) < v(before) ? 'down' : ''}">${chg(v(last), v(before))}</td>` : ''}</tr>`; }).join('')}
          </tbody></table></div>
        ${order.length > 10 ? `<button class="morecats" data-act="more" data-v="allCmp">${S.allCmp ? 'Show fewer' : `Show all ${order.length} categories`}</button>` : ''}
      </section>
      ${cashCard(combined, ms.length > 1 ? `Cash out vs own expenses · ${ms.length} months` : 'Cash out vs own expenses', ms)}`
      : '<div class="empty"><b>No months picked</b>Tap the months above to compare them.</div>'}
      ${balanceCard(null)}
      ${syncLine()}`;
  }

  function filteredExpenses() {
    const q = S.xq.trim().toLowerCase();
    return S.data.expenses.filter((e) => {
      if (S.xMonth === 'month' && !q && (e.month || e.date.slice(0, 7)) !== S.month) return false;
      if (S.xCat && e.category_id !== S.xCat) return false;
      if (S.xWho && e.paid_by !== S.xWho) return false;
      if (!matches(e, q)) return false;
      return true;
    }).sort((a, b) => (b.date + (b.created_at || '')).localeCompare(a.date + (a.created_at || '')));
  }

  function xrow(e) {
    const c = cat(e.category_id), pay = e.type === 'payment';
    const split = pay ? 'settle-up' : e.grace_share && e.paul_share ? (Math.abs(e.grace_share - e.paul_share) < .01 ? '50/50' : `G ${money(e.grace_share)} · P ${money(e.paul_share)}`) : (e.paul_share ? 'Paul’s only' : 'Grace’s only');
    return `<button class="xrow ${pay ? 'payment' : ''}" data-act="${pay ? 'editpay' : 'edit'}" data-id="${esc(e.id)}">
      <span class="ico" style="background:${pay ? '' : tint(c.color, .16)}">${pay ? '🤝' : c.emoji}</span>
      <span style="min-width:0"><div class="t">${esc(e.title)}</div><div class="m"><span class="dot ${esc(e.paid_by)}"></span><span>${esc(e.paid_by)} · ${pay ? 'Payment' : catLabel(e)}</span></div></span>
      <span><div class="a num">${money(e.amount)}</div><div class="s">${split}</div></span></button>`;
  }

  function viewList() {
    const list = filteredExpenses();
    const groups = {};
    list.forEach((e) => { (groups[e.date] = groups[e.date] || []).push(e); });
    const total = list.filter((e) => e.type !== 'payment').reduce((s, e) => s + e.amount, 0);
    const usedCats = activeCats().filter((c) => D.usage[c.id]);
    return `
      <div class="top"><h1>Expenses</h1>${meBtn()}</div>
      <label class="search">${I.search}<input type="search" placeholder="Search expenses" value="${esc(S.xq)}" data-input="xq" aria-label="Search expenses"></label>
      ${S.xq.trim() ? '<div class="hint">Searching every month</div>' + catMatches(S.xq.trim().toLowerCase()) : ''}
      <div class="chips">
        <button class="chip ${S.xMonth === 'month' && !S.xq.trim() ? 'on' : ''}" data-act="xmonth" data-v="month">${mShort(S.month)} ${S.month.slice(0, 4)}</button>
        <button class="chip ${S.xMonth === 'all' || S.xq.trim() ? 'on' : ''}" data-act="xmonth" data-v="all">All time</button>
        ${['Paul', 'Grace'].map((p) => `<button class="chip ${S.xWho === p ? 'on' : ''}" data-act="xwho" data-v="${p}" aria-label="Paid by ${p}"><span class="dot ${p}"></span>${p}</button>`).join('')}
      </div>
      <select class="pick ${S.xCat ? 'on' : ''}" data-input="xcat" aria-label="Category"><option value="">All categories</option>${usedCats.map((c) => `<option value="${esc(c.id)}" ${S.xCat === c.id ? 'selected' : ''}>${c.emoji} ${esc(c.name)}</option>`).join('')}</select>
      <div class="day"><span>${list.length} items · <span class="num">${money(total)}</span></span>${S.picking ? `<button class="linkbtn" data-act="pickall">Select all ${list.filter((e) => e.type !== 'payment').length}</button>` : '<button class="linkbtn" data-act="pickstart">Select</button>'}</div>
      ${list.length ? Object.entries(groups).map(([d, es]) => `<div class="day"><span>${dayLabel(d)}</span><span class="num">${money(es.filter((e) => e.type !== 'payment').reduce((s, e) => s + e.amount, 0))}</span></div><div class="group">${es.map((e) => S.picking ? (e.type === 'payment' ? '' : pickRow(e, S.picked.has(e.id))) : xrow(e)).join('')}</div>`).join('')
        : '<div class="empty"><b>No expenses match</b>Change the filters above, or tap + to add one.</div>'}
      ${S.picking ? dockHtml(S.picked) : ''}`;
  }

  // ---------- charts ----------
  const labelSize = (n) => (n > 5 ? '--fs:9.8px' : '');
  function trendChart(months, mode) {
    const W = Math.max(340, months.length * 57), H = 190, top = 22, bot = 24, left = 2;
    const max = Math.max(1, ...months.map((m) => D.byMonth[m].total));
    const bw = (W - left * 2) / months.length;
    const y = (v) => H - bot - (v / max) * (H - top - bot);
    return `<div class="chartbox"><svg class="chart" style="width:${W / 3.4}%;${labelSize(months.length)}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly spending split by person">
      ${months.map((m, i) => {
        const b = D.byMonth[m], x = left + i * bw + bw * 0.18, w = bw * 0.64, sel = mode === 'open' || m === S.month;
        const yg = y(b.grace_share), yt = y(b.total);
        return `<g class="hit" data-act="${mode === 'open' ? 'openmonth' : 'setmonth'}" data-m="${m}" opacity="${sel ? 1 : .55}">
          <rect x="${left + i * bw}" y="0" width="${bw}" height="${H}" fill="transparent"/>
          <rect x="${x}" y="${yg}" width="${w}" height="${H - bot - yg}" rx="3" fill="var(--grace)"/>
          <rect x="${x}" y="${yt}" width="${w}" height="${Math.max(0, yg - yt - 1.5)}" rx="3" fill="var(--paul)"/>
          <text x="${x + w / 2}" y="${yt - 6}" text-anchor="middle" class="${sel ? 'val' : ''}">${b.total ? moneyAbs(b.total) : ''}</text>
          <text x="${x + w / 2}" y="${H - 7}" text-anchor="middle" class="${sel ? 'val' : ''}">${mShort(m)}</text></g>`;
      }).join('')}</svg></div>`;
  }

  function balanceChart(months) {
    const W = 340, H = 150, top = 20, bot = 24, l = 30, r = 30;
    const vals = months.map((m) => D.running[m]);
    const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals, 1);
    const x = (i) => months.length === 1 ? W / 2 : l + i * (W - l - r) / (months.length - 1);
    const y = (v) => top + (hi - v) / (hi - lo || 1) * (H - top - bot);
    const pts = vals.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    return `<svg class="chart" style="${labelSize(months.length)}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Running balance between Grace and Paul">
      <line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line)" stroke-dasharray="3 4"/>
      <polyline points="${pts}" fill="none" stroke="var(--saffron)" stroke-width="2.5" stroke-linejoin="round"/>
      ${vals.map((v, i) => `<g class="hit" data-act="setmonth" data-m="${months[i]}"><circle cx="${x(i)}" cy="${y(v)}" r="${months[i] === S.month ? 6 : 4}" fill="var(--saffron)" stroke="var(--surface)" stroke-width="2"/>
        <text x="${x(i)}" y="${y(v) + (v < 0 || (i < vals.length - 1 && y(v) - y(vals[i + 1]) > Math.max(14, i ? y(vals[i - 1]) - y(v) : 0)) ? 18 : -10)}" text-anchor="middle" class="${months[i] === S.month ? 'val' : ''}">${v < 0 ? '−' : ''}${moneyAbs(v)}</text>
        <text x="${x(i)}" y="${H - 6}" text-anchor="middle">${mShort(months[i])}</text></g>`).join('')}
    </svg>`;
  }

  function viewInsights() {
    const months = D.months.filter((m) => D.byMonth[m].count || m === S.month).slice(-6);
    const full = D.months.filter((m) => D.byMonth[m].count);
    const totalAll = full.reduce((s, m) => s + D.byMonth[m].total, 0);
    const avg = full.length ? totalAll / full.length : 0;
    // category matrix
    const catTotals = {};
    full.forEach((m) => Object.entries(D.byMonth[m].cats).forEach(([cid, v]) => { catTotals[cid] = (catTotals[cid] || 0) + v.total; }));
    const catAvg = (cid) => catTotals[cid] / (full.length || 1);
    const order = Object.keys(catTotals).sort((a, b) => catAvg(b) - catAvg(a)); // highest monthly average first
    const maxCell = Math.max(1, ...order.flatMap((cid) => months.map((m) => (D.byMonth[m].cats[cid] || {}).total || 0)));
    // top places
    const places = {};
    S.data.expenses.filter((e) => e.type !== 'payment' && (e.month || e.date.slice(0, 7)) === S.month).forEach((e) => {
      const k = e.title.trim().toLowerCase();
      (places[k] = places[k] || {title: e.title.trim(), total: 0, n: 0, cid: e.category_id}).total += e.amount; places[k].n++;
    });
    const topPlaces = Object.values(places).filter((p) => p.n > 1).sort((a, b) => b.total - a.total).slice(0, 5);
    const b = D.byMonth[S.month];
    const big = S.data.expenses.filter((e) => e.type !== 'payment' && (e.month || e.date.slice(0, 7)) === S.month).sort((a, c) => c.amount - a.amount).slice(0, 5);
    const bigSum = big.reduce((s, e) => s + e.amount, 0);
    const view = S.itab || 'trends', mName = MN[+S.month.slice(5) - 1];
    const seg = `<div class="seg" style="margin-bottom:18px" role="tablist">${[['trends', 'Trends'], ['cats', 'Categories'], ['month', 'Month']].map(([v, t]) => `<button role="tab" aria-selected="${view === v}" data-act="itab" data-v="${v}" class="${view === v ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    const top = (left) => `<div class="top">${left}${meBtn()}</div>${seg}`;

    if (view === 'cats') {
      const TOP = 10, shown = S.allCats ? order : order.slice(0, TOP);
      return `${top('<h1>Insights</h1>')}
      <section class="card">
        <h2>Categories over time</h2>
        <p class="sub">Highest monthly average first. Tap an amount to see its expenses.</p>
        <div class="heat"><table><thead><tr><th class="cat"></th><th class="avg">Average</th>${months.map((m) => `<th>${mShort(m)}</th>`).join('')}</tr></thead><tbody>
          ${shown.map((cid) => `<tr><td class="cat"><span>${esc(cat(cid).name)}</span></td><td class="avg num">${moneyAbs(catAvg(cid))}</td>${months.map((m) => {
            const v = (D.byMonth[m].cats[cid] || {}).total || 0, f = Math.sqrt(v / maxCell);
            return v ? `<td class="cell num" data-act="cat" data-cat="${esc(cid)}" data-m="${m}" style="--f:${Math.round(6 + 56 * f)}%">${moneyAbs(v)}</td>` : '<td class="none">–</td>';
          }).join('')}</tr>`).join('')}
        </tbody></table></div>
        ${order.length > TOP ? `<button class="morecats" data-act="allcats">${S.allCats ? 'Show the top ' + TOP : `Show all ${order.length} categories`}</button>` : ''}
      </section>`;
    }

    if (view === 'month') return `${top(monthNav())}
      <section class="card">
        <h2>Biggest expenses</h2>
        <p class="sub">${big.length ? `These ${big.length} make up ${(bigSum / b.total * 100).toFixed(1)}% of ${mName}.` : `Nothing logged in ${mName} yet.`}</p>
        <div class="flat">${big.map(xrow).join('')}</div>
      </section>
      ${topPlaces.length ? `<section class="card">
        <h2>Repeat spending</h2>
        <p class="sub">Names that came up more than once, added up.</p>
        <ul class="plain">${topPlaces.map((p) => `<li><span>${esc(p.title)}<small>${p.n} times</small></span><b class="num">${money(p.total)}</b></li>`).join('')}</ul>
      </section>` : ''}`;

    const bd = budgetData(S.month), diff = avg ? (b.total - avg) / avg * 100 : 0;
    return `${top('<h1>Insights</h1>')}
      <section class="card">
        <h2>Monthly spend</h2>
        <div class="figs"><div><b class="num">${money(b.total)}</b><span>${mName}${avg ? `, <i style="color:var(${diff > 0 ? '--bad' : '--good'})">${Math.abs(diff).toFixed(1)}% ${diff > 0 ? 'above' : 'below'} average</i>` : ''}</span></div>
          <div><b class="num">${money(avg)}</b><span>Average month</span></div></div>
        ${trendChart(months)}
        <div class="legend" style="margin:8px 0 0"><span><i class="dot Grace"></i>Grace’s share</span><span><i class="dot Paul"></i>Paul’s share</span></div>
      </section>
      ${bd.total ? `<section class="card"><button class="bcard" data-act="budget">
        <h2>Budget <span class="chev">${I.right}</span></h2>
        <div class="bline num"><b>${money(bd.spent)}</b> of ${money(bd.total)}</div>${meter(bd.spent, bd.total)}
        <div class="bnote num">${budgetLeft(S.month, bd)}</div></button></section>` : budgetCard()}
      <section class="card">
        <h2>Running balance</h2>
        <p class="sub">${owesText(D.balance)}${Math.abs(D.balance) >= .005 ? ' ' + money(Math.abs(D.balance)) : ''} today.</p>
        ${balanceChart(D.months.filter((m) => D.byMonth[m].count || D.byMonth[m].payments || m === S.month).slice(-6))}
      </section>`;
  }

  function viewSettings() {
    const cats = activeCats();
    return `
      <div class="top"><h1>Settings</h1>${meBtn()}</div>
      <div class="section-t">This phone belongs to</div>
      <div class="whoami">${['Paul', 'Grace'].map((p) => `<button class="${S.me === p ? 'on' : ''}" data-act="setme" data-v="${p}"><span class="me ${p}">${p[0]}</span>${p}</button>`).join('')}</div>
      <div class="section-t">Budget and categories</div>
      <div class="list">
        <button data-act="editbudget"><span class="grow">Monthly budget</span><span class="num chev">${money(cats.reduce((s, c) => s + (+c.budget || 0), 0))}</span><span class="chev">${I.right}</span></button>
        <button data-act="more" data-v="showCats" aria-expanded="${!!S.showCats}"><span class="grow">Categories${S.showCats ? '<small>Tap one to rename or delete it</small>' : ''}</span><span class="chev">${S.showCats ? 'Hide' : cats.length}</span></button>
        ${!S.showCats ? '' : cats.map((c) => `<button data-act="editcat" data-id="${c.id}"><span class="ico" style="background:${tint(c.color, .16)}">${c.emoji}</span><span class="grow">${esc(c.name)}<small>${D.usage[c.id] || 0} expenses</small></span><span class="chev">${I.right}</span></button>`).join('')}
        <button data-act="newcat"><span class="grow">Add a category</span><span class="chev">＋</span></button>
        ${S.data.rules.map((r) => { const c = cat(r.category_id); return `<div><span class="ico" style="background:${tint(c.color, .16)}">${c.emoji}</span><span class="grow">“${esc(r.match)}” → ${esc(c.name)}</span><button class="btn ghost" data-act="applyrule" data-id="${r.id}">Apply</button><button class="x" data-act="delrule" data-id="${r.id}" aria-label="Delete rule">${I.x}</button></div>`; }).join('')}
        <button data-act="newrule"><span class="grow">Add a sorting rule<small>e.g. anything named “Spinneys” goes to Groceries</small></span><span class="chev">＋</span></button>
      </div>
      <div class="section-t">Data</div>
      <div class="list">
        <button data-act="export"><span class="grow">Download all expenses<small>Opens in Excel or Google Sheets</small></span></button>
        <button data-act="changepin"><span class="grow">Change PIN</span><span class="chev">${I.right}</span></button>
        <button data-act="refresh"><span class="grow">Refresh now</span></button>
        <button data-act="logout"><span class="grow" style="color:var(--bad)">Sign out of this phone</span></button>
      </div>
      <div class="sync">Version 12 · ${S.data.expenses.length} records · ${CFG.api === 'mock' ? 'test mode' : 'synced with your Google Sheet'}</div>`;
  }

  function renderLogin() {
    const nav = $('.nav'); if (nav) nav.remove();
    app().innerHTML = `
      <div class="login">
        ${I.house}
        <h1>Our lovely house</h1>
        <p>Shared expenses for Grace and Paul. Enter the PIN from your Google Sheet’s Settings tab.</p>
        <input class="pin num" id="pin" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="••••••" value="${esc(S.pin)}" aria-label="PIN">
        <div class="section-t" style="margin:4px">Who’s using this phone?</div>
        <div class="whoami">${['Paul', 'Grace'].map((p) => `<button class="${S.me === p ? 'on' : ''}" data-act="pickme" data-v="${p}"><span class="me ${p}">${p[0]}</span>${p}</button>`).join('')}</div>
        <button class="btn wide" data-act="login">Open the house book</button>
        <div class="err" id="err"></div>
      </div>`;
  }

  // ---------------- sheets ----------------
  // Opening a panel from another panel remembers the first one (and where you were in it),
  // so Back returns there. Opening from a screen remembers the screen's scroll position.
  function openSheet(html, onMount) {
    const cur = $('.sheet');
    if (!S.reopening) {
      if (!cur) { S.mainY = window.scrollY; S.stack = []; history.pushState({tab: S.tab, sheet: 1}, ''); }
      else if (cur._snap) { S.stack.push({snap: cur._snap(), y: cur.scrollTop}); history.pushState({tab: S.tab, sheet: 1, depth: S.stack.length}, ''); }
    }
    removeSheet();
    const scrim = document.createElement('div'); scrim.className = 'scrim'; scrim.dataset.act = 'close';
    const sh = document.createElement('div'); sh.className = 'sheet'; sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true');
    sh.innerHTML = '<div class="grab"></div>' + html;
    document.body.append(scrim, sh);
    if (S.reopening) { scrim.classList.add('open'); sh.classList.add('open'); }
    else requestAnimationFrame(() => { scrim.classList.add('open'); sh.classList.add('open'); });
    document.body.style.overflow = 'hidden';
    dragToClose(sh);
    if (onMount) onMount(sh);
    return sh;
  }
  function removeSheet() { document.querySelectorAll('.sheet, .scrim').forEach((x) => x.remove()); document.body.style.overflow = ''; }
  // Closing goes through history, so the phone's back button and back swipe close sheets too
  function closeSheet() {
    if (!$('.sheet')) return;
    if (history.state && history.state.sheet) history.back(); else animateClose();
  }
  function animateClose() {
    const sh = $('.sheet'), sc = $('.scrim');
    if (!sh) return;
    S.stack = [];
    document.body.style.overflow = '';
    window.scrollTo(0, S.mainY);
    sh.style.transform = ''; sh.classList.remove('open'); sc && sc.classList.remove('open');
    setTimeout(() => { sh.remove(); sc && sc.remove(); }, 260);
  }
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  window.addEventListener('popstate', (ev) => {
    if ($('.sheet')) {
      if (S.stack.length) { // back to the previous panel, same place
        const it = S.stack.pop();
        S.reopening = true; removeSheet(); const sh = it.snap(it.after); S.reopening = false;
        document.body.style.overflow = 'hidden';
        if (sh) requestAnimationFrame(() => { sh.scrollTop = it.y; });
      } else animateClose();
      return;
    }
    const t = (ev.state && ev.state.tab) || 'home';
    if (t !== S.tab) { S.tab = t; S.picking = false; S.picked = new Set(); render(); }
    window.scrollTo(0, (ev.state && ev.state.y) || 0);
  });
  // Pull a sheet down (from its top) or swipe it to the right to close it
  function dragToClose(sh) {
    let x0 = 0, y0 = 0, mode = null;
    sh.addEventListener('touchstart', (e) => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; mode = null; }, {passive: true});
    sh.addEventListener('touchmove', (e) => {
      const t = e.touches[0], dx = t.clientX - x0, dy = t.clientY - y0;
      if (!mode) {
        if (dy > 8 && Math.abs(dy) > Math.abs(dx) && sh.scrollTop <= 0 && !e.target.closest('.chips, .heat, .cmp-scroll')) mode = 'down';
        else if (dx > 8 && Math.abs(dx) > Math.abs(dy) * 1.5 && !e.target.closest('.chips, .heat, .cmp-scroll, input')) mode = 'right';
        else if (Math.abs(dx) > 8 || Math.abs(dy) > 8) mode = 'none';
      }
      if (mode === 'down') { sh.style.transition = 'none'; sh.style.transform = `translateY(${Math.max(0, dy)}px)`; }
      if (mode === 'right') { sh.style.transition = 'none'; sh.style.transform = `translateX(${Math.max(0, dx)}px)`; }
    }, {passive: true});
    sh.addEventListener('touchend', (e) => {
      const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
      sh.style.transition = '';
      if ((mode === 'down' && dy > 90) || (mode === 'right' && dx > 90)) closeSheet();
      else sh.style.transform = '';
      mode = null;
    }, {passive: true});
  }
  const head = (t) => `<div class="sheet-head"><h2>${t}</h2><button class="x" data-act="close" aria-label="Close">${I.x}</button></div>`;

  // Add / edit expense
  function expenseForm(e, preset) {
    const isNew = !e;
    const f = e ? {...e} : {amount: '', title: '', category_id: '', paid_by: S.me, date: todayISO(), split: 'equal', grace_share: 0, paul_share: 0, note: '', sub: '', ...(preset || {})};
    if (preset && preset.category_id) f.touchedCat = true;
    if (e) f.split = !e.grace_share ? 'Paul' : !e.paul_share ? 'Grace' : Math.abs(e.grace_share - e.paul_share) < .011 ? 'equal' : 'custom';
    const cats = activeCats();
    const sh = openSheet(`${head(isNew ? 'New expense' : 'Edit expense')}
      <div class="amount"><span>$</span><input id="f-amount" inputmode="decimal" placeholder="0" value="${f.amount === '' ? '' : f.amount}" aria-label="Amount"></div>
      <div class="field"><label for="f-title">What was it?</label><input id="f-title" placeholder="e.g. Spinneys, Fuel, Generator" value="${esc(f.title)}" autocomplete="off"></div>
      <div class="sugg" id="f-sugg"></div>
      <div class="lbl"><span>Category</span></div>
      ${catSearchBox('f')}
      <div class="catgrid more-hidden" id="f-cats">${cats.map((c, i) => `<button type="button" data-cat="${c.id}" data-name="${esc(c.name.toLowerCase())}" class="${f.category_id === c.id ? 'on' : ''} ${i >= 8 && f.category_id !== c.id ? 'extra' : ''}"><span class="e">${c.emoji}</span><span>${esc(c.name)}</span></button>`).join('')}</div>
      ${cats.length > 8 ? `<button type="button" class="morecats" id="f-more">Show all ${cats.length} categories</button>` : ''}
      <div id="f-subwrap" ${f.category_id ? '' : 'hidden'}><div class="lbl"><span>Subcategory <small>(optional)</small></span></div>
      <div class="field"><input id="f-sub" placeholder="e.g. Zanzibar, Kids’ restaurants" value="${esc(f.sub || '')}" autocomplete="off" aria-label="Subcategory"></div>
      <div class="sugg" id="f-subs"></div></div>
      <div class="lbl"><span>Who paid?</span></div>
      <div class="seg" id="f-payer">${['Paul', 'Grace'].map((p) => `<button type="button" data-v="${p}" class="${p} ${f.paid_by === p ? 'on' : ''}">${p}</button>`).join('')}</div>
      <div class="lbl"><span>Whose expense is it?</span><span id="f-splitinfo" class="num"></span></div>
      <div class="seg" id="f-split">
        <button type="button" data-v="equal" class="${f.split === 'equal' ? 'on' : ''}">50/50</button>
        <button type="button" data-v="Paul" class="Paul ${f.split === 'Paul' ? 'on' : ''}">Paul’s</button>
        <button type="button" data-v="Grace" class="Grace ${f.split === 'Grace' ? 'on' : ''}">Grace’s</button>
        <button type="button" data-v="custom" class="${f.split === 'custom' ? 'on' : ''}">Custom</button>
      </div>
      <div class="custom" id="f-custom" ${f.split === 'custom' ? '' : 'hidden'}>
        <div class="field"><label>Grace’s part</label><input id="f-gs" inputmode="decimal" value="${f.split === 'custom' ? f.grace_share : ''}"></div>
        <div class="field"><label>Paul’s part</label><input id="f-ps" inputmode="decimal" value="${f.split === 'custom' ? f.paul_share : ''}"></div>
      </div>
      <div class="row2" style="margin-top:12px">
        <div class="field"><label for="f-date">Date</label><input id="f-date" type="date" value="${f.date}"></div>
        <div class="field"><label for="f-note">Note</label><input id="f-note" value="${esc(f.note)}" placeholder="Optional"></div>
      </div>
      <div class="lbl"><span>What kind of expense?</span></div>
      <div class="seg" id="f-kind">${KINDS.map(([v, t]) => `<button type="button" data-v="${v}" class="${kindOf(f) === v ? 'on' : ''}">${t}</button>`).join('')}</div>
      <p class="kindnote" id="f-kindnote">${KIND_NOTE[kindOf(f)]}</p>
      <div class="err" id="f-err"></div>
      <div class="actions">${isNew ? '' : '<button class="btn danger" data-act="delexp">Delete</button>'}<button class="btn" id="f-save">${isNew ? 'Add expense' : 'Save changes'}</button></div>`);

    const amt = $('#f-amount', sh), title = $('#f-title', sh);
    const setSeg = (id, v) => sh.querySelectorAll(`#${id} button`).forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    const showSubs = () => {
      $('#f-subwrap', sh).hidden = !f.category_id;
      const box = $('#f-subs', sh), cur = $('#f-sub', sh).value.trim().toLowerCase();
      const subs = f.category_id ? subsOf(f.category_id).filter((s) => s.sub.toLowerCase() !== cur && (!cur || s.sub.toLowerCase().includes(cur))) : [];
      box.innerHTML = subs.slice(0, 8).map((s) => `<button type="button" data-sub="${esc(s.sub)}">${esc(s.sub)}</button>`).join('');
    };
    const pickCat = (id) => { f.category_id = id; sh.querySelectorAll('#f-cats button').forEach((b) => { b.classList.toggle('on', b.dataset.cat === id); if (b.dataset.cat === id) b.classList.remove('extra'); }); showSubs(); };
    wireCatSearch(sh, 'f', (cid, sub) => { f.touchedCat = true; pickCat(cid); if (sub !== undefined) $('#f-sub', sh).value = sub; showSubs(); });
    $('#f-subs', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { $('#f-sub', sh).value = b.dataset.sub; showSubs(); } });
    $('#f-sub', sh).addEventListener('input', showSubs);
    const more = $('#f-more', sh);
    if (more) more.addEventListener('click', () => { $('#f-cats', sh).classList.remove('more-hidden'); more.remove(); });
    const sizeAmt = () => { amt.style.width = Math.max(1, amt.value.length || 1) + 0.6 + 'ch'; };
    amt.addEventListener('input', sizeAmt); sizeAmt();
    const info = () => {
      const a = r2(amt.value.replace(',', '.'));
      let t = '';
      if (f.split === 'equal' && a) t = money(a / 2) + ' each';
      if (f.split === 'custom') {
        const g = r2($('#f-gs', sh).value.replace(',', '.')), p = r2($('#f-ps', sh).value.replace(',', '.'));
        t = Math.abs(g + p - a) < .011 ? '' : 'Parts add to ' + money(g + p);
      }
      $('#f-splitinfo', sh).textContent = t;
    };
    // suggestions from history and rules
    // For each name used before: the category and split used most often.
    const history = {};
    const tally = {};
    S.data.expenses.filter((x) => x.type !== 'payment').forEach((x) => {
      const k = x.title.trim().toLowerCase();
      const sp = !x.grace_share ? 'Paul' : !x.paul_share ? 'Grace' : 'equal';
      const t = tally[k] || (tally[k] = {title: x.title.trim(), date: x.date, n: 0, cats: {}, splits: {}, subs: {}});
      t.n++; if (x.sub) t.subs[x.sub] = (t.subs[x.sub] || 0) + 1; t.cats[x.category_id] = (t.cats[x.category_id] || 0) + 1; t.splits[sp] = (t.splits[sp] || 0) + 1;
      if (x.date > t.date) t.date = x.date;
    });
    const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0][0];
    Object.entries(tally).forEach(([k, t]) => { history[k] = {title: t.title, date: t.date, n: t.n, category_id: top(t.cats), split: top(t.splits), sub: Object.keys(t.subs).length ? top(t.subs) : ''}; });
    const suggest = () => {
      const q = title.value.trim().toLowerCase();
      const box = $('#f-sugg', sh);
      if (!q || !isNew) { box.innerHTML = ''; }
      else {
        const hits = Object.values(history).filter((x) => x.title.toLowerCase().includes(q) && x.title.toLowerCase() !== q).sort((a, b) => b.n - a.n || b.date.localeCompare(a.date)).slice(0, 4);
        box.innerHTML = hits.map((x) => `<button type="button" data-t="${esc(x.title)}">${cat(x.category_id).emoji} ${esc(x.title)}</button>`).join('');
      }
      if (!q) return;
      const rule = S.data.rules.find((r) => q.includes(r.match.toLowerCase()));
      if (rule && !f.touchedCat) pickCat(rule.category_id);
      else if (history[q] && !f.touchedCat) pickCat(history[q].category_id);
    };
    const applyHistory = (t) => {
      const x = history[t.toLowerCase()];
      title.value = t;
      if (x) {
        pickCat(x.category_id);
        f.split = x.split;
        if (x.sub && !$('#f-sub', sh).value) { $('#f-sub', sh).value = x.sub; showSubs(); }
        setSeg('f-split', f.split); $('#f-custom', sh).hidden = true;
      }
      $('#f-sugg', sh).innerHTML = ''; info();
    };
    title.addEventListener('input', suggest);
    $('#f-sugg', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) applyHistory(b.dataset.t); });
    $('#f-cats', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { f.touchedCat = true; pickCat(b.dataset.cat); } });
    $('#f-payer', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { f.paid_by = b.dataset.v; setSeg('f-payer', f.paid_by); } });
    $('#f-split', sh).addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b) return;
      f.split = b.dataset.v; setSeg('f-split', f.split); $('#f-custom', sh).hidden = f.split !== 'custom';
      if (f.split === 'custom' && !$('#f-gs', sh).value) { const a = r2(amt.value); $('#f-gs', sh).value = r2(a / 2); $('#f-ps', sh).value = r2(a - r2(a / 2)); }
      info();
    });
    $('#f-gs', sh).addEventListener('input', () => { const a = r2(amt.value.replace(',', '.')); $('#f-ps', sh).value = r2(a - r2($('#f-gs', sh).value.replace(',', '.'))); info(); });
    $('#f-ps', sh).addEventListener('input', info);
    amt.addEventListener('input', info);
    let kind = kindOf(f);
    $('#f-kind', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { kind = b.dataset.v; setSeg('f-kind', kind); $('#f-kindnote', sh).textContent = KIND_NOTE[kind]; } });
    info(); showSubs();
    if (isNew) setTimeout(() => amt.focus(), 300);

    $('#f-save', sh).addEventListener('click', async () => {
      const a = r2(amt.value.replace(',', '.'));
      const err = (m) => { $('#f-err', sh).textContent = m; };
      if (!(a > 0)) return err('Enter an amount above zero.');
      if (!title.value.trim()) return err('Give the expense a name.');
      if (!f.category_id) return err('Pick a category.');
      let gs, ps;
      if (f.split === 'equal') { gs = r2(a / 2); ps = r2(a - gs); }
      else if (f.split === 'Paul') { gs = 0; ps = a; }
      else if (f.split === 'Grace') { gs = a; ps = 0; }
      else { gs = r2($('#f-gs', sh).value.replace(',', '.')); ps = r2($('#f-ps', sh).value.replace(',', '.')); if (Math.abs(gs + ps - a) > .011) return err('Grace’s and Paul’s parts must add up to ' + money(a) + '.'); }
      const payload = {amount: a, title: title.value.trim(), category_id: f.category_id, paid_by: f.paid_by, grace_share: gs, paul_share: ps, date: $('#f-date', sh).value || todayISO(), note: $('#f-note', sh).value.trim(), sub: $('#f-sub', sh).value.trim(), oneoff: kindValue[kind]};
      if (!isNew) payload.id = e.id;
      const btn = $('#f-save', sh); btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
      try {
        await mutate(isNew ? 'addExpense' : 'updateExpense', payload);
        S.month = payload.date.slice(0, 7);
        closeSheet(); toast(isNew ? 'Expense added' : 'Changes saved'); render();
      } catch (x) { btn.disabled = false; btn.textContent = isNew ? 'Add expense' : 'Save changes'; err(x.message); }
    });
    sh.dataset.id = e ? e.id : '';
  }

  function settleSheet(existing) {
    const bal = D.balance;
    const from = existing ? existing.paid_by : bal > 0 ? 'Grace' : 'Paul';
    const sh = openSheet(`${head(existing ? 'Payment' : 'Settle up')}
      ${existing ? `<p class="sub">${esc(existing.paid_by)} paid ${esc(other(existing.paid_by))} ${money(existing.amount)} on ${dayLabel(existing.date)}.</p>
        <div class="actions"><button class="btn danger" data-act="delexp">Delete payment</button><button class="btn ghost" data-act="close">Keep</button></div>`
      : `<p style="color:var(--muted);margin:0 0 14px">${owesText(bal)} <b class="num" style="color:var(--ink)">${money(Math.abs(bal))}</b>. Record a payment when money changes hands; it brings the balance down without counting as spending.</p>
      <div class="lbl"><span>Who is paying?</span></div>
      <div class="seg" id="s-from">${['Grace', 'Paul'].map((p) => `<button type="button" data-v="${p}" class="${p} ${from === p ? 'on' : ''}">${p} pays ${other(p)}</button>`).join('')}</div>
      <div class="amount"><span>$</span><input id="s-amt" inputmode="decimal" value="${r2(Math.abs(bal))}" aria-label="Amount"></div>
      <div class="field"><label for="s-date">Date</label><input id="s-date" type="date" value="${todayISO()}"></div>
      <div class="err" id="s-err"></div>
      <div class="actions"><button class="btn" id="s-save">Record payment</button></div>`}`);
    if (existing) { sh.dataset.id = existing.id; return; }
    let who = from;
    $('#s-from', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { who = b.dataset.v; sh.querySelectorAll('#s-from button').forEach((x) => x.classList.toggle('on', x === b)); } });
    $('#s-save', sh).addEventListener('click', async () => {
      const a = r2($('#s-amt', sh).value.replace(',', '.'));
      if (!(a > 0)) { $('#s-err', sh).textContent = 'Enter an amount above zero.'; return; }
      try { await mutate('addPayment', {from: who, to: other(who), amount: a, date: $('#s-date', sh).value || todayISO()}); closeSheet(); toast('Payment recorded'); render(); }
      catch (x) { $('#s-err', sh).textContent = x.message; }
    });
  }

  function categorySheet(cid, month, sel, initSub, opts) {
    const c = cat(cid);
    opts = opts || {};
    let scope = opts.scope || (sel ? 'sel' : month || S.month);
    const inScope = (m) => scope === 'all' || (scope === 'sel' ? sel.includes(m) : m === scope);
    // Months offered: the compared months, or every month with expenses (newest last)
    const ms = sel ? sel.slice().sort() : D.months.filter((m) => D.byMonth[m].count);
    let subF = initSub === undefined ? null : initSub, picking = !!opts.picking; const picked = new Set();
    if (opts.afterGroup) { // show what is still without a subcategory, if anything
      const left = S.data.expenses.some((e) => e.category_id === cid && e.type !== 'payment' && !e.sub && inScope(e.month || e.date.slice(0, 7)));
      subF = left ? '' : null;
    }
    const draw = (sh) => {
      const all = S.data.expenses.filter((e) => e.category_id === cid && e.type !== 'payment' && inScope(e.month || e.date.slice(0, 7))).sort((a, b) => b.date.localeCompare(a.date));
      const subT = {};
      all.forEach((e) => { const k = e.sub || ''; subT[k] = (subT[k] || 0) + e.amount; });
      const subRows = Object.entries(subT).sort((a, b) => (a[0] === '') - (b[0] === '') || b[1] - a[1]);
      const hasSubs = subRows.some(([k]) => k);
      const es = subF === null ? all : all.filter((e) => (e.sub || '') === subF);
      const tot = es.reduce((s, e) => s + e.amount, 0), g = es.reduce((s, e) => s + e.grace_share, 0), p = es.reduce((s, e) => s + e.paul_share, 0);
      const chartMs = ms.slice(-6);
      const mx = Math.max(1, ...chartMs.map((m) => (D.byMonth[m].cats[cid] || {}).total || 0));
      const label = scope === 'all' ? 'All time' : scope === 'sel' ? (sel.length > 1 ? mShort(sel[0]) + '–' + mShort(sel[sel.length - 1]) : mLong(sel[0])) : mLong(scope);
      const chip = (val, text) => `<button class="chip ${scope === val ? 'on' : ''}" data-scope="${val}">${text}</button>`;
      $('#c-body', sh).innerHTML = `
        <div class="chips">
          ${sel && sel.length > 1 ? chip('sel', mShort(sel[0]) + '–' + mShort(sel[sel.length - 1])) : ''}
          ${ms.slice().reverse().map((m) => chip(m, mShort(m) + ' ' + m.slice(2, 4))).join('')}
          ${chip('all', 'All time')}
        </div>
        <div class="hero" style="margin:4px 2px 12px"><div class="cap">${label}</div><div class="big num" style="font-size:40px">${money(tot)}</div><div class="delta num">${es.length} expense${es.length === 1 ? '' : 's'} · Grace ${money(g)} · Paul ${money(p)}</div></div>
        <svg class="chart" viewBox="0 0 340 90" role="img" aria-label="${esc(c.name)} by month; tap a month to see it">${chartMs.map((m, i) => {
          const v = (D.byMonth[m].cats[cid] || {}).total || 0, bw = 340 / chartMs.length, h = v / mx * 54;
          return `<g class="hit" data-scope="${m}"><rect x="${i * bw}" y="0" width="${bw}" height="90" fill="transparent"/><rect x="${i * bw + bw * .2}" y="${68 - h}" width="${bw * .6}" height="${Math.max(h, 1)}" rx="3" fill="${c.color}" opacity="${inScope(m) ? 1 : .35}"/><text x="${i * bw + bw / 2}" y="${63 - h}" text-anchor="middle" class="${m === scope ? 'val' : ''}">${v ? moneyAbs(v) : ''}</text><text x="${i * bw + bw / 2}" y="85" text-anchor="middle" class="${m === scope ? 'val' : ''}">${mShort(m)}</text></g>`;
        }).join('')}</svg>
        ${hasSubs ? `<div class="lbl"><span>By subcategory</span>${subF !== null ? '<button class="linkbtn" data-subf="__all">Show all</button>' : ''}</div>
        <div class="subs">${subRows.map(([k, v]) => `<button class="subrow ${subF === k ? 'on' : ''}" data-subf="${esc(k)}"><span class="sn">${k ? esc(k) : 'No subcategory'}</span><span class="sb"><i style="width:${(v / subRows.reduce((m, r) => Math.max(m, r[1]), 1) * 100).toFixed(1)}%;background:${c.color}"></i></span><span class="num">${money(v)}</span></button>`).join('')}</div>` : ''}
        <div class="lbl"><span>${es.length} expense${es.length === 1 ? '' : 's'}${subF !== null ? ' · ' + (subF ? esc(subF) : 'no subcategory') : ''}</span>${picking ? `<button class="linkbtn" data-pickall="1">Select all ${es.length}</button>` : '<button class="linkbtn" data-pick="1">Select</button>'}</div>
        <div class="group">${es.map((e) => picking ? pickRow(e, picked.has(e.id)) : xrow(e)).join('') || '<div class="empty" style="background:var(--surface)">Nothing in this category for this period.</div>'}</div>
        ${picking ? dockHtml(picked) : ''}`;
      if (picking) updateDock(picked, $('.pickdock', sh));
      const on = $('#c-body .chip.on', sh); if (on && first) { on.parentElement.scrollLeft = Math.max(0, on.offsetLeft - 24); first = false; }
    };
    let first = true;
    const redraw = () => { const st = sh.scrollTop; draw(sh); sh.scrollTop = st; };
    const sh = openSheet(`${head(`${c.emoji} ${esc(c.name)}`)}<div id="c-body"></div><button class="fab" data-act="addin" data-cat="${esc(cid)}" aria-label="Add expense in ${esc(c.name)}">${I.plus}</button>`);
    sh.classList.add('tall');
    draw(sh);
    sh._snap = () => { const st = {scope, subF, picking}; return (after) => categorySheet(cid, month, sel, after ? undefined : (st.subF === null ? undefined : st.subF), {scope: st.scope, picking: after || st.picking, afterGroup: after}); };
    sh.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-scope],[data-subf],[data-pick],[data-pickid],[data-pickall],[data-pickcancel],[data-move]'); if (!b) return;
      if (b.dataset.pickid) return togglePick(picked, b, $('.pickdock', sh));
      if (b.dataset.move) return moveSheet([...picked], null);
      if (b.dataset.pickall) { sh.querySelectorAll('[data-pickid]').forEach((r) => { picked.add(r.dataset.pickid); r.classList.add('sel'); }); return updateDock(picked, $('.pickdock', sh)); }
      if (b.dataset.scope) { scope = b.dataset.scope; subF = null; }
      else if (b.dataset.subf !== undefined) subF = b.dataset.subf === '__all' || subF === b.dataset.subf ? null : b.dataset.subf;
      else if (b.dataset.pick) { picking = true; picked.clear(); }
      else if (b.dataset.pickcancel) { picking = false; picked.clear(); }
      const fab = $('.fab', sh); if (fab) fab.dataset.sub = subF || ''; // + adds into the subcategory in view
      redraw();
    });
    return sh;
  }

  const EMOJIS = ['🛒', '🍽️', '⛽', '🏠', '✈️', '⚖️', '🛋️', '🤝', '💆', '🧸', '🚗', '🩺', '🧴', '🧹', '⚡', '🎁', '💡', '👕', '📱', '📦', '🎬', '🔁', '📚', '🏷️', '☕', '🍷', '🐾', '💊', '🏋️', '🎓', '🧾', '💳', '🌿', '🛠️', '🎉', '👶'];
  const COLORS = ['#2F5D50', '#7A5BA8', '#D9982A', '#5B8C6B', '#C97B3D', '#3F8C9A', '#9A4F4F', '#6B7A3D', '#B08A3D', '#8C5B7A', '#A8704F', '#8A8F98'];

  function catEditor(c) {
    const isNew = !c;
    const f = c ? {...c} : {name: '', emoji: '🏷️', color: COLORS[0]};
    const others = activeCats().filter((x) => !c || x.id !== c.id);
    const sh = openSheet(`${head(isNew ? 'New category' : 'Edit category')}
      <div class="field"><label for="k-name">Name</label><input id="k-name" value="${esc(f.name)}" placeholder="e.g. Pets"></div>
      ${isNew ? '' : `<p class="sub" style="margin:-4px 4px 12px">Renaming updates all ${D.usage[c.id] || 0} past expenses automatically.</p>`}
      <div class="lbl"><span>Icon</span></div>
      <div class="emoji-pick" id="k-emo">${EMOJIS.map((e) => `<button type="button" class="${e === f.emoji ? 'on' : ''}">${e}</button>`).join('')}</div>
      <div class="lbl"><span>Colour</span></div>
      <div class="swatches" id="k-col">${COLORS.map((x) => `<button type="button" data-c="${x}" class="${x === f.color ? 'on' : ''}" style="background:${x}" aria-label="Colour ${x}"></button>`).join('')}</div>
      <div class="err" id="k-err"></div>
      <div class="actions"><button class="btn" id="k-save">${isNew ? 'Add category' : 'Save'}</button></div>
      ${isNew || !subsOf(c.id).length ? '' : `<div class="section-t">Subcategories · rename one and its past expenses follow</div>
        <div class="list">${subsOf(c.id).map((s) => `<div><input class="subname" data-old="${esc(s.sub)}" value="${esc(s.sub)}" aria-label="Subcategory name"><small style="color:var(--muted)">${s.n}</small><button class="btn ghost" data-rensub="${esc(s.sub)}">Rename</button></div>`).join('')}</div>`}
      ${isNew ? '' : (D.usage[c.id] || 0) ? `<div class="section-t">Delete this category</div>
        <p class="sub" style="margin:0 4px 10px">It has ${D.usage[c.id]} expense${D.usage[c.id] === 1 ? '' : 's'}. Choose where they go, then ${esc(c.name)} is removed. Its subcategories move with them.</p>
        <div class="field"><select id="k-merge"><option value="">Move its expenses to…</option>${others.map((o) => `<option value="${o.id}">${o.emoji} ${esc(o.name)}</option>`).join('')}</select></div>
        <div class="actions"><button class="btn danger" id="k-merge-go">Move expenses and delete</button></div>`
        : `<div class="section-t">Delete this category</div><p class="sub" style="margin:0 4px 10px">It has no expenses, so nothing else changes.</p>
        <div class="actions"><button class="btn danger" id="k-del">Delete ${esc(c.name)}</button></div>`}`);
    $('#k-emo', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { f.emoji = b.textContent; sh.querySelectorAll('#k-emo button').forEach((x) => x.classList.toggle('on', x === b)); } });
    $('#k-col', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { f.color = b.dataset.c; sh.querySelectorAll('#k-col button').forEach((x) => x.classList.toggle('on', x === b)); } });
    $('#k-save', sh).addEventListener('click', async () => {
      const name = $('#k-name', sh).value.trim();
      if (!name) { $('#k-err', sh).textContent = 'Give the category a name.'; return; }
      try { await mutate(isNew ? 'addCategory' : 'updateCategory', isNew ? {name, emoji: f.emoji, color: f.color} : {id: c.id, name, emoji: f.emoji, color: f.color}); closeSheet(); toast(isNew ? 'Category added' : 'Category saved'); render(); }
      catch (x) { $('#k-err', sh).textContent = x.message; }
    });
    sh.querySelectorAll('[data-rensub]').forEach((btn) => btn.addEventListener('click', async () => {
      const from = btn.dataset.rensub, inp = [...sh.querySelectorAll('.subname')].find((x) => x.dataset.old === from), to = inp.value.trim();
      if (to === from) return;
      try { const r = await mutate('renameSub', {category_id: c.id, from, to}); toast(to ? `Renamed · ${moved(r).replace('moved', 'updated')}` : 'Subcategory removed'); closeSheet(); render(); }
      catch (x) { $('#k-err', sh).textContent = x.message; }
    }));
    // Delete: rules pointing at it are removed (with expenses: they follow to the new category)
    const dropRules = async (to) => { for (const r of S.data.rules.filter((x) => x.category_id === c.id)) await mutate('deleteRule', {id: r.id}); };
    const mg = $('#k-merge-go', sh);
    if (mg) mg.addEventListener('click', async () => {
      const to = $('#k-merge', sh).value;
      if (!to) { $('#k-err', sh).textContent = 'Choose where its expenses should go.'; return; }
      if (mg.dataset.confirm !== '1') { mg.dataset.confirm = '1'; mg.textContent = `Tap again: move to ${cat(to).name} and delete`; return; }
      try { await dropRules(to); const r = await mutate('mergeCategory', {from: c.id, to}); closeSheet(); toast(`${c.name} deleted · ${moved(r)} to ${cat(to).name}`); render(); }
      catch (x) { $('#k-err', sh).textContent = x.message; }
    });
    const del = $('#k-del', sh);
    if (del) del.addEventListener('click', async () => {
      if (del.dataset.confirm !== '1') { del.dataset.confirm = '1'; del.textContent = 'Tap again to delete'; return; }
      try { await dropRules(); await mutate('updateCategory', {id: c.id, archived: true}); closeSheet(); toast(`${c.name} deleted`); render(); }
      catch (x) { $('#k-err', sh).textContent = x.message; }
    });
  }

  function ruleEditor() {
    const cats = activeCats();
    let cid = '';
    const sh = openSheet(`${head('New rule')}
      <p class="sub" style="margin:0 4px 12px">Any expense whose name contains these words goes to the category you pick. New expenses get it automatically.</p>
      <div class="field"><label for="u-match">Name contains</label><input id="u-match" placeholder="e.g. Spinneys" autocomplete="off"></div>
      <div class="lbl"><span>Category</span><span id="u-count"></span></div>
      <div class="catgrid" id="u-cats">${cats.map((c) => `<button type="button" data-cat="${c.id}"><span class="e">${c.emoji}</span><span>${esc(c.name)}</span></button>`).join('')}</div>
      <div class="err" id="u-err"></div>
      <div class="actions"><button class="btn ghost" id="u-save">Save for new only</button><button class="btn" id="u-apply">Save and apply to past</button></div>`);
    const count = () => {
      const q = $('#u-match', sh).value.trim().toLowerCase();
      const n = q ? S.data.expenses.filter((e) => e.type !== 'payment' && e.title.toLowerCase().includes(q) && e.category_id !== cid).length : 0;
      $('#u-count', sh).textContent = q ? `${n} past expense${n === 1 ? '' : 's'} would move` : '';
    };
    $('#u-match', sh).addEventListener('input', count);
    $('#u-cats', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { cid = b.dataset.cat; sh.querySelectorAll('#u-cats button').forEach((x) => x.classList.toggle('on', x === b)); count(); } });
    const save = async (apply) => {
      const match = $('#u-match', sh).value.trim();
      if (!match || !cid) { $('#u-err', sh).textContent = 'Type a word to match and pick a category.'; return; }
      try { const r = await mutate('addRule', {match, category_id: cid, apply}); closeSheet(); toast(apply ? `Rule saved · ${moved(r)}` : 'Rule saved'); render(); }
      catch (x) { $('#u-err', sh).textContent = x.message; }
    };
    $('#u-save', sh).addEventListener('click', () => save(false));
    $('#u-apply', sh).addEventListener('click', () => save(true));
  }

  // ----- type to find a category or subcategory -----
  const catSearchBox = (k) => `<label class="search catq">${I.search}<input type="search" id="${k}-catq" placeholder="Find a category" autocomplete="off" aria-label="Find a category"></label><div class="sugg" id="${k}-subhits"></div>`;
  function wireCatSearch(sh, k, onPick) {
    const inp = $(`#${k}-catq`, sh), grid = $(`#${k}-cats`, sh), hits = $(`#${k}-subhits`, sh), more = $(`#${k}-more`, sh);
    inp.addEventListener('input', () => {
      const q = inp.value.trim().toLowerCase();
      if (q) { grid.classList.remove('more-hidden'); if (more) more.hidden = true; }
      grid.querySelectorAll('button').forEach((b) => { b.hidden = !!q && !(b.dataset.name || '').includes(q); });
      // subcategories from any category
      const found = [];
      if (q) S.data.categories.filter((c) => !c.archived).forEach((c) => subsOf(c.id).forEach((s) => { if (s.sub.toLowerCase().includes(q)) found.push({c, sub: s.sub}); }));
      const exact = S.data.categories.some((c) => !c.archived && c.name.toLowerCase() === q);
      hits.innerHTML = found.slice(0, 8).map((x) => `<button type="button" data-cat="${x.c.id}" data-sub="${esc(x.sub)}">${x.c.emoji} ${esc(x.c.name)} › <b>${esc(x.sub)}</b></button>`).join('')
        + (q && !exact ? `<button type="button" class="newcat" data-new="1">＋ New category “${esc(inp.value.trim())}”</button>` : '');
    });
    hits.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-new]'); if (!b) return;
      ev.stopImmediatePropagation();
      const name = inp.value.trim(); if (!name) return;
      const used = new Set(S.data.categories.filter((c) => !c.archived).map((c) => c.color));
      const color = COLORS.find((x) => !used.has(x)) || COLORS[S.data.categories.length % COLORS.length];
      try {
        const r = await mutate('addCategory', {name, emoji: '🏷️', color});
        const btn = document.createElement('button'); btn.type = 'button'; btn.dataset.cat = r.info.id; btn.dataset.name = name.toLowerCase();
        btn.innerHTML = `<span class="e">🏷️</span><span>${esc(name)}</span>`; grid.prepend(btn);
        onPick(r.info.id); done(); toast(`Category “${name}” added`);
      } catch (x) { toast(x.message); }
    }, true);
    const done = () => { inp.value = ''; inp.dispatchEvent(new Event('input')); };
    hits.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { onPick(b.dataset.cat, b.dataset.sub); done(); } });
    grid.addEventListener('click', (ev) => { if (inp.value && ev.target.closest('button')) setTimeout(done, 0); });
  }

  // ----- multi-select: move expenses to a category and/or subcategory -----
  const pickRow = (e, on) => { const c = cat(e.category_id); return `<button class="xrow pick ${on ? 'sel' : ''}" data-pickid="${esc(e.id)}" aria-pressed="${on}"><span class="ico chk" aria-hidden="true"></span><span style="min-width:0"><div class="t">${esc(e.title)}</div><div class="m"><span class="when">${dayLabel(e.date)}</span><span>${c.emoji} ${catLabel(e)}</span></div></span><span><div class="a num">${money(e.amount)}</div></span></button>`; };
  // Toggle one row in place, so the screen never jumps.
  function togglePick(set, btn, dock) {
    const id = btn.dataset.pickid;
    set.has(id) ? set.delete(id) : set.add(id);
    btn.classList.toggle('sel', set.has(id)); btn.setAttribute('aria-pressed', String(set.has(id)));
    updateDock(set, dock);
  }
  function updateDock(set, dock) {
    if (!dock) return;
    const sum = S.data.expenses.filter((e) => set.has(e.id)).reduce((s, e) => s + e.amount, 0);
    dock.querySelector('.dn').textContent = set.size ? `${set.size} selected · ${money(sum)}` : 'Tap expenses to select them';
    dock.querySelector('[data-move]').disabled = !set.size;
  }
  const dockHtml = (set) => `<div class="pickdock"><span class="dn">${set.size ? set.size + ' selected' : 'Tap expenses to select them'}</span><button class="btn ghost" data-pickcancel="1">Cancel</button><button class="btn" data-move="1" ${set.size ? '' : 'disabled'}>Move or group</button></div>`;

  function moveSheet(ids, done) {
    const es = S.data.expenses.filter((e) => ids.includes(e.id));
    const curCats = [...new Set(es.map((e) => e.category_id))];
    let target = '';
    const cats = activeCats();
    const sh = openSheet(`${head(`Move ${es.length} expense${es.length === 1 ? '' : 's'}`)}
      <p class="sub" style="margin:0 4px 12px">Currently in ${curCats.length === 1 ? cat(curCats[0]).emoji + ' ' + esc(cat(curCats[0]).name) : curCats.length + ' categories'} · ${money(es.reduce((s, e) => s + e.amount, 0))}</p>
      <div class="lbl"><span>Category</span></div>
      ${catSearchBox('m')}
      <div class="catgrid more-hidden" id="m-cats"><button type="button" data-cat="" data-name="" class="on"><span class="e">↩︎</span><span>Keep as is</span></button>${cats.map((c, i) => `<button type="button" data-cat="${c.id}" data-name="${esc(c.name.toLowerCase())}" class="${i >= 11 ? 'extra' : ''}"><span class="e">${c.emoji}</span><span>${esc(c.name)}</span></button>`).join('')}</div>
      ${cats.length > 11 ? `<button type="button" class="morecats" id="m-more">Show all ${cats.length} categories</button>` : ''}
      <div class="lbl"><span>Subcategory</span></div>
      <div class="field"><input id="m-sub" placeholder="e.g. Zanzibar — leave empty for none" autocomplete="off" aria-label="Subcategory"></div>
      <div class="sugg" id="m-subs"></div>
      <div class="lbl"><span>What kind of expense?</span></div>
      <div class="seg" id="m-one"><button type="button" data-v="" class="on">Keep</button>${KINDS.map(([v, t]) => `<button type="button" data-v="${v}">${t}</button>`).join('')}</div>
      <div class="err" id="m-err"></div>
      <div class="actions"><button class="btn" id="m-go">Apply to ${es.length}</button></div>`);
    sh.classList.add('tall');
    const subs = () => {
      const pool = target ? [target] : curCats;
      const n = {}; pool.forEach((cid) => subsOf(cid).forEach((s) => { n[s.sub] = (n[s.sub] || 0) + s.n; }));
      $('#m-subs', sh).innerHTML = Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s]) => `<button type="button" data-sub="${esc(s)}">${esc(s)}</button>`).join('');
    };
    subs();
    wireCatSearch(sh, 'm', (cid, sub) => { target = cid; sh.querySelectorAll('#m-cats button').forEach((x) => x.classList.toggle('on', x.dataset.cat === cid)); if (sub !== undefined) $('#m-sub', sh).value = sub; subs(); });
    const mm = $('#m-more', sh); if (mm) mm.addEventListener('click', () => { $('#m-cats', sh).classList.remove('more-hidden'); mm.remove(); });
    $('#m-cats', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; target = b.dataset.cat; sh.querySelectorAll('#m-cats button').forEach((x) => x.classList.toggle('on', x === b)); subs(); });
    $('#m-subs', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) $('#m-sub', sh).value = b.dataset.sub; });
    let one = '';
    $('#m-one', sh).addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { one = b.dataset.v; sh.querySelectorAll('#m-one button').forEach((x) => x.classList.toggle('on', x === b)); } });
    $('#m-go', sh).addEventListener('click', async () => {
      const sub = $('#m-sub', sh).value.trim();
      const payload = {ids, sub};
      if (target) payload.category_id = target;
      if (one) { payload.oneoff = kindValue[one]; if (!target && !sub) delete payload.sub; } // only changing the flag: leave subcategories alone
      const btn = $('#m-go', sh); btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
      try {
        await mutate('bulkUpdate', payload);
        if (S.stack.length) S.stack[S.stack.length - 1].after = true; // the category reopens on what's left to group
        closeSheet();
        toast(target ? `${ids.length} moved to ${cat(target).name}${sub ? ' › ' + sub : ''}` : sub ? `${ids.length} grouped under ${sub}` : one ? `${ids.length} marked as ${one === 'oneoff' ? 'one-off' : one}` : `Subcategory removed from ${ids.length}`);
        if (done) done();
        render();
      } catch (x) { btn.disabled = false; btn.textContent = `Apply to ${es.length}`; $('#m-err', sh).textContent = x.message; }
    });
  }

  function searchSheet(q0) {
    const sh = openSheet(`${head('Search')}<label class="search">${I.search}<input type="search" id="q-in" placeholder="Name, category, note, amount or date" autocomplete="off" aria-label="Search all expenses" value="${esc(q0 || '')}"></label><div id="q-out"></div><button class="fab" data-act="addin" aria-label="Add expense">${I.plus}</button>`);
    sh.classList.add('tall');
    const inp = $('#q-in', sh), out = $('#q-out', sh);
    const run = () => {
      const q = inp.value.trim().toLowerCase();
      if (!q) { out.innerHTML = '<div class="empty">Type a word or amount. Searches every month.</div>'; return; }
      const hits = S.data.expenses.filter((e) => matches(e, q)).sort((a, b) => b.date.localeCompare(a.date));
      const tot = hits.filter((e) => e.type !== 'payment').reduce((s, e) => s + e.amount, 0);
      const groupsHtml = catMatches(q);
      out.innerHTML = (hits.length || groupsHtml) ? `${groupsHtml}${hits.length ? `<div class="day"><span>${hits.length} expense${hits.length === 1 ? '' : 's'}</span><span class="num">${money(tot)}</span></div>` : ''}<div class="group">${hits.slice(0, 200).map((e) => xrow(e).replace('<div class="m">', `<div class="m"><span class="when">${dayLabel(e.date)}${e.date.slice(0, 4) !== todayISO().slice(0, 4) ? ' ' + e.date.slice(0, 4) : ''}</span>`)).join('')}</div>`
        : `<div class="empty"><b>Nothing matches “${esc(inp.value.trim())}”</b>Try part of the name, e.g. “spinn”.</div>`;
    };
    inp.addEventListener('input', run); run();
    if (!q0) setTimeout(() => inp.focus(), 250);
    sh._snap = () => { const q = inp.value; return () => searchSheet(q); };
    return sh;
  }

  // Categories and subcategories whose name matches, with their all-time totals
  function catMatches(q) {
      const spend = S.data.expenses.filter((e) => e.type !== 'payment');
      const catHits = S.data.categories.filter((c) => !c.archived && c.name.toLowerCase().includes(q)).map((c) => {
        const es = spend.filter((e) => e.category_id === c.id); return {c, n: es.length, t: es.reduce((s, e) => s + e.amount, 0)};
      }).filter((x) => x.n).sort((a, b) => b.t - a.t);
      const subMap = {};
      spend.forEach((e) => { if (e.sub && e.sub.toLowerCase().includes(q)) { const k = e.category_id + '|' + e.sub; const m = subMap[k] || (subMap[k] = {cid: e.category_id, sub: e.sub, n: 0, t: 0}); m.n++; m.t += e.amount; } });
      const subHits = Object.values(subMap).sort((a, b) => b.t - a.t);
      const groupRows = [
        ...catHits.map((x) => `<button class="xrow" data-act="cat" data-cat="${esc(x.c.id)}" data-m="all"><span class="ico" style="background:${tint(x.c.color, .16)}">${x.c.emoji}</span><span style="min-width:0"><div class="t">${esc(x.c.name)}</div><div class="m"><span>Category · ${x.n} expense${x.n === 1 ? '' : 's'}</span></div></span><span><div class="a num">${money(x.t)}</div><div class="s">all time ›</div></span></button>`),
        ...subHits.map((x) => { const c = cat(x.cid); return `<button class="xrow" data-act="cat" data-cat="${esc(x.cid)}" data-m="all" data-sub="${esc(x.sub)}"><span class="ico" style="background:${tint(c.color, .16)}">${c.emoji}</span><span style="min-width:0"><div class="t">${esc(x.sub)}</div><div class="m"><span>Subcategory of ${esc(c.name)} · ${x.n}</span></div></span><span><div class="a num">${money(x.t)}</div><div class="s">all time ›</div></span></button>`; }),
      ];
      return groupRows.length ? `<div class="day"><span>Categories</span></div><div class="group">${groupRows.join('')}</div>` : '';
  }

  // Details behind a cash-out / own-expenses / total figure
  function personSheet(person, kind, months) {
    const ms = months.length ? months : D.months;
    const label = ms.length === 1 ? mLong(ms[0]) : ms.length === D.months.length && !months.length ? 'All time' : mShort(ms[0]) + '–' + mShort(ms[ms.length - 1]);
    const inM = (e) => ms.includes(e.month || e.date.slice(0, 7));
    const k = person === 'both' ? null : person.toLowerCase() + '_share';
    const es = S.data.expenses.filter((e) => e.type !== 'payment' && inM(e) && (
      kind === 'total' ? true : kind === 'paid' ? e.paid_by === person : e[k] > 0)).sort((a, b) => b.date.localeCompare(a.date));
    const val = (e) => kind === 'share' ? e[k] : e.amount;
    const tot = es.reduce((s, e) => s + val(e), 0);
    const byCat = {}; es.forEach((e) => { byCat[e.category_id] = (byCat[e.category_id] || 0) + val(e); });
    const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const title = kind === 'total' ? 'Total spent' : `${person} · ${kind === 'paid' ? 'Cash out' : 'Own expenses'}`;
    const note = kind === 'paid' ? `Everything ${person} paid for, whoever it was for.` : kind === 'share' ? `${person}’s part of each expense, whoever paid it.` : 'Every expense in this period.';
    const row = (e) => {
      const c = cat(e.category_id);
      const meta = kind === 'share' ? (e.paid_by === person ? `${person} paid` : `${e.paid_by} paid`) + ` · of ${money(e.amount)}` : kind === 'paid' ? (e.grace_share && e.paul_share ? `${person}’s part ${money(e[person.toLowerCase() + '_share'])}` : e[person.toLowerCase() + '_share'] ? `all ${person}’s` : `all ${other(person)}’s`) : `${e.paid_by} paid`;
      return `<button class="xrow" data-act="edit" data-id="${esc(e.id)}"><span class="ico" style="background:${tint(c.color, .16)}">${c.emoji}</span><span style="min-width:0"><div class="t">${esc(e.title)}</div><div class="m"><span class="when">${dayLabel(e.date)}</span><span>${catLabel(e)}</span></div></span><span><div class="a num">${money(val(e))}</div><div class="s">${meta}</div></span></button>`;
    };
    const swap = person === 'both' ? '' : `<div class="chips">
      <button class="chip ${kind === 'paid' ? 'on' : ''}" data-ps="${person}|paid">Cash out</button><button class="chip ${kind === 'share' ? 'on' : ''}" data-ps="${person}|share">Own expenses</button>
      <button class="chip" data-ps="${other(person)}|${kind}"><span class="dot ${other(person)}"></span>Switch to ${other(person)}</button></div>`;
    const sh = openSheet(`${head(title)}${swap}
      <div class="hero" style="margin:4px 2px 12px"><div class="cap">${label}</div><div class="big num" style="font-size:40px">${money(tot)}</div><div class="delta">${es.length} expense${es.length === 1 ? '' : 's'} · ${note}</div></div>
      ${cats.length ? `<div class="lbl"><span>By category</span></div><div class="subs">${cats.slice(0, 8).map(([cid, v]) => `<button class="subrow" data-act="cat" data-cat="${esc(cid)}" ${ms.length === 1 ? `data-m="${ms[0]}"` : `data-ms="${ms.join(',')}"`}><span class="sn">${cat(cid).emoji} ${esc(cat(cid).name)}</span><span class="sb"><i style="width:${(v / cats[0][1] * 100).toFixed(1)}%;background:${cat(cid).color}"></i></span><span class="num">${money(v)}</span></button>`).join('')}</div>` : ''}
      <div class="lbl"><span>Expenses</span></div>
      <div class="group">${es.map(row).join('') || '<div class="empty" style="background:var(--surface)">Nothing in this period.</div>'}</div>`);
    sh.classList.add('tall');
    sh.addEventListener('click', (ev) => { const b = ev.target.closest('[data-ps]'); if (!b) return; const [p2, k2] = b.dataset.ps.split('|'); S.reopening = true; removeSheet(); personSheet(p2, k2, months); S.reopening = false; document.body.style.overflow = 'hidden'; });
    sh._snap = () => () => personSheet(person, kind, months);
    return sh;
  }

  function pinSheet() {
    const sh = openSheet(`${head('Change PIN')}
      <p class="sub" style="margin:0 4px 14px">This phone stays signed in. Grace’s phone will ask for the new PIN the next time it opens.</p>
      <div class="field"><label for="p1">New PIN (4 to 8 digits)</label><input id="p1" class="num" inputmode="numeric" maxlength="8" autocomplete="off"></div>
      <div class="field"><label for="p2">Type it again</label><input id="p2" class="num" inputmode="numeric" maxlength="8" autocomplete="off"></div>
      <div class="err" id="p-err"></div>
      <div class="actions"><button class="btn" id="p-save">Change PIN</button></div>`);
    $('#p-save', sh).addEventListener('click', async () => {
      const a = $('#p1', sh).value.trim(), b = $('#p2', sh).value.trim(), err = $('#p-err', sh);
      if (!/^[0-9]{4,8}$/.test(a)) { err.textContent = 'Use 4 to 8 digits.'; return; }
      if (a !== b) { err.textContent = 'The two PINs don’t match.'; return; }
      try { await mutate('changePin', {pin: a}); S.pin = a; LS.set('pin', a); closeSheet(); toast('PIN changed'); }
      catch (x) { err.textContent = x.message; }
    });
  }

  function monthPicker() {
    const ms = [...D.months].reverse();
    openSheet(`${head('Choose a month')}<div class="list">${ms.map((m) => `<button data-act="setmonth" data-m="${m}" data-close="1"><span class="grow">${mLong(m)}<small>${D.byMonth[m].count} expenses</small></span><span class="num">${money(D.byMonth[m].total)}</span></button>`).join('')}</div>`);
  }

  // ---------------- data flow ----------------
  // Changes show at once; they are sent to the Google Sheet in the background, in order.
  // If the phone is offline they wait and are sent when it is back online.
  const Q = {jobs: LS.get('queue', []), map: LS.get('idmap', {}), running: false};
  async function mutate(action, payload) {
    if (action === 'changePin') { const r = await api.post(action, payload); accept(r); return r; }
    // An id from before the last sync may have been replaced by the Sheet's id
    const known = (v) => S.data.expenses.some((e) => e.id === v) || S.data.categories.some((c) => c.id === v) || S.data.rules.some((r) => r.id === v);
    const fix = (v) => (typeof v === 'string' && !known(v) && Q.map[v]) || v;
    const p = {};
    Object.entries(payload).forEach(([k, v]) => { p[k] = Array.isArray(v) ? v.map(fix) : fix(v); });
    if (NEW_ID[action]) p._tmp = 'tmp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const before = JSON.stringify(S.data);
    let info;
    try { info = applyAction(S.data, action, p, S.me); } catch (x) { S.data = JSON.parse(before); throw x; }
    S.data.at = new Date().toISOString();
    LS.set('data', S.data);
    Q.jobs.push({action, payload: p}); LS.set('queue', Q.jobs);
    flush();
    return {info};
  }
  const mapIds = (p) => {
    const m = (v) => (typeof v === 'string' && Q.map[v]) || v;
    const out = {};
    Object.entries(p).forEach(([k, v]) => { if (k !== '_tmp') out[k] = Array.isArray(v) ? v.map(m) : m(v); });
    return out;
  };
  async function flush() {
    if (Q.running || !Q.jobs.length) return;
    Q.running = true; renderSync();
    let last = null;
    while (Q.jobs.length) {
      const job = Q.jobs[0];
      try {
        const body = mapIds(job.payload);
        if (job.payload._tmp) body.client_id = job.payload._tmp.slice(3); // lets the Sheet spot a resent save
        const r = await api.post(job.action, body);
        if (job.payload._tmp && r.info && r.info.id) { Q.map[job.payload._tmp] = r.info.id; LS.set('idmap', Q.map); }
        Q.jobs.shift(); LS.set('queue', Q.jobs); last = r;
      } catch (x) {
        if (x instanceof TypeError || !navigator.onLine) { Q.running = false; renderSync(); return; } // offline: try again later
        Q.jobs.shift(); LS.set('queue', Q.jobs);
        toast('Not saved: ' + x.message); last = null;
        if (x.pin) { S.pin = ''; LS.del('pin'); render(); Q.running = false; return; }
        Q.running = false; await refresh(true); return;
      }
    }
    Q.running = false;
    if (last && !Q.jobs.length) { swapIds(); accept(last); render(); }
    renderSync();
  }
  // Replace temporary ids in anything still open (e.g. an edit sheet) with the Sheet's ids
  function swapIds() { const sh = $('.sheet'); if (sh && sh.dataset.id && Q.map[sh.dataset.id]) sh.dataset.id = Q.map[sh.dataset.id]; }
  function renderSync() { const el = $('.sync'); if (el) el.innerHTML = syncText(); }
  const syncText = () => Q.jobs.length ? `<span class="spin"></span> Saving ${Q.jobs.length} change${Q.jobs.length === 1 ? '' : 's'}${navigator.onLine ? '' : ' when back online'}` : (S.busy ? '<span class="spin"></span> Syncing' : 'All saved · pull down or tap to refresh' + (S.data && S.data.at ? ' · ' + new Date(S.data.at).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : ''));
  window.addEventListener('online', () => flush());
  function accept(r) {
    const {ok, info, ...data} = r;
    data.at = data.at || new Date().toISOString();
    S.data = data; LS.set('data', data);
  }
  async function refresh(quiet) {
    if (Q.jobs.length) return flush(); // local changes still on their way; don't overwrite them
    if (S.busy) return;
    S.busy = true; if (!quiet) render();
    try { accept(await api.load()); }
    catch (x) { if (x.pin) { S.pin = ''; LS.del('pin'); } else toast(navigator.onLine ? x.message : 'You’re offline. Showing saved data.'); }
    S.busy = false; render();
  }
  function exportCSV() {
    const cols = ['date', 'title', 'category', 'amount', 'paid_by', 'grace_share', 'paul_share', 'type', 'note'];
    const rows = S.data.expenses.slice().sort((a, b) => a.date.localeCompare(b.date)).map((e) => cols.map((k) => k === 'category' ? (e.type === 'payment' ? 'Payment' : cat(e.category_id).name) : e[k]));
    const csv = [cols, ...rows].map((r) => r.map((v) => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv'}));
    a.download = `house-expenses-${todayISO()}.csv`;
    document.body.append(a); a.click(); a.remove();
  }
  let toastT;
  function toast(msg) {
    let t = $('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
    t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2400);
  }

  // ---------------- events ----------------
  document.addEventListener('click', async (ev) => {
    if (S.tab === 'list' && S.picking && !ev.target.closest('.sheet')) {
      const r = ev.target.closest('[data-pickid]'); if (r) return togglePick(S.picked, r, $('#app .pickdock'));
      if (ev.target.closest('[data-pickcancel]')) { S.picking = false; S.picked = new Set(); render(); return; }
      if (ev.target.closest('[data-move]')) return moveSheet([...S.picked], () => { S.picked = new Set(); }); // stay in select mode to keep grouping
    }
    const el = ev.target.closest('[data-act]'); if (!el) return;
    const a = el.dataset.act;
    if (a === 'close') return closeSheet();
    if (a === 'tab') { if (S.tab !== el.dataset.tab) { history.replaceState({...(history.state || {}), tab: S.tab, y: window.scrollY}, ''); history.pushState({tab: el.dataset.tab}, ''); } S.tab = el.dataset.tab; S.picking = false; S.picked = new Set(); render(); window.scrollTo(0, 0); return; }
    if (a === 'itab') { S.itab = el.dataset.v; render(); window.scrollTo(0, 0); return; }
    if (a === 'more') { const k = el.dataset.v; S[k] = !S[k]; const y = window.scrollY; render(); window.scrollTo(0, y); return; }
    if (a === 'allcats') { S.allCats = !S.allCats; const y = window.scrollY; render(); window.scrollTo(0, y); return; }
    if (a === 'budget') return budgetSheet();
    if (a === 'editbudget') return budgetEditor();
    if (a === 'add') return expenseForm(null);
    if (a === 'person') return personSheet(el.dataset.p, el.dataset.k, (el.dataset.ms || '').split(',').filter(Boolean));
    if (a === 'addin') return expenseForm(null, el.dataset.cat ? {category_id: el.dataset.cat, sub: el.dataset.sub || ''} : null);
    if (a === 'month') { const i = D.months.indexOf(S.month) + (+el.dataset.d); if (D.months[i]) { S.month = D.months[i]; render(); } return; }
    if (a === 'pickmonth') return monthPicker();
    if (a === 'pickstart') { S.picking = true; S.picked = new Set(); render(); return; }
    if (a === 'pickall') { document.querySelectorAll('#app [data-pickid]').forEach((r) => { S.picked.add(r.dataset.pickid); r.classList.add('sel'); }); updateDock(S.picked, $('#app .pickdock')); return; }
    if (a === 'search') return searchSheet();
    if (a === 'hmode') { S.hmode = el.dataset.v; render(); return; }
    if (a === 'cmp') { const m = el.dataset.m; S.cmp = S.cmp.includes(m) ? S.cmp.filter((x) => x !== m) : [...S.cmp, m]; render(); return; }
    if (a === 'openmonth') { S.month = el.dataset.m; S.hmode = 'month'; render(); window.scrollTo(0, 0); return; }
    if (a === 'setmonth') { S.month = el.dataset.m; if (el.dataset.close) closeSheet(); render(); return; }
    if (a === 'cat') return categorySheet(el.dataset.cat, el.dataset.m, el.dataset.ms ? el.dataset.ms.split(',') : null, el.dataset.sub);
    if (a === 'edit') return expenseForm(S.data.expenses.find((x) => x.id === el.dataset.id));
    if (a === 'editpay') return settleSheet(S.data.expenses.find((x) => x.id === el.dataset.id));
    if (a === 'settle') return settleSheet(null);
    if (a === 'delexp') {
      const sh = $('.sheet'); const id = sh && sh.dataset.id;
      if (!id) return;
      if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'Tap again to delete'; return; }
      try { await mutate('deleteExpense', {id}); closeSheet(); toast('Deleted'); render(); } catch (x) { toast(x.message); }
      return;
    }
    if (a === 'xmonth') { S.xMonth = el.dataset.v; render(); return; }
    if (a === 'xcat') { S.xCat = el.dataset.v; render(); return; }
    if (a === 'xwho') { S.xWho = S.xWho === el.dataset.v ? '' : el.dataset.v; render(); return; }
    if (a === 'setme') { S.me = el.dataset.v; LS.set('me', S.me); render(); return; }
    if (a === 'editcat') return catEditor(S.data.categories.find((c) => c.id === el.dataset.id));
    if (a === 'newcat') return catEditor(null);
    if (a === 'newrule') return ruleEditor();
    if (a === 'applyrule') { try { const r = await mutate('applyRule', {id: el.dataset.id}); toast(moved(r)); render(); } catch (x) { toast(x.message); } return; }
    if (a === 'delrule') { try { await mutate('deleteRule', {id: el.dataset.id}); toast('Rule removed'); render(); } catch (x) { toast(x.message); } return; }
    if (a === 'export') return exportCSV();
    if (a === 'refresh') return refresh();
    if (a === 'changepin') return pinSheet();
    if (a === 'logout') { LS.del('pin'); LS.del('data'); S.pin = ''; S.data = null; render(); return; }
    if (a === 'pickme') { S.me = el.dataset.v; document.querySelectorAll('[data-act="pickme"]').forEach((b) => b.classList.toggle('on', b === el)); return; }
    if (a === 'login') {
      const pin = $('#pin').value.trim();
      const err = $('#err');
      if (!pin) { err.textContent = 'Enter the PIN.'; return; }
      if (!S.me) { err.textContent = 'Choose who is using this phone.'; return; }
      el.disabled = true; el.innerHTML = '<span class="spin"></span>';
      S.pin = pin;
      try { accept(await api.load()); LS.set('pin', pin); LS.set('me', S.me); S.tab = 'home'; render(); }
      catch (x) { S.pin = ''; el.disabled = false; el.textContent = 'Open the house book'; err.textContent = x.pin ? 'That PIN didn’t work. Check the Settings tab of your Google Sheet.' : 'Couldn’t reach the Google Sheet. Check your connection and try again.'; }
    }
  });
  document.addEventListener('change', (ev) => { if (ev.target.dataset && ev.target.dataset.input === 'xcat') { S.xCat = ev.target.value; render(); } });
  document.addEventListener('input', (ev) => {
    if (ev.target.dataset.input === 'xq') {
      S.xq = ev.target.value;
      const pos = ev.target.selectionStart;
      render();
      const inp = $('[data-input="xq"]'); inp.focus(); inp.setSelectionRange(pos, pos);
    }
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closeSheet(); });
  document.addEventListener('click', (ev) => { if (ev.target.closest('.sync')) refresh(); });
  // Installed iPhone app has no browser back gesture: swipe from the left edge to go back
  if (navigator.standalone) {
    let ex = null, ey = 0;
    window.addEventListener('touchstart', (e) => { const t = e.touches[0]; ex = t.clientX < 28 && !$('.sheet') ? t.clientX : null; ey = t.clientY; }, {passive: true});
    window.addEventListener('touchend', (e) => { if (ex == null) return; const t = e.changedTouches[0]; if (t.clientX - ex > 80 && Math.abs(t.clientY - ey) < 60) history.back(); ex = null; }, {passive: true});
  }
  // pull to refresh
  let y0 = null;
  window.addEventListener('touchstart', (e) => { y0 = window.scrollY === 0 && !$('.sheet') ? e.touches[0].clientY : null; }, {passive: true});
  window.addEventListener('touchend', (e) => { if (y0 != null && e.changedTouches[0].clientY - y0 > 90) refresh(); y0 = null; }, {passive: true});
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.pin && S.data) refresh(true); });

  // ---------------- start ----------------
  history.replaceState({tab: S.tab}, '');
  render();
  if (S.pin && S.me) { if (Q.jobs.length) flush(); else refresh(!!S.data); }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
