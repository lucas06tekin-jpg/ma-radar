// Fliken Börs: index, valutor, räntor och råvaror, vinnare och förlorare på Stockholmsbörsen samt branschindex.
(() => {
  const el = document.querySelector('#view-market');
  const C = window.CONFIG;
  const SEGS = [['large', 'Large Cap'], ['mid', 'Mid Cap'], ['small', 'Small Cap'], ['all', 'Alla']];
  const PAGES = { large: 'Large Cap', mid: 'Mid Cap', small: 'Small Cap', firstnorth: 'First North', spotlight: 'Spotlight' };
  let data = null, seg = 'large', failed = false, at = 0;
  let open = null, range = '1mo';
  let listView = 'price', sector = '';
  let page = 'overview', listQuery = '', sortKey = 'name', sortDir = 1, backY = 0; // översikt eller en lista (large, mid, small)
  const charts = {}; // sparad historik per index och period

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, d = 2) => v.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d });
  const sign = (v) => (v > 0 ? '+' : '') + num(v);
  const dir = (v) => (v > 0 ? 'sup' : v < 0 ? 'sdown' : '');

  // indexen går att trycka på för graf och nyckelsiffror
  const SYMBOLS = { OMXSPI: '^OMXSPI', OMXS30: '^OMX', 'S&P 500': '^GSPC', Nasdaq: '^IXIC', DAX: '^GDAXI', 'FTSE 100': '^FTSE' };
  const tile = (i) => SYMBOLS[i.name] ? button(i, 'button', `class="mtile mbtn ${open === SYMBOLS[i.name] ? 'open' : ''}" data-index="${SYMBOLS[i.name]}" aria-expanded="${open === SYMBOLS[i.name]}"`) : button(i, 'div', 'class="mtile"');
  const button = (i, tag, attrs) => `
    <${tag} ${attrs}>
      <span>${i.name}</span>
      <b>${num(i.price, i.kind === 'fx' || i.kind === 'rate' ? 2 : i.price > 1000 ? 0 : 2)}${i.kind === 'rate' ? ' %' : ''}</b>
      <span class="${dir(i.change)}">${i.change == null ? '–' : sign(i.change) + (i.kind === 'rate' ? ' p.e.' : ' %')}</span>
    </${tag}>`;

  const pct = (now, then) => ((now - then) / then) * 100;
  // nyckelsiffror räknade på ett års dagliga stängningskurser
  function facts() {
    const year = charts[open + '1y'];
    if (!year?.ok || year.points.length < 2) return year && !year.ok ? '<p class="smuted">Kunde inte hämta nyckelsiffrorna.</p>' : '';
    const p = year.points, last = p[p.length - 1][1], vals = p.map((x) => x[1]);
    const since = (days) => { const limit = p[p.length - 1][0] - days * 864e5; const old = [...p].reverse().find((x) => x[0] <= limit) || p[0]; return pct(last, old[1]); };
    const thisYear = new Date(p[p.length - 1][0]).getFullYear();
    const before = [...p].reverse().find((x) => new Date(x[0]).getFullYear() < thisYear);
    const change = (label, v) => `<div class="kt"><span>${label}</span><b class="${dir(v)}">${sign(v)} %</b></div>`;
    const value = (label, v) => `<div class="kt"><span>${label}</span><b>${num(v)}</b></div>`;
    return `<div class="mfacts">
      ${value('Senast', last)}${value('Föregående stängning', p[p.length - 2][1])}
      ${change('1 vecka', since(7))}${change('1 månad', since(30))}
      ${before ? change('I år', pct(last, before[1])) : ''}${change('1 år', pct(last, p[0][1]))}
      ${value('Högsta stängning, 1 år', Math.max(...vals))}${value('Lägsta stängning, 1 år', Math.min(...vals))}
    </div>`;
  }

  function panel(items) {
    const item = items.find((i) => SYMBOLS[i.name] === open);
    if (!item) return '';
    const d = charts[open + range], has = d?.ok && d.points.length > 1;
    const change = has ? pct(d.points[d.points.length - 1][1], range === '1d' && d.prevClose ? d.prevClose : d.points[0][1]) : null;
    return `<div class="ipanel">
      <div class="ihead"><h3 class="qh">${item.name}</h3><button class="qlink mclose">Stäng</button></div>
      <div class="qchips sranges">${window.indexChart.RANGES.map(([k, v]) => `<button class="chip ${k === range ? 'active' : ''}" data-mrange="${k}" aria-pressed="${k === range}">${v}</button>`).join('')}</div>
      <div class="cread mread">${change == null ? '' : `${window.indexChart.RANGES.find((r) => r[0] === range)[1]}: <span class="${dir(change)}">${sign(change)} %</span>`}</div>
      <div class="mchart">${has ? '' : `<div class="empty">${!d ? 'Hämtar grafen…' : d.ok ? 'Ingen historik för perioden.' : 'Kunde inte hämta grafen.'}</div>`}</div>
      ${facts()}
    </div>`;
  }

  async function loadChart() {
    if (!open) return;
    const symbol = open;
    await Promise.all([...new Set([range, '1y'])].map(async (r) => {
      const old = charts[symbol + r];
      if (old?.ok && Date.now() - old.at < 5 * 60000) return;
      const res = await window.indexChart.api({ action: 'indexchart', symbol, range: r });
      if (res.ok || !old?.ok) charts[symbol + r] = { ...res, at: Date.now() };
    }));
    render();
  }

  const table = (title, rows) => `
    <div>
      <h3 class="kth">${title}</h3>
      ${rows.length ? `<table class="ptable"><tr><th>Aktie</th><th>+/- %</th><th>Senast</th></tr>${rows.map((r) => `
        <tr><td>${stockLink(r)}</td><td class="${dir(r.change)}">${sign(r.change)}</td><td>${num(r.price)}</td></tr>`).join('')}</table>` : '<p class="smuted">Inga aktier.</p>'}
    </div>`;

  // alla aktier i ett segment; rubrikerna sorterar, tryck en gång till för omvänd ordning
  function renderList() {
    const box = el.querySelector('#mlist');
    if (!box) return;
    const q = listQuery.trim().toLowerCase();
    const rows = (data.list || []).filter((r) => r.segment === page && (!sector || r.sector === sector) && (!q || r.name.toLowerCase().includes(q) || r.symbol.toLowerCase().startsWith(q)));
    rows.sort((a, b) => {
      if (sortKey === 'name') return sortDir * a.name.localeCompare(b.name, 'sv');
      if (a[sortKey] == null || b[sortKey] == null) return (a[sortKey] == null) - (b[sortKey] == null); // utan värde sist
      return sortDir * (a[sortKey] - b[sortKey]);
    });
    const head = (key, label) => `<th aria-sort="${sortKey === key ? (sortDir > 0 ? 'ascending' : 'descending') : 'none'}"><button class="msort" data-sort="${key}">${label}${sortKey === key ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`;
    const or = (v, f) => (v == null ? '–' : f(v));
    const cols = listView === 'price'
      ? [['change', '+/- %', (r) => `<td class="${dir(r.change)}">${or(r.change, sign)}</td>`], ['price', 'Senast', (r) => `<td>${or(r.price, num)}</td>`]]
      : [['mcap', 'Börsvärde, md', (r) => `<td>${or(r.mcap, (v) => num(v / 1e9, 1))}</td>`], ['pe', 'P/E', (r) => `<td>${or(r.pe, (v) => num(v, 1))}</td>`], ['dy', 'Direktavk.', (r) => `<td>${or(r.dy, (v) => num(v * 100, 1) + ' %')}</td>`]];
    box.innerHTML = rows.length ? `<p class="smuted">${rows.length} aktier</p><table class="ptable"><tr>${head('name', 'Aktie')}${cols.map(([k, label]) => head(k, label)).join('')}</tr>${rows.map((r) => `
      <tr><td>${stockLink(r)}</td>${cols.map((c) => c[2](r)).join('')}</tr>`).join('')}</table>` : '<p class="smuted">Inga aktier matchar.</p>';
    box.querySelectorAll('[data-sort]').forEach((b) => { b.onclick = () => {
      const key = b.dataset.sort;
      if (key === sortKey) sortDir = -sortDir; else { sortKey = key; sortDir = key === 'name' ? 1 : -1; }
      renderList();
    }; });
    bindStocks(box);
  }

  const stockLink = (r) => `<button class="rlink" data-stock="${esc(r.symbol)}" data-name="${esc(r.name)}">${window.logo(r.symbol, r.name)}${esc(r.name)} ›</button>`;
  const bindStocks = (scope) => scope.querySelectorAll('[data-stock]').forEach((b) => { b.onclick = () => { backY = window.scrollY; window.openStock(b.dataset.stock, b.dataset.name, 'market', 'Börs'); }; });
  window.onMarketReturn = () => window.scrollTo(0, backY); // tillbaka till samma ställe i listan

  function render() {
    subnav.forEach((b) => {
      const on = b.dataset.page === page;
      b.classList.toggle('active', on);
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    if (!data) {
      el.innerHTML = `<div class="empty">${failed ? 'Kunde inte hämta börsen. Försök igen om en stund.' : 'Hämtar börsen…'}</div>`;
      return;
    }
    const hadFocus = document.activeElement?.id === 'mq';
    if (window.marketPages[page]) {
      if (el.dataset.page === page && el.contains(document.activeElement)) return; // stör inte den som skriver
      el.dataset.page = page;
      return window.marketPages[page](el, data);
    }
    el.dataset.page = page;
    if (page !== 'overview') return renderPage(hadFocus);
    const s = data.segments[seg], total = s.up + s.down + s.flat;
    const when = data.time ? new Date(data.time).toLocaleDateString('sv-SE', { day: 'numeric', month: 'long' }) : '';
    el.innerHTML = `
      <h2 class="qh">Börsen idag</h2>
      <p class="qsub">${when ? `Senaste handelsdag ${when}. ` : ''}Kurserna kan vara fördröjda.</p>
      ${data.tiles.map((g) => `<h3 class="kth">${g.title}</h3><div class="mtiles">${g.items.map(tile).join('')}</div>${panel(g.items)}`).join('')}
      <div class="qchips msegs">${SEGS.map(([k, v]) => `<button class="chip ${k === seg ? 'active' : ''}" data-seg="${k}" aria-pressed="${k === seg}">${v}</button>`).join('')}</div>
      ${total ? `
      <div class="mcols">${table('Vinnare', s.winners)}${table('Förlorare', s.losers)}</div>
      <h3 class="kth">Börstempen</h3>
      <div class="mtemp" role="img" aria-label="${s.up} aktier upp, ${s.flat} oförändrade, ${s.down} ned">
        <i style="flex:${s.up};background:var(--good)"></i><i style="flex:${s.flat};background:var(--line)"></i><i style="flex:${s.down};background:var(--bad)"></i>
      </div>
      <div class="mlegend"><span class="sup">${s.up} upp (${Math.round((s.up / total) * 100)} %)</span><span class="smuted">${s.flat} oförändrade</span><span class="sdown">${s.down} ned (${Math.round((s.down / total) * 100)} %)</span></div>`
      : '<p class="smuted">Bolagslistan hämtas fortfarande. Titta igen om en stund.</p>'}
      <h3 class="kth">Branschindex, Stockholm</h3>
      <table class="ptable"><tr><th>Bransch</th><th>+/- %</th><th>Senast</th></tr>${data.sectors.map((b) => `
        <tr><td>${b.name}</td><td class="${dir(b.change)}">${b.change == null ? '–' : sign(b.change)}</td><td>${num(b.price)}</td></tr>`).join('')}</table>`;
    bindStocks(el);
    el.querySelectorAll('[data-index]').forEach((b) => { b.onclick = () => { open = open === b.dataset.index ? null : b.dataset.index; render(); loadChart(); }; });
    el.querySelectorAll('[data-mrange]').forEach((b) => { b.onclick = () => { range = b.dataset.mrange; render(); loadChart(); }; });
    const close = el.querySelector('.mclose');
    if (close) close.onclick = () => { open = null; render(); };
    if (open) window.indexChart.plot(el.querySelector('.mchart'), el.querySelector('.mread'), charts[open + range], range);
    el.querySelectorAll('[data-seg]').forEach((b) => { b.onclick = () => { seg = b.dataset.seg; render(); }; });
  }

  // en egen sida per börsvärdesklass
  function renderPage(hadFocus) {
    el.innerHTML = `
      <h2 class="qh">${PAGES[page]}</h2>
      <p class="qsub">${['firstnorth', 'spotlight'].includes(page) ? `Alla aktier på ${PAGES[page]} i Sverige. Små bolag handlas ofta glest och kursen kan svänga kraftigt.` : `Alla aktier på Stockholmsbörsen i ${PAGES[page]}.`} Kurserna kan vara fördröjda.</p>
      <input id="mq" class="qinput" placeholder="Sök bolag" aria-label="Sök i aktielistan" value="${esc(listQuery)}">
      <div class="qchips">${[['price', 'Kurs'], ['facts', 'Nyckeltal']].map(([k, v]) => `<button class="chip ${k === listView ? 'active' : ''}" data-view2="${k}" aria-pressed="${k === listView}">${v}</button>`).join('')}</div>
      <select ${(data.list || []).some((r) => r.segment === page && r.sector) ? '' : 'hidden'} id="msector" class="qinput" aria-label="Bransch"><option value="">Alla branscher</option>${[...new Set((data.list || []).filter((r) => r.segment === page && r.sector).map((r) => r.sector))].sort((a, b) => a.localeCompare(b, 'sv')).map((s) => `<option ${s === sector ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
      <div id="mlist"></div>`;
    el.querySelectorAll('[data-view2]').forEach((b) => { b.onclick = () => { listView = b.dataset.view2; sortKey = 'name'; sortDir = 1; renderPage(false); }; });
    el.querySelector('#msector').onchange = (e) => { sector = e.target.value; renderList(); };
    const input = el.querySelector('#mq');
    if (hadFocus) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    input.oninput = () => { listQuery = input.value; renderList(); };
    renderList();
  }

  const subnav = document.querySelectorAll('.subnav button');
  const goTo = (p) => { page = p; sector = ''; listQuery = ''; sortKey = 'name'; sortDir = 1; render(); window.scrollTo(0, 0); };
  subnav.forEach((b) => { b.onclick = () => goTo(b.dataset.page); });
  window.onMarketHome = () => { page = 'overview'; };

  async function load() {
    if (Date.now() - at < 60000) return;
    at = Date.now();
    try {
      const r = await (await fetch(C.SUPABASE_URL + '/functions/v1/ma-market', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: '{}' })).json();
      if (!r.ok) throw new Error();
      data = r; failed = false;
    } catch { failed = true; at = 0; } // vid fel står senaste siffrorna kvar
    render();
    loadChart();
  }

  let width = window.innerWidth;
  window.addEventListener('resize', () => { if (window.innerWidth !== width) { width = window.innerWidth; if (open && !el.hidden) render(); } });

  window.onMarketShow = () => { render(); load(); };
  setInterval(() => { if (!document.hidden && !el.hidden) load(); }, 5 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !el.hidden) load(); });
})();
