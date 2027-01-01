// Aktiebevakning: lägg till bolag och få alla nyheter om dem, med svensk sammanfattning och notiser.
// Varje konto har sin egen lista. Utan konto kan man söka och titta, och det gamla lösenordet öppnar den gamla listan.
(() => {
  const host = document.querySelector('#view-stocks');
  const $ = (s) => host.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rpc = (fn, args) => window.Terms.rpc(fn, args);
  const ERR = {
    forbidden: 'Fel lösenord.', locked: 'För många felaktiga försök. Vänta 15 minuter.', not_configured: 'Lösenordet är inte inställt än.',
    invalid: 'Skriv ett bolagsnamn eller en förkortning.', capacity: 'Det går inte att lägga till fler bolag just nu.', full: 'Du kan bevaka högst 15 aktier. Ta bort en först.', network: 'Kunde inte nå servern. Försök igen.',
  };

  const PASS_KEY = 'ma.admin';
  const readPass = () => { try { return sessionStorage.getItem(PASS_KEY) || localStorage.getItem(PASS_KEY) || null; } catch { return null; } };
  let pass = null, who = null, showGate = false;
  // me = inloggat konto, pass = det gamla lösenordet, guest = besökare
  const mode = () => (window.account.email ? 'me' : pass ? 'pass' : 'guest');
  const listCall = async () => {
    if (mode() === 'me') { await window.account.claim(); return window.account.rpc('ma_me_stocks'); }
    if (mode() === 'pass') return rpc('ma_stocks_list', { p_pass: pass });
    return { ok: true, stocks: [], news: [], digests: [] };
  };
  const removeCall = (id) => (mode() === 'me' ? window.account.rpc('ma_me_remove', { p_id: id }) : rpc('ma_stock_remove', { p_pass: pass, p_id: id }));
  const toProfile = () => window.showView('profile');
  let cal = null, calIndex = 'OMXS30', calQuery = '', calMax = 30, stocks = [], news = [], digests = [], hour = 18;
  let dateTries = 0, loaded = false, selected = null, flash = '', pushOn = false, timer = null;

  let quotes = {}, results = null, searching = false, quoteTimer = null, searchTimer = null, searchNo = 0, query = '';

  // Sökning, tillägg och kurser går via funktionen ma-quote (kurser från Yahoo Finance)
  async function quoteApi(body) {
    const C = window.CONFIG;
    try {
      const r = await fetch(C.SUPABASE_URL + '/functions/v1/ma-quote', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(mode() === 'me' ? { token: await window.account.token() } : mode() === 'pass' ? { pass } : {}), ...body }) });
      return await r.json();
    } catch { return { ok: false, error: 'network' }; }
  }
  async function loadQuotes() {
    clearTimeout(quoteTimer);
    if (!loaded || host.hidden || mode() === 'guest') return;
    if (!document.hidden && stocks.length) {
      const r = await quoteApi({});
      if (r.ok) { quotes = r.quotes; render(); if (open) { loadChart(); loadReturns(); loadKeys(); loadPeers(); } }
    }
    quoteTimer = setTimeout(loadQuotes, 60000);
  }
  const num = (v) => v.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const day = (d) => new Date(d).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' });
  const priceHtml = (q) => {
    if (!q || q.price == null) return '<span class="smuted">–</span>';
    const c = q.change;
    return `<b>${num(q.price)}</b> <span class="smuted">${esc(q.currency)}</span>` +
      (c == null ? '' : ` <span class="${c > 0 ? 'sup' : c < 0 ? 'sdown' : 'smuted'}">${c > 0 ? '+' : ''}${num(c)} %</span>`);
  };

  // ---------- kursgraf ----------
  const RANGES = [['1d', '1 dag'], ['5d', '1 v'], ['1mo', '1 mån'], ['3mo', '3 mån'], ['1y', '1 år'], ['5y', '5 år']];
  let open = null, range = '1mo';
  const charts = {}; // sparad historik per aktie och period

  // en sökträff som man tittar på utan att den är bevakad
  let preview = null;
  let trail = []; // aktier man klickat sig vidare från, så att Tillbaka går ett steg i taget
  const symbolOf = () => (open === 'preview' ? preview?.symbol : quotes[open]?.symbol);
  async function loadPreview() {
    const symbol = preview?.symbol;
    if (!symbol) return;
    const r = await quoteApi({ action: 'chart', symbol, range: '1d' }); // dagens kurs
    if (preview?.symbol !== symbol || !r.ok || !r.points.length) return;
    const last = r.points[r.points.length - 1];
    preview.quote = { symbol, price: last[1], change: r.prevClose ? ((last[1] - r.prevClose) / r.prevClose) * 100 : null, currency: r.currency };
    render();
  }

  // förändringen i procent över en periods kurser
  function periodChange(data, key) {
    if (!data?.ok || data.points.length < 2) return null;
    const base = key === '1d' && data.prevClose ? data.prevClose : data.points[0][1];
    return ((data.points[data.points.length - 1][1] - base) / base) * 100;
  }
  // hämtar de perioder som saknas, så att alla procenttal syns direkt
  async function loadReturns() {
    const symbol = symbolOf();
    if (!symbol) return;
    const missing = RANGES.map((r) => r[0]).filter((k) => k !== range && !charts[symbol + k]?.ok);
    if (!missing.length) return;
    await Promise.all(missing.map(async (k) => {
      const r = await quoteApi({ action: 'chart', symbol, range: k });
      if (r.ok) charts[symbol + k] = { ...r, at: Date.now() };
    }));
    if (symbolOf() === symbol) render();
  }
  function rangeButton(symbol, [k, label]) {
    const c = periodChange(charts[symbol + k], k);
    const value = c == null ? '–' : (c > 0 ? '+' : '') + c.toLocaleString('sv-SE', { maximumFractionDigits: Math.abs(c) >= 100 ? 0 : 1 }) + ' %';
    return `<button class="chip ${k === range ? 'active' : ''}" data-range="${k}" aria-pressed="${k === range}"><span>${label}</span><small class="${c > 0 ? 'sup' : c < 0 ? 'sdown' : ''}">${value}</small></button>`;
  }

  async function loadChart() {
    const symbol = symbolOf();
    if (!symbol) return;
    const key = symbol + range, old = charts[key];
    if (old?.ok && Date.now() - old.at < 60000) return;
    const r = await quoteApi({ action: 'chart', symbol, range });
    if (r.ok || !old?.ok) charts[key] = { ...r, at: Date.now() };
    render();
  }

  // ---------- jämför med en annan aktie ----------
  let cmp = null, cmpFor = null, cmpHits = null, cmpNo = 0, cmpTimer = null;
  async function loadCompare() {
    if (!cmp) return;
    const key = cmp.symbol + range, old = charts[key];
    if (old?.ok && Date.now() - old.at < 60000) return;
    const r = await quoteApi({ action: 'chart', symbol: cmp.symbol, range });
    if (r.ok || !old?.ok) charts[key] = { ...r, at: Date.now() };
    render();
  }
  const cmpHtml = () => cmp
    ? `<div class="cmpbar"><button class="chip active" id="cmpoff">× Sluta jämföra med ${esc(cmp.name)}</button></div>`
    : `<div class="cmpbar"><input id="cmpq" class="qinput" placeholder="Jämför med en annan aktie" aria-label="Jämför med en annan aktie" autocomplete="off"><div id="cmpres"></div><button class="chip" data-cmp="^OMX" data-name="OMXS30">+ OMXS30</button></div>`;
  function bindCompare() {
    const pick = (b) => { cmp = { symbol: b.dataset.cmp, name: b.dataset.name }; cmpHits = null; render(); loadCompare(); };
    host.querySelectorAll('[data-cmp]').forEach((b) => { b.onclick = () => pick(b); });
    const off = $('#cmpoff'), input = $('#cmpq');
    if (off) off.onclick = () => { cmp = null; render(); };
    if (input) input.oninput = () => {
      const q = input.value.trim(), no = ++cmpNo;
      clearTimeout(cmpTimer);
      if (!q) { $('#cmpres').innerHTML = ''; return; }
      cmpTimer = setTimeout(async () => {
        const r = await quoteApi({ action: 'search', q });
        const box = $('#cmpres');
        if (no !== cmpNo || !box) return;
        box.innerHTML = r.ok && r.results.length ? r.results.slice(0, 5).map((x) => `<button class="pfhit" data-cmp="${esc(x.symbol)}" data-name="${esc(x.name)}"><b>${window.logo(x.symbol, x.name)}${esc(x.name)}</b><span class="smuted">${esc(x.symbol)} · ${esc(x.exchange)}</span></button>`).join('') : '<p class="smuted">Ingen träff.</p>';
        box.querySelectorAll('[data-cmp]').forEach((b) => { b.onclick = () => pick(b); });
      }, 250);
    };
  }
  // båda i procent sedan periodens start; börser har olika tider, så den andra tas vid senaste värdet före varje punkt
  function drawCompare(data, other, names) {
    const el = $('#schart');
    if (!el) return;
    const a = data.points, o = other.points;
    let j = 0;
    const b = a.map((p) => { while (j + 1 < o.length && o[j + 1][0] <= p[0]) j++; return o[j][0] <= p[0] ? o[j][1] : null; });
    const first = b.findIndex((v) => v != null);
    if (first < 0 || a.length - first < 2) { el.innerHTML = '<div class="empty">Perioderna överlappar inte. Välj en längre period.</div>'; return; }
    const pa = a.slice(first).map((p) => (p[1] / a[first][1] - 1) * 100), pb = b.slice(first).map((v) => (v / b[first] - 1) * 100);
    const W = Math.max(280, el.clientWidth), H = 220, L = 2, R = 52, T = 10, B = 24;
    let lo = Math.min(0, ...pa, ...pb), hi = Math.max(0, ...pa, ...pb);
    const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
    const x = (i) => L + (i / (pa.length - 1)) * (W - L - R), y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const line = (s) => s.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join('');
    const tick = (v) => `<line class="cgrid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="ctick" x="${W - R + 6}" y="${y(v) + 4}">${v > 0 ? '+' : ''}${v.toLocaleString('sv-SE', { maximumFractionDigits: hi - lo < 10 ? 1 : 0 })} %</text>`;
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Jämförelse av kursutveckling">
      ${[lo + pad, 0, hi - pad].filter((v, i, all) => i === 1 || Math.abs(y(v) - y(0)) > 14).map(tick).join('')}
      <path class="cline" d="${line(pa)}"/><path class="cline2" d="${line(pb)}"/>
      <text class="ctick" x="${L}" y="${H - 6}">${esc(stamp(a[first][0], data.zone))}</text>
      <text class="ctick" x="${W - R}" y="${H - 6}" text-anchor="end">${esc(stamp(a[a.length - 1][0], data.zone))}</text></svg>`;
    const read = $('#cread');
    const show = (i) => { read.innerHTML = `<div class="clegend"><span><i></i>${esc(names[0])} ${pct(pa[i])}</span><span><i></i>${esc(names[1])} ${pct(pb[i])}</span></div>`; };
    show(pa.length - 1);
    const svg = el.querySelector('svg');
    svg.onpointermove = svg.onpointerdown = (e) => show(Math.round(Math.min(1, Math.max(0, (e.clientX - svg.getBoundingClientRect().left - L) / (W - L - R))) * (pa.length - 1)));
  }

  const keys = {}; // nyckeltal per aktie
  async function loadKeys() {
    const symbol = symbolOf();
    if (!cal) loadCal().then(() => { if (symbol && symbolOf() === symbol) render(); }); // rapportdatum för aktier man inte bevakar
    if (!symbol || (keys[symbol]?.ok && Date.now() - keys[symbol].at < 3600000)) return;
    const r = await quoteApi({ action: 'keys', symbol });
    keys[symbol] = { ...r, at: Date.now() };
    render();
  }

  const peers = {}; // konkurrenternas kurser per aktie
  async function loadPeers() {
    const symbol = symbolOf();
    if (!symbol || (peers[symbol]?.ok && Date.now() - peers[symbol].at < 60000)) return;
    const r = await quoteApi({ action: 'peers', symbol });
    if (r.ok || !peers[symbol]?.ok) peers[symbol] = { ...r, at: Date.now() };
    render();
  }

  function peerHtml(symbol) {
    const p = peers[symbol];
    if (!p) return '<div class="smuted">Hämtar konkurrenter…</div>';
    if (!p.ok) return '<div class="smuted">Kunde inte hämta konkurrenterna.</div>';
    if (!p.peers.length) return '<div class="smuted">Hittade inga noterade konkurrenter.</div>';
    return `<table class="ptable"><thead><tr><th>Bolag</th><th>Kurs</th><th>I dag</th></tr></thead><tbody>${p.peers.map((c) => `<tr>
      <td><button class="plink" data-peer="${esc(c.symbol)}" data-name="${esc(c.name)}">${window.logo(c.symbol, c.name)}${esc(c.name)} ›</button><span class="smuted">${esc(c.symbol)}</span></td>
      <td>${c.price == null ? '–' : num(c.price)}<span class="smuted">${esc(c.currency || '')}</span></td>
      <td class="${c.change > 0 ? 'sup' : c.change < 0 ? 'sdown' : ''}">${c.change == null ? '–' : pct(c.change)}</td></tr>`).join('')}</tbody></table>
      <p class="iqnote">Konkurrenterna är valda av AI och kan vara ofullständiga. ”I dag” är förändringen under senaste handelsdagen.</p>`;
  }

  const big = (v) => {
    const a = Math.abs(v), [d, unit] = a >= 1e9 ? [1e9, ' md'] : a >= 1e6 ? [1e6, ' mn'] : [1, ''];
    return (v / d).toLocaleString('sv-SE', { maximumFractionDigits: d === 1 ? 0 : 1 }) + unit;
  };

  function keyHtml(symbol) {
    const k = keys[symbol];
    if (!k) return '<div class="smuted">Hämtar nyckeltal…</div>';
    if (!k.ok) return '<div class="smuted">Kunde inte hämta nyckeltalen.</div>';
    const v = (n) => k.values[n]?.value;
    const cur = (n) => k.values[n]?.currency || '';
    const ratio = (n) => v(n) == null ? null : num(v(n));
    const money = (n) => v(n) == null ? null : `${big(v(n))} ${cur(n)}`;
    const share = (a, b) => v(a) == null || !(v(b) > 0) || cur(a) !== cur(b) ? null : num((v(a) / v(b)) * 100) + ' %';
    const debt = v('quarterlyTotalDebt'), cash = v('quarterlyCashCashEquivalentsAndShortTermInvestments');
    const shares = v('quarterlyOrdinarySharesNumber');
    const cap = shares && k.price ? shares * k.price : null;
    const sameCur = cur('quarterlyTotalDebt') === k.currency;
    const net = debt == null || cash == null ? null : debt - cash;
    const groups = [
      ['Värdering', [
        ['Börsvärde', cap == null ? null : `${big(cap)} ${k.currency}`, 'Aktiekurs × antal aktier'],
        ['Företagsvärde (EV)', cap == null || net == null || !sameCur ? null : `${big(cap + net)} ${k.currency}`, 'Börsvärde plus nettoskuld, förenklat'],
        ['P/E', ratio('quarterlyPeRatio'), 'Kurs / vinst per aktie vid senaste kvartalsslut'],
        ['EV/EBITDA', ratio('trailingEnterprisesValueEBITDARatio'), 'Företagsvärde / resultat före avskrivningar'],
        ['P/S', ratio('quarterlyPsRatio'), 'Börsvärde / omsättning vid senaste kvartalsslut'],
        ['P/B', ratio('quarterlyPbRatio'), 'Börsvärde / eget kapital vid senaste kvartalsslut'],
      ]],
      ['Resultat, senaste 12 mån', [
        ['Omsättning', money('trailingOperatingRevenue'), ''],
        ['Rörelsemarginal', share('trailingOperatingIncome', 'trailingOperatingRevenue'), 'Rörelseresultat / omsättning'],
        ['Nettoresultat', money('trailingNetIncome'), ''],
        ['Nettomarginal', share('trailingNetIncome', 'trailingOperatingRevenue'), 'Nettoresultat / omsättning'],
        ['Vinst per aktie', v('trailingNetIncome') == null || !shares ? null : `${num(v('trailingNetIncome') / shares)} ${cur('trailingNetIncome')}`, 'Nettoresultat / antal aktier'],
        ['Avkastning på eget kapital', share('trailingNetIncome', 'quarterlyStockholdersEquity'), 'Nettoresultat / eget kapital'],
      ]],
      ['Balans och utdelning', [
        ['Nettoskuld', net == null ? null : `${big(net)} ${cur('quarterlyTotalDebt')}`, 'Skulder minus kassa. Minus betyder nettokassa'],
        ['Direktavkastning', k.price ? num((k.dividend / k.price) * 100) + ' %' : null, 'Utdelning senaste 12 mån / kurs'],
      ]],
    ];
    return groups.map(([title, rows]) => {
      const html = rows.filter((r) => r[1] != null).map(([name, value, help]) => `<div class="kt"><div>${name}${help ? `<span class="smuted">${help}</span>` : ''}</div><b>${esc(value)}</b></div>`).join('');
      return html ? `<h4 class="kth">${title}</h4>${html}` : '';
    }).join('') || '<div class="smuted">Inga nyckeltal finns för den här aktien.</div>';
  }

  const stamp = (t, zone) => {
    const d = new Date(t), o = range === '1d' ? { hour: '2-digit', minute: '2-digit' } : range === '5d' ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
      : range === '5y' || range === '1y' ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' };
    try { return d.toLocaleString('sv-SE', { ...o, timeZone: zone }); } catch { return d.toLocaleString('sv-SE', o); }
  };
  const pct = (v) => (v > 0 ? '+' : '') + num(v) + ' %';

  // Ritar linjen i verklig bredd så att texten blir lika stor på alla skärmar. Punkterna läggs jämnt, så helger blir inga hål.
  function drawChart(data) {
    const el = $('#schart');
    if (!el) return;
    const pts = data.points, W = Math.max(280, el.clientWidth), H = 220, L = 2, R = 52, T = 10, B = 24;
    const vals = pts.map((p) => p[1]);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const prev = range === '1d' ? data.prevClose : null;
    if (prev != null) { lo = Math.min(lo, prev); hi = Math.max(hi, prev); }
    const pad = (hi - lo) * 0.08 || hi * 0.01 || 1; lo -= pad; hi += pad;
    const x = (i) => L + (pts.length < 2 ? 0 : (i / (pts.length - 1)) * (W - L - R));
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join('');
    const grid = [0.1, 0.5, 0.9].map((f) => { const v = lo + (hi - lo) * f; return `<line class="cgrid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="ctick" x="${W - R + 6}" y="${y(v) + 4}">${v.toLocaleString('sv-SE', { maximumFractionDigits: hi - lo < 10 ? 2 : 0 })}</text>`; }).join('');
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Kursgraf">
      ${grid}
      ${prev != null ? `<line class="cprev" x1="${L}" x2="${W - R}" y1="${y(prev)}" y2="${y(prev)}"/>` : ''}
      <path class="carea" d="${line}L${x(pts.length - 1)} ${H - B}L${L} ${H - B}Z"/>
      <path class="cline" d="${line}"/>
      <line id="ccross" class="ccross" y1="${T}" y2="${H - B}" visibility="hidden"/>
      <circle id="cdot" class="cdot" r="4.5" cx="${x(pts.length - 1)}" cy="${y(vals[vals.length - 1])}"/>
      <text class="ctick" x="${L}" y="${H - 6}">${esc(stamp(pts[0][0], data.zone))}</text>
      <text class="ctick" x="${W - R}" y="${H - 6}" text-anchor="end">${esc(stamp(pts[pts.length - 1][0], data.zone))}</text>
    </svg>`;
    const svg = el.querySelector('svg'), cross = svg.querySelector('#ccross'), dot = svg.querySelector('#cdot'), read = $('#cread'), rest = read.innerHTML;
    const show = (i) => {
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(vals[i]));
      read.textContent = `${stamp(pts[i][0], data.zone)}: ${num(vals[i])} ${data.currency}`;
    };
    svg.onpointermove = svg.onpointerdown = (e) => {
      const f = (e.clientX - svg.getBoundingClientRect().left - L) / (W - L - R);
      show(Math.round(Math.min(1, Math.max(0, f)) * (pts.length - 1)));
    };
    svg.onpointerleave = (e) => {
      if (e.pointerType === 'touch') return; // låt värdet ligga kvar efter ett tryck
      cross.setAttribute('visibility', 'hidden'); dot.setAttribute('cx', x(pts.length - 1)); dot.setAttribute('cy', y(vals[vals.length - 1])); read.innerHTML = rest;
    };
  }

  // ---------- rapportkalender ----------
  const isoToday = () => new Date().toLocaleDateString('sv-SE');
  const daysTo = (d) => Math.round((new Date(d + 'T00:00') - new Date(isoToday() + 'T00:00')) / 864e5);
  const inDays = (d) => { const n = daysTo(d); return n === 0 ? 'i dag' : n === 1 ? 'i morgon' : `om ${n} dagar`; };
  const upcoming = () => stocks.filter((s) => s.report && s.report >= isoToday()).sort((a, b) => a.report.localeCompare(b.report));

  // ---------- alla bolag i OMXS30 och S&P 500 ----------
  async function loadCal() {
    if (cal && Date.now() - cal.at < 600000) return;
    const r = await rpc('ma_index_reports_open', {});
    if (r.ok) { cal = { ...r, at: Date.now() }; renderCal(); }
  }

  const MINE = 'Bevakade';
  function mineRows() {
    const q = calQuery.trim().toLowerCase();
    const rows = [...upcoming(), ...stocks.filter((s) => !upcoming().includes(s))].filter((s) => !q || s.name.toLowerCase().includes(q) || (quotes[s.id]?.symbol || '').toLowerCase().startsWith(q));
    if (!rows.length) return `<p class="iqnote">${q ? 'Inget bolag matchar.' : !stocks.length ? (mode() === 'guest' ? 'Logga in för att bevaka aktier.' : 'Du bevakar inga aktier än.') : ''}</p>`;
    return rows.map((s) => {
      const has = upcoming().includes(s);
      return `<div class="kt"><div>${quotes[s.id]?.symbol ? `<button class="rlink" data-rep="${esc(quotes[s.id].symbol)}" data-name="${esc(s.name)}">${window.logo(quotes[s.id].symbol, s.name)}${esc(s.name)} ›</button>` : esc(s.name)}<span class="smuted">${!has ? 'inget datum än' : inDays(s.report) + (s.reportConfirmed === false ? ' · preliminärt' : '')}</span></div><b>${has ? day(s.report + 'T12:00') : '–'}</b></div>`;
    }).join('');
  }

  function calRows() {
    if (calIndex === MINE) return mineRows();
    if (!cal) return '<p class="iqnote">Hämtar…</p>';
    const q = calQuery.trim().toLowerCase();
    const rows = cal.rows.filter((r) => r[0] === calIndex && r[2] >= isoToday() && (!q || r[1].toLowerCase().includes(q) || r[4].toLowerCase().startsWith(q)));
    if (!rows.length) return `<p class="iqnote">${q ? 'Inget bolag matchar.' : 'Datumen hämtas i omgångar, titta igen om en stund.'}</p>`;
    return rows.slice(0, calMax).map((r) => `<div class="kt"><div><button class="rlink" data-rep="${esc(r[4])}" data-name="${esc(r[1])}">${window.logo(r[4], r[1])}${esc(r[1])} ›</button><span class="smuted">${inDays(r[2])}${r[3] ? '' : ' · preliminärt'}</span></div><b>${day(r[2] + 'T12:00')}</b></div>`).join('')
      + (rows.length > calMax ? `<button class="qlink" id="scalmore">Visa fler (${rows.length - calMax} till)</button>` : '')
      + (cal.left ? `<p class="iqnote">${cal.left} bolag är inte hämtade än.</p>` : '');
  }

  // ritar bara om listan, så att sökrutan behåller markören
  function renderCal() {
    const el = $('#scal');
    if (!el) return;
    el.innerHTML = calRows();
    const more = $('#scalmore');
    if (more) more.onclick = () => { calMax += 50; renderCal(); };
    el.querySelectorAll('[data-rep]').forEach((b) => { b.onclick = () => { trail = []; show(b.dataset.rep, b.dataset.name); }; });
  }

  function bindCal() {
    renderCal();
    host.querySelectorAll('[data-cal]').forEach((b) => { b.onclick = () => { calIndex = b.dataset.cal; calMax = 30; render(); }; });
    const input = $('#scalq');
    if (input) input.oninput = () => { calQuery = input.value; calMax = 30; renderCal(); };
  }

  function bigHtml() {
    return `<div class="sbiglist"><h3 class="qh">Kommande rapporter</h3>
      <div class="qchips">${['OMXS30', 'S&P 500', MINE].map((n) => `<button class="chip ${n === calIndex ? 'active' : ''}" data-cal="${n}" aria-pressed="${n === calIndex}">${n}</button>`).join('')}</div>
      <input id="scalq" class="qinput" placeholder="Sök bolag" aria-label="Sök i rapportlistan" value="${esc(calQuery)}">
      <div id="scal"></div>
      <p class="iqnote">Datum från Avanza, listorna från Wikipedia.</p></div>`;
  }

  // nästa rapport och utdelning, högt upp på aktiesidan
  function factsHtml(s, symbol) {
    if (!symbol) return '';
    const row = cal?.rows.find((r) => r[4] === symbol && r[2] >= isoToday());
    const own = s.report && s.report >= isoToday();
    const date = own ? s.report : row?.[2];
    const confirmed = own ? s.reportConfirmed !== false : !!row?.[3];
    const report = date
      ? `<b>${new Date(date + 'T12:00').toLocaleDateString('sv-SE', { day: 'numeric', month: 'long' })}</b><span class="smuted">${inDays(date)}${confirmed ? '' : ' · preliminärt'}</span>`
      : `<b>–</b><span class="smuted">${!cal ? 'Hämtar…' : s.preview ? 'inget datum' : 'hämtas inom tio minuter'}</span>`;
    const k = keys[symbol];
    const div = !k ? '<b>–</b><span class="smuted">Hämtar…</span>'
      : !k.ok ? '<b>–</b><span class="smuted">kunde inte hämtas</span>'
      : k.dividend > 0 ? `<b>${num(k.dividend)} ${esc(k.currency)}</b><span class="smuted">${k.price ? num((k.dividend / k.price) * 100) + ' % av kursen' : ''}</span>`
      : '<b>Ingen</b><span class="smuted">senaste året</span>';
    return `<div class="sfacts"><div><span class="smuted">Nästa rapport</span>${report}</div><div><span class="smuted">Utdelning, 12 mån</span>${div}</div></div>`;
  }

  // rita om grafen när bredden ändras (t.ex. när telefonen vrids)
  let width = window.innerWidth;
  window.addEventListener('resize', () => { if (window.innerWidth === width) return; width = window.innerWidth; if (open && $('#schart')) render(); });

  // uppdateringen sparas som stycken: rubrik, ingress och brödtext (äldre uppdateringar är ett enda stycke)
  function articleHtml(dg) {
    const parts = String(dg.summary).split('\n\n');
    const meta = `<p class="smuted">${day(dg.day)}${dg.price_line ? ' · ' + esc(dg.price_line) : ''}</p>`;
    if (parts.length < 3) return meta + `<p>${esc(dg.summary)}</p>`;
    const [title, lead, ...body] = parts;
    return `<article class="sarticle"><h4>${esc(title)}</h4>${meta}<p class="slead">${esc(lead)}</p>${body.map((p) => `<p>${esc(p)}</p>`).join('')}
      <p class="iqnote">Skriven av AI utifrån nyhetsrubriker och kursdata.</p></article>`;
  }

  function dailyHtml(s) {
    const dg = s.daily && digests.find((x) => x.stock_id === s.id);
    const hh = (h) => String(h).padStart(2, '0') + '.00';
    return `<div class="sdaily">
      <button class="chip ${s.daily ? 'active' : ''}" data-daily="${s.id}" aria-pressed="${!!s.daily}">${s.daily ? 'Daglig uppdatering på' : 'Daglig uppdatering'}</button>
      ${dg ? articleHtml(dg) : s.daily ? `<p class="smuted">Första uppdateringen kommer kl. ${hh(hour)}.</p>` : ''}
      ${s.daily && !pushOn ? '<p class="iqnote">Slå på aktienotiser under Profil → Notiser för att även få uppdateringen som notis.</p>' : ''}
    </div>`;
  }

  function bindDaily() {
    const setDaily = async (args) => {
      const all = { p_id: null, p_on: null, p_hour: null, ...args };
      const r = await (mode() === 'me' ? window.account.rpc('ma_me_daily', all) : rpc('ma_stock_daily_set', { p_pass: pass, ...all }));
      flash = r.ok ? '' : ERR[r.error] || ERR.network;
      await load();
    };
    host.querySelectorAll('[data-daily]').forEach((el) => { el.onclick = () => setDaily({ p_id: Number(el.dataset.daily), p_on: el.getAttribute('aria-pressed') !== 'true' }); });
  }

  function renderDetail(s) {
    const q = s.preview ? s.quote || { symbol: s.symbol } : quotes[s.id], data = q?.symbol ? charts[q.symbol + range] : null;
    const has = data?.ok && data.points.length > 1;
    let change = null;
    if (has) { const base = range === '1d' && data.prevClose ? data.prevClose : data.points[0][1]; change = ((data.points[data.points.length - 1][1] - base) / base) * 100; }
    const label = RANGES.find((r) => r[0] === range)[1];
    if (cmpFor !== q?.symbol) { cmpFor = q?.symbol; cmp = null; } // jämförelsen hör till aktien man tittar på
    const other = cmp ? charts[cmp.symbol + range] : null;
    const typing = document.activeElement?.id === 'cmpq' ? $('#cmpq').value : null;
    const list = news.filter((n) => n.stock_id === s.id);
    host.innerHTML = `
      <button class="qlink" id="sback">← ${trail.length ? 'Tillbaka till ' + esc(trail[trail.length - 1].name) : s.preview && results ? 'Tillbaka till sökningen' : 'Alla aktier'}</button>
      <h3 class="qh">${window.logo(q?.symbol, s.name, 'big')}${esc(s.name)}</h3>
      <div class="smuted sname2">${esc(q?.symbol || '')}</div>
      <div class="sbig">${priceHtml(q)}</div>
      ${factsHtml(s, q?.symbol)}
      ${flash ? `<p class="iqnote">${esc(flash)}</p>` : ''}
      ${s.preview ? `<button class="qbtn primary" id="swatch">${mode() === 'guest' ? 'Logga in för att bevaka' : '+ Lägg till i bevakningar'}</button><p class="iqnote">När du bevakar aktien får du nyheter och rapportdatum och kan slå på daglig uppdatering.</p>` : `<button class="chip sunwatch" id="sunwatch">× Ta bort från bevakningar</button>` + dailyHtml(s)}
      <div class="sgrid"><div>
      <div class="qchips sranges sperf">${RANGES.map((r) => rangeButton(q?.symbol, r)).join('')}</div>
      ${has ? cmpHtml() : ''}
      <div id="cread" class="cread">${change == null ? '' : `${label}: <span class="${change > 0 ? 'sup' : change < 0 ? 'sdown' : ''}">${pct(change)}</span>`}</div>
      <div id="schart">${has ? '' : `<div class="empty">${!q?.symbol ? 'Ingen kurs för den här bevakningen.' : !data ? 'Hämtar kursen…' : data.ok ? 'Ingen kurshistorik för perioden.' : 'Kunde inte hämta kursen.'}</div>`}</div>
      ${has && data.high52 != null && data.low52 != null ? `<div class="squote"><span>Högst 52 veckor</span><span>${num(data.high52)} ${esc(data.currency)}</span></div><div class="squote"><span>Lägst 52 veckor</span><span>${num(data.low52)} ${esc(data.currency)}</span></div>` : ''}
      </div>${q?.symbol ? `<aside><h3 class="qh speers">Konkurrenter</h3>${peerHtml(q.symbol)}</aside>` : ''}</div>
      ${q?.symbol ? `<h3 class="qh" style="font-size:20px;margin-top:20px">Nyckeltal</h3>${keyHtml(q.symbol)}` : ''}
      ${has ? `<details class="deep"><summary>Visa som tabell</summary><table class="stable">${data.points.slice(-60).reverse().map((p) => `<tr><td>${esc(stamp(p[0], data.zone))}</td><td>${num(p[1])}</td></tr>`).join('')}</table></details>` : ''}
      ${list.length ? '<h3 class="qh" style="font-size:20px;margin-top:20px">Nyheter</h3>' + list.map(newsCard).join('') : ''}`;
    if (has && cmp && other?.ok && other.points.length > 1) drawCompare(data, other, [s.name, cmp.name]);
    else if (has) drawChart(data);
    bindCompare();
    if (typing != null && $('#cmpq')) { $('#cmpq').value = typing; $('#cmpq').focus(); $('#cmpq').oninput(); }
    if (!s.preview) { bindDaily(); }
    const unwatch = $('#sunwatch');
    if (unwatch) unwatch.onclick = async () => { // tas bort direkt, utan fråga
      unwatch.disabled = true;
      const quote = quotes[s.id], symbol = quote?.symbol || s.symbol;
      const r = await removeCall(s.id);
      flash = r.ok ? '' : ERR[r.error] || ERR.network;
      // man står kvar på grafsidan, nu för en aktie man inte bevakar
      if (r.ok && symbol) { preview = { symbol, name: s.name, quote }; open = 'preview'; }
      else if (r.ok) { open = null; trail = []; }
      await load();
    };
    $('#sback').onclick = () => {
      const back = trail.pop();
      if (back?.view) { open = null; preview = null; window.showView(back.view); if (back.view === 'market') window.onMarketReturn(); return; }
      open = back ? back.open : null; preview = back ? back.preview : null;
      render(); window.scrollTo(0, 0);
      if (open) { loadChart(); loadReturns(); loadKeys(); loadPeers(); }
    };
    host.querySelectorAll('[data-peer]').forEach((el) => { el.onclick = () => {
      trail.push({ open, preview, name: s.name });
      show(el.dataset.peer, el.dataset.name);
    }; });
    const watch = $('#swatch');
    if (watch) watch.onclick = async () => {
      if (mode() === 'guest') return toProfile();
      watch.disabled = true;
      const r = await quoteApi({ action: 'add', symbol: s.symbol });
      flash = r.ok ? '' : ERR[r.error] || ERR.network;
      if (!r.ok) return render();
      await load();
      await loadQuotes();
      const added = stocks.find((x) => quotes[x.id]?.symbol === s.symbol);
      results = null; query = ''; selected = null; preview = null; open = added?.id ?? null;
      render();
      if (open) { loadChart(); loadReturns(); loadKeys(); loadPeers(); }
    };
    host.querySelectorAll('[data-range]').forEach((el) => { el.onclick = () => { range = el.dataset.range; render(); loadChart(); loadCompare(); }; });
  }

  // öppnar en aktie utifrån förkortningen, bevakad eller inte
  function show(symbol, name) {
    remember(symbol, name);
    const have = stocks.find((s) => quotes[s.id]?.symbol === symbol);
    preview = have ? null : { symbol, name };
    open = have ? have.id : 'preview'; flash = '';
    render(); window.scrollTo(0, 0);
    if (!have) loadPreview();
    loadChart(); loadReturns(); loadKeys(); loadPeers();
  }

  // en aktie som ska öppnas från en annan flik, t.ex. Börs; väntar tills listan är upplåst och hämtad
  let wanted = null;
  function openWanted() {
    if (!wanted || !loaded) return;
    const w = wanted; wanted = null;
    show(w.symbol, w.name);
  }
  window.openStock = (symbol, name, view, label) => {
    wanted = { symbol, name };
    trail = [{ view, name: label }]; open = null; preview = null;
    window.showView('stocks');
  };

  const newsCard = (n) => `
        <article class="card ncard">
          <div class="nmeta"><b>${esc(stocks.find((s) => s.id === n.stock_id)?.name || '')}</b><span>${esc(n.source)}</span><span>${ago(n.published)}</span></div>
          <a class="ntitle" href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>
          ${n.summary_sv ? `<p class="nsum">${esc(n.summary_sv)}</p>` : ''}
        </article>`;

  const forget = () => { pass = null; loaded = false; try { sessionStorage.removeItem(PASS_KEY); localStorage.removeItem(PASS_KEY); } catch {} };
  const ago = (d) => {
    const m = Math.max(1, Math.round((Date.now() - new Date(d)) / 60000));
    return m < 60 ? `${m} min sedan` : m < 1440 ? `${Math.round(m / 60)} h sedan` : `${Math.round(m / 1440)} d sedan`;
  };

  async function load() {
    const asked = who;
    const r = await listCall();
    if (asked !== who) return; // man har hunnit logga in eller ut
    if (!r.ok) { if (r.error === 'forbidden' && mode() === 'pass') { forget(); showGate = true; } flash = ERR[r.error] || ERR.network; return render(); }
    stocks = r.stocks; news = r.news; digests = r.digests || []; hour = r.hour ?? 18; loaded = true;
    if (!stocks.some((s) => s.id === selected)) selected = null;
    const ep = mode() === 'guest' ? null : await window.PushUtil.currentEndpoint();
    pushOn = !!ep && (mode() === 'me' ? await window.account.rpc('ma_me_push_on', { p_endpoint: ep }) : await rpc('ma_stock_push_on', { p_endpoint: ep })) === true;
    render();
    // En nyss tillagd aktie hämtas i bakgrunden: titta igen om en stund
    clearTimeout(timer);
    const noDate = stocks.some((s) => !s.report) && dateTries < 8; // datumet hämtas i bakgrunden
    const noNews = stocks.some((s) => !s.fetched);
    if (!stocks.some((s) => !s.report)) dateTries = 0;
    if (!host.hidden && (noNews || noDate)) timer = setTimeout(() => { if (noDate) dateTries++; load(); }, 8000);
  }

  function renderGate() {
    host.innerHTML = `
      <div class="card">
        <h3 class="qh">Den gamla listan</h3>
        <p class="qsub">Lås upp bevakningarna som lagts in med appens lösenord.</p>
        ${flash ? `<div class="gflash">${esc(flash)}</div>` : ''}
        <form id="sgate" autocomplete="off">
          <input id="spass" class="qinput" type="password" placeholder="Lösenord" aria-label="Lösenord" autocomplete="current-password">
          <label class="gremember"><input type="checkbox" id="skeep" checked> Kom ihåg på den här enheten</label>
          <button class="qbtn primary" type="submit">Lås upp</button>
        </form>
        <button class="qlink" id="sgateback">← Tillbaka</button>
      </div>`;
    $('#sgateback').onclick = () => { showGate = false; flash = ''; window.onStocksShow(); };
    $('#sgate').onsubmit = (e) => {
      e.preventDefault();
      pass = $('#spass').value;
      const keep = $('#skeep').checked;
      flash = ''; who = pass; loaded = false;
      load().then(() => { if (!loaded) return; showGate = false; try { (keep ? localStorage : sessionStorage).setItem(PASS_KEY, pass); } catch {} loadQuotes().then(openWanted); });
    };
  }

  // söker medan man skriver; bara träffrutan ritas om, så att markören och tangentbordet ligger kvar
  async function search() {
    const q = $('#sname')?.value.trim() || '', mine = ++searchNo;
    if (!q) { results = null; searching = false; return renderResults(); }
    searching = true; renderResults();
    const r = await quoteApi({ action: 'search', q });
    if (mine !== searchNo) return; // man har hunnit skriva vidare
    searching = false;
    results = r.ok ? r.results : null;
    if (!r.ok) { flash = ERR[r.error] || ERR.network; return render(); }
    renderResults();
  }

  let recentOpen = false;
  const recent = () => { try { const list = JSON.parse(localStorage.getItem('ma.recent')); return Array.isArray(list) ? list : []; } catch { return []; } };
  function remember(symbol, name) {
    if (!symbol) return;
    try { localStorage.setItem('ma.recent', JSON.stringify([{ symbol, name }, ...recent().filter((x) => x.symbol !== symbol)].slice(0, 8))); } catch {}
  }

  function renderRecent(el) {
    const list = recentOpen && !query.trim() ? recent() : [];
    el.innerHTML = list.length ? `<h4 class="kth">Senast besökta</h4>${list.map((x) => `
      <button class="sresult" data-sym="${esc(x.symbol)}"><b>${window.logo(x.symbol, x.name)}${esc(x.symbol)}</b><span>${esc(x.name)}</span><span></span></button>`).join('')}
      <button class="qlink" id="rclose">Stäng</button> <button class="qlink" id="rclear">Rensa listan</button>` : '';
    if (!list.length) return;
    $('#rclose').onclick = () => { recentOpen = false; renderResults(); };
    $('#rclear').onclick = () => { try { localStorage.removeItem('ma.recent'); } catch {} renderResults(); };
    el.querySelectorAll('.sresult').forEach((b) => { b.onclick = () => {
      trail = []; recentOpen = false;
      show(b.dataset.sym, list.find((x) => x.symbol === b.dataset.sym).name);
    }; });
  }

  function renderResults() {
    const el = $('#sresults');
    if (!el) return;
    if (!results && !searching) return renderRecent(el);
    el.innerHTML = results ? `${results.length ? results.map((x) => `
      <button class="sresult" data-sym="${esc(x.symbol)}"><b>${window.logo(x.symbol, x.name)}${esc(x.symbol)}</b><span>${esc(x.name)}</span><span class="smuted">${esc(x.exchange)}</span></button>`).join('') : `<div class="empty">${searching ? 'Söker…' : 'Ingen aktie hittades.'}</div>`}
      <button class="qlink" id="sclose">Stäng sökningen</button>` : searching ? '<div class="empty">Söker…</div>' : '';
    const close = $('#sclose');
    if (close) close.onclick = () => { clearTimeout(searchTimer); searchNo++; results = null; searching = false; query = ''; $('#sname').value = ''; renderResults(); };
    // en träff öppnar aktien; den bevakas först när man trycker på knappen där
    el.querySelectorAll('.sresult').forEach((b) => { b.onclick = () => {
      trail = [];
      show(b.dataset.sym, results.find((x) => x.symbol === b.dataset.sym)?.name || b.dataset.sym);
    }; });
  }

  function render() {
    if (showGate) return renderGate();
    if (!loaded) { host.innerHTML = `<div class="empty">${flash ? esc(flash) : 'Hämtar…'}</div>`; return; }
    const detail = open === 'preview' ? preview && { ...preview, preview: true } : open && stocks.find((s) => s.id === open);
    if (detail) return renderDetail(detail);
    open = null;
    const typed = query;
    const focused = document.activeElement?.id === 'sname';
    const calFocused = document.activeElement?.id === 'scalq';
    const shown = stocks.filter((s) => !selected || s.id === selected);
    const nameOf = (id) => stocks.find((s) => s.id === id)?.name || '';
    const list = news.filter((n) => !selected || n.stock_id === selected);
    const waiting = stocks.some((s) => !s.fetched && (!selected || s.id === selected));
    host.innerHTML = `<div class="sgrid slist"><div class="stop">
      ${flash ? `<div class="gflash">${esc(flash)}</div>` : ''}
      ${mode() === 'guest' ? `<div class="card"><h3 class="qh">Spara dina egna bevakningar</h3><p class="qsub">Du kan söka och titta på alla aktier. Logga in för att bevaka dem och få nyheter och notiser.</p><button class="qbtn primary" id="slogin">Logga in eller skapa konto</button><button class="qlink" id="sold">Har du det gamla lösenordet?</button></div>` : ''}
      <form id="sadd" class="tlinkrow" autocomplete="off">
        <input id="sname" class="qinput" placeholder="Namn eller förkortning, t.ex. VOLV-B" aria-label="Sök aktie" maxlength="60" value="${esc(typed)}">
        <button class="chip active" type="submit">Sök</button>
      </form>
      <div id="sresults"></div>
      <div class="qchips" style="margin-top:10px">
        ${stocks.length > 1 ? `<button class="chip ${selected ? '' : 'active'}" data-id="">Alla</button>` : ''}
        ${stocks.map((s) => `<button class="chip ${selected === s.id ? 'active' : ''}" data-id="${s.id}">${esc(s.name)}</button>`).join('')}
      </div>
      ${shown.length ? `<div class="squotes">${shown.map((s) => { const q = quotes[s.id]; return `
        <div class="squote"><button class="sopen" data-open="${s.id}" aria-label="Visa kursgraf för ${esc(s.name)}"><b>${window.logo(q?.symbol, s.name)}${esc(s.name)} ›</b><span class="smuted">${esc(q?.symbol || '')}${q?.time ? ' · ' + day(q.time) : ''}</span></button><div class="sright"><span>${priceHtml(q)}</span><button class="sx" data-del="${s.id}" aria-label="Sluta bevaka ${esc(s.name)}">×</button></div></div>`; }).join('')}</div>` : ''}
      </div><aside class="sside">${bigHtml()}</aside><div class="sfeed">
      <div>${list.length ? list.map(newsCard).join('') : `<div class="empty">${mode() === 'guest' ? 'Nyheter om dina bevakade aktier visas här.' : !stocks.length ? 'Lägg till ett bolag ovan.' : waiting ? 'Hämtar nyheter, det tar en liten stund…' : 'Inga nyheter den senaste veckan.'}</div>`}</div>
      <p class="iqnote">Kurserna kommer från Yahoo Finance, kan vara fördröjda och visar förändringen under senaste handelsdagen. Sammanfattningarna är AI-genererade från rubriken, inte från hela artikeln. Inget av detta är finansiell rådgivning.</p>
      ${mode() === 'pass' ? '<button class="qlink" id="slock">Lås</button>' : ''}</div></div>`;
    if (mode() === 'guest') { $('#slogin').onclick = toProfile; $('#sold').onclick = () => { showGate = true; flash = ''; render(); }; }

    bindCal();
    if (calFocused) $('#scalq').focus();
    loadCal();
    $('#sname').oninput = () => { query = $('#sname').value; clearTimeout(searchTimer); searchTimer = setTimeout(search, 250); if (!query.trim()) renderResults(); };
    $('#sname').onfocus = () => { recentOpen = true; renderResults(); };
    $('#sadd').onsubmit = (e) => { e.preventDefault(); clearTimeout(searchTimer); search(); };
    renderResults();
    if (focused) { const input = $('#sname'); input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    host.querySelectorAll('.chip[data-id]').forEach((b) => { b.onclick = () => { selected = Number(b.dataset.id) || null; render(); }; });
    host.querySelectorAll('[data-open]').forEach((el) => { el.onclick = () => { trail = []; open = Number(el.dataset.open); remember(quotes[open]?.symbol, stocks.find((s) => s.id === open)?.name); render(); window.scrollTo(0, 0); loadChart(); loadReturns(); loadKeys(); loadPeers(); }; });
    host.querySelectorAll('.sx').forEach((el) => { el.onclick = async () => {
      const id = Number(el.dataset.del);
      const r = await removeCall(id);
      flash = r.ok ? '' : ERR[r.error] || ERR.network;
      await load();
    }; });
    const lock = $('#slock');
    if (lock) lock.onclick = () => { forget(); window.onStocksShow(); };
  }

  window.onStocksHome = () => { recentOpen = false; wanted = null; open = null; preview = null; trail = []; results = null; searching = false; searchNo++; query = ''; clearTimeout(searchTimer); const f = $('#sname'); if (f) f.value = ''; }; // tillbaka från en enskild aktie till listan
  window.onStocksShow = () => {
    pass = readPass();
    const me = window.account.email || pass || 'guest';
    if (me !== who) { // nytt konto eller utloggad: börja om med en tom sida
      who = me; loaded = false; flash = ''; showGate = false; stocks = []; news = []; digests = []; quotes = {}; selected = null; open = null; preview = null; results = null; query = '';
    }
    render();
    if (loaded) openWanted();
    load().then(loadQuotes).then(openWanted);
  };
})();
