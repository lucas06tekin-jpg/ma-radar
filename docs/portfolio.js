// Egen portfölj: innehav med antal och inköpspris (GAV i kronor). Sparas på enheten, och på kontot om man är inloggad.
(() => {
  const el = document.querySelector('#view-portfolio');
  const C = window.CONFIG;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, d = 0) => v.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d });
  const kr = (v) => num(v) + ' kr';
  const signed = (v, d = 0) => (v > 0 ? '+' : '') + num(v, d);
  const dir = (v) => (v > 0 ? 'sup' : v < 0 ? 'sdown' : '');
  const parse = (s) => Number(String(s).replace(/\s/g, '').replace(',', '.'));
  const get = () => { try { return JSON.parse(localStorage.getItem('ma.portfolio')); } catch { return null; } };
  const pass = () => { try { return sessionStorage.getItem('ma.admin') || localStorage.getItem('ma.admin') || null; } catch { return null; } };

  let ready = false; // sant när kontots portfölj har lästs in
  let tab = 'real', practice = []; // practice: övningsportföljerna, se paper.js
  let items = [], owner = null; // owner: kontot som listan hör till, null om den bara finns här
  let synced = false, prices = {}, fetched = false, msg = '';
  let editing = null, picked = null, results = [], timer = 0, searchNo = 0, built = false;

  const readLocal = () => { const s = get(); items = Array.isArray(s?.items) ? s.items : []; practice = Array.isArray(s?.practice) ? s.practice : []; owner = s?.owner || null; };
  const writeLocal = () => { try { localStorage.setItem('ma.portfolio', JSON.stringify({ items, practice, owner })); } catch {} };

  // ---------- kontot ----------
  async function table(token, init = {}) {
    const res = await fetch(C.SUPABASE_URL + '/rest/v1/ma_portfolio' + (init.query || ''), { ...init, headers: { apikey: C.SUPABASE_KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(init.headers || {}) } });
    if (!res.ok) throw new Error('server');
    return init.method ? null : res.json();
  }
  const upload = async (token) => table(token, { method: 'POST', query: '?on_conflict=user_id', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ holdings: items, practice, updated_at: new Date().toISOString() }) });

  async function sync() {
    readLocal(); synced = false;
    const token = await window.account.token(), me = window.account.email;
    if (!token) { // utloggad: en lista som hör till ett konto ligger inte kvar på enheten
      if (owner && !window.account.email) { items = []; practice = []; owner = null; writeLocal(); }
      return;
    }
    if (owner && owner !== me) { items = []; practice = []; owner = null; }
    try {
      const rows = await table(token, { query: '?select=holdings,practice' });
      if (rows.length) {
        items = rows[0].holdings;
        // övningsportföljer som skapats före inloggningen följer med om kontot inte har några
        if (rows[0].practice.length || owner || !practice.length) practice = rows[0].practice;
        else await upload(token);
      } else if (items.length || practice.length) await upload(token);
      owner = me; synced = true; writeLocal();
    } catch { msg = 'Kunde inte hämta portföljen från kontot. Det du ser är sparat på den här enheten.'; }
  }

  async function save() {
    writeLocal();
    const token = await window.account.token();
    if (!token) return;
    try {
      if (!synced) throw new Error(); // skriv inte över kontots lista innan den har lästs in
      await upload(token); msg = '';
    } catch { msg = 'Ändringen sparades här men inte på kontot.'; render(); }
  }

  // ---------- kurser ----------
  async function api(body) {
    const token = await window.account.token();
    try {
      const res = await fetch(C.SUPABASE_URL + '/functions/v1/ma-quote', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, token: token || undefined, pass: token ? undefined : pass() }) });
      return await res.json();
    } catch { return { ok: false, error: 'network' }; }
  }
  async function loadPrices() {
    if (!items.length) { fetched = true; return render(); }
    const r = await api({ action: 'prices', symbols: items.map((i) => i.symbol) });
    if (r.ok) prices = { ...prices, ...r.prices };
    fetched = true; render();
  }

  async function dividends(body) {
    try {
      const res = await fetch(C.SUPABASE_URL + '/functions/v1/ma-divs', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return await res.json();
    } catch { return { ok: false }; }
  }

  // ---------- sidan ----------
  function build() {
    el.innerHTML = `<h2 class="qh">Min portfölj</h2><div class="qchips" id="pftabs">${[['real', 'Mina innehav'], ['paper', 'Övningsportfölj'], ['league', 'Liga']].map(([k, v]) => `<button class="chip" data-tab="${k}">${v}</button>`).join('')}</div><p class="qsub" id="pfsub"></p><div class="iqnote" id="pfmsg" role="status"></div><div id="pflist"></div>
      <div class="card" id="pfadd"><h3 class="kth">Lägg till innehav</h3><input id="pfq" class="qinput" placeholder="Sök aktie" aria-label="Sök aktie att lägga till" autocomplete="off"><div id="pfres"></div></div><div id="pfpaper" hidden></div><div id="pfleague" hidden></div>`;
    el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; render(); if (tab === 'league') window.League.show(); }; });
    el.querySelector('#pfq').oninput = (e) => {
      const q = e.target.value.trim(), no = ++searchNo;
      clearTimeout(timer); picked = null;
      if (!q) { results = []; return renderResults(); }
      timer = setTimeout(async () => {
        const r = await api({ action: 'search', q });
        if (no !== searchNo) return;
        results = r.ok ? r.results : [];
        renderResults(r.ok ? (results.length ? '' : 'Ingen träff.') : 'Sökningen misslyckades.');
      }, 250);
    };
    built = true;
  }

  const fields = (i = {}) => `
    <label class="pfield">Antal aktier<input id="pfshares" class="qinput" inputmode="decimal" value="${i.shares ?? ''}" required></label>
    <label class="pfield">Inköpspris per aktie i kronor (GAV)<input id="pfgav" class="qinput" inputmode="decimal" value="${i.gav ?? ''}" required></label>`;
  const read = (form) => {
    const shares = parse(form.querySelector('#pfshares').value), gav = parse(form.querySelector('#pfgav').value);
    return shares > 0 && gav >= 0 && Number.isFinite(shares) && Number.isFinite(gav) ? { shares, gav } : null;
  };

  function renderResults(note = '') {
    const box = el.querySelector('#pfres');
    if (picked) {
      box.innerHTML = `<form id="pfnew"><p><b>${esc(picked.name)}</b> <span class="smuted">${esc(picked.symbol)}</span></p>${fields()}<button class="qbtn primary">Lägg till i portföljen</button></form>`;
      box.querySelector('form').onsubmit = (e) => {
        e.preventDefault();
        const v = read(e.target);
        if (!v) return void (el.querySelector('#pfmsg').textContent = 'Skriv antal och inköpspris med siffror.');
        if (items.length >= 40 && !items.some((i) => i.symbol === picked.symbol)) return void (el.querySelector('#pfmsg').textContent = 'Portföljen rymmer högst 40 innehav.');
        items = [...items.filter((i) => i.symbol !== picked.symbol), { symbol: picked.symbol, name: picked.name, ...v }];
        picked = null; results = []; searchNo++; el.querySelector('#pfq').value = ''; msg = '';
        renderResults(); render(); save(); loadPrices();
      };
      return;
    }
    box.innerHTML = results.map((r, n) => `<button class="pfhit" data-hit="${n}"><b>${esc(r.name)}</b><span class="smuted">${esc(r.symbol)} · ${esc(r.exchange)}</span></button>`).join('') || (note ? `<p class="smuted">${note}</p>` : '');
    box.querySelectorAll('[data-hit]').forEach((b) => { b.onclick = () => {
      picked = results[b.dataset.hit];
      const old = items.find((i) => i.symbol === picked.symbol);
      if (old) { editing = old.symbol; picked = null; results = []; el.querySelector('#pfq').value = ''; renderResults(); return render(); }
      renderResults();
    }; });
  }

  function render() {
    if (!built) return;
    el.querySelector('#pfsub').textContent = window.account.email ? 'Sparas på ditt konto.' : 'Sparas bara på den här enheten. Logga in under Profil för att spara på ditt konto.';
    el.querySelector('#pfmsg').textContent = msg;
    const list = el.querySelector('#pflist'), paper = el.querySelector('#pfpaper');
    el.querySelectorAll('[data-tab]').forEach((b) => { b.classList.toggle('active', b.dataset.tab === tab); b.setAttribute('aria-pressed', b.dataset.tab === tab); });
    list.hidden = el.querySelector('#pfadd').hidden = tab !== 'real';
    paper.hidden = tab !== 'paper';
    const league = el.querySelector('#pfleague');
    league.hidden = tab !== 'league';
    el.querySelector('#pfsub').hidden = tab === 'league';
    if (tab === 'league') window.League.render(league, { api });
    if (tab === 'paper') window.paper.render(paper, { list: () => practice, api, save, dividends, ready: () => ready });
    if (list.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; // stör inte den som skriver
    if (!items.length) { list.innerHTML = '<p class="smuted">Inga innehav än. Sök upp en aktie nedan.</p>'; return; }
    const rows = items.map((i) => {
      const p = prices[i.symbol], value = p ? p.sek * i.shares : null;
      return { ...i, value, cost: i.gav * i.shares, day: p?.change != null ? value - value / (1 + p.change / 100) : null, dayPct: p?.change ?? null };
    }).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const known = rows.filter((r) => r.value != null);
    const sum = (k) => known.reduce((s, r) => s + (r[k] || 0), 0);
    const value = sum('value'), cost = sum('cost'), day = sum('day');
    const box = (label, v, pct) => `<div class="kt"><span>${label}</span><b class="${pct == null ? '' : dir(v)}">${pct == null ? kr(v) : signed(v) + ' kr'}${pct == null ? '' : ` <small>(${signed(pct, 2)} %)</small>`}</b></div>`;
    const missing = rows.length - known.length;
    list.innerHTML = (known.length ? `<div class="mfacts">${box('Värde', value)}${box('Idag', day, value - day ? (day / (value - day)) * 100 : 0)}${box('Totalt', value - cost, cost ? ((value - cost) / cost) * 100 : 0)}</div>` : '')
      + (missing ? `<p class="smuted">${fetched ? `Kurs saknas för ${missing} innehav, de räknas inte med i summan.` : 'Hämtar kurser…'}</p>` : '')
      + `<table class="ptable"><tr><th>Aktie</th><th>Värde</th><th>Idag</th><th>Totalt</th></tr>${rows.map((r) => {
        const gain = r.value == null || !r.cost ? null : ((r.value - r.cost) / r.cost) * 100;
        return `<tr><td><button class="rlink" data-edit="${esc(r.symbol)}" aria-expanded="${editing === r.symbol}">${esc(r.name)} ›</button><br><span class="smuted">${num(r.shares, r.shares % 1 ? 2 : 0)} st${r.value != null && value ? ` · ${num((r.value / value) * 100)} %` : ''}</span></td>
          <td>${r.value == null ? '–' : kr(r.value)}</td><td class="${dir(r.dayPct)}">${r.dayPct == null ? '–' : signed(r.dayPct, 2) + ' %'}</td><td class="${dir(gain)}">${gain == null ? '–' : signed(gain, 2) + ' %'}</td></tr>`
          + (editing === r.symbol ? `<tr><td colspan="4"><form data-form="${esc(r.symbol)}">${fields(r)}<button class="qbtn primary">Spara</button><button type="button" class="qbtn ghost" data-remove>Ta bort ur portföljen</button><button type="button" class="qlink" data-graph>Visa graf</button></form></td></tr>` : '');
      }).join('')}</table>`;
    list.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => { editing = editing === b.dataset.edit ? null : b.dataset.edit; render(); }; });
    const form = list.querySelector('[data-form]');
    if (form) {
      const item = items.find((i) => i.symbol === form.dataset.form);
      form.onsubmit = (e) => {
        e.preventDefault();
        const v = read(form);
        if (!v) return void (el.querySelector('#pfmsg').textContent = 'Skriv antal och inköpspris med siffror.');
        Object.assign(item, v); editing = null; document.activeElement?.blur(); render(); save();
      };
      form.querySelector('[data-remove]').onclick = () => { items = items.filter((i) => i !== item); editing = null; render(); save(); };
      form.querySelector('[data-graph]').onclick = () => window.openStock(item.symbol, item.name, 'portfolio', 'Portfölj');
    }
  }

  window.onPortfolioShow = async () => {
    if (!built) build();
    ready = false; msg = ''; readLocal(); window.paper.reset(); render();
    await sync(); ready = true; render(); loadPrices();
    if (tab === 'league') window.League.show();
  };
  setInterval(() => { if (!document.hidden && !el.hidden && built) loadPrices(); }, 60000);
})();
