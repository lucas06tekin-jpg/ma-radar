// Mobilens meny längst ned, vilka flikar som visas överst och sökningen som nås från alla sidor.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const GROUPS = [
    { id: 'home', label: 'Idag', views: ['home'], icon: '<path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>' },
    { id: 'stocks', label: 'Aktier', views: ['stocks', 'market', 'news'], icon: '<path d="M4 4v16h16M7 15l4-4 3 3 5-6"/>' },
    { id: 'portfolio', label: 'Portfölj', views: ['portfolio'], icon: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>' },
    { id: 'jobs', label: 'Jobb', views: ['jobs'], icon: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M8 13h8M8 17h5"/>' },
    { id: 'more', label: 'Mer', views: ['deals', 'quiz', 'interview', 'glossary'], icon: '<path d="M4 7h16M4 12h16M4 17h16"/>' },
  ];
  const on = (v) => v === 'home' || window.features.has(v);
  const last = {}; // senast besökta sidan i varje grupp
  let current = 'home';

  const bar = document.createElement('nav');
  bar.className = 'bnav';
  bar.setAttribute('aria-label', 'Huvudmeny');
  bar.innerHTML = GROUPS.map((g) => `<button data-g="${g.id}">${svg(g.icon)}<span>${g.label}</span></button>`).join('');
  document.body.appendChild(bar);

  function update(view = current) {
    current = view;
    const group = GROUPS.find((g) => g.views.includes(view)); // profilen hör inte till någon
    if (group) last[group.id] = view;
    bar.querySelectorAll('button').forEach((b) => {
      const g = GROUPS.find((x) => x.id === b.dataset.g);
      b.hidden = !g.views.some(on);
      b.classList.toggle('active', g === group);
      b.setAttribute('aria-current', g === group ? 'page' : 'false');
    });
    // på mobilen visar den övre raden bara sidorna i samma del, och inget om det bara finns en
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('offgroup', !group || !group.views.includes(t.dataset.view)));
    document.body.classList.toggle('single', !group || group.views.filter(on).length < 2);
    const search = $('#searchbtn');
    if (search) search.hidden = !window.features.has('stocks');
  }
  window.updateNav = update;

  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-g]');
    if (!b) return;
    const g = GROUPS.find((x) => x.id === b.dataset.g);
    const views = g.views.filter(on);
    // Aktier går alltid till listan; i Mer kommer man tillbaka dit man var
    const view = g.id === 'more' && views.includes(last.more) ? last.more : views[0];
    if (view === 'stocks' && window.onStocksHome) window.onStocksHome();
    if (view === 'market' && window.onMarketHome) window.onMarketHome();
    window.showView(view);
  });

  // en filterrad som ritas om vid ett tryck ska stå kvar där man svepte den
  const chipRows = () => document.querySelectorAll('main:not([hidden]) .qchips');
  document.addEventListener('click', (e) => {
    const row = e.target.closest?.('.qchips');
    if (!row) return;
    const i = [...chipRows()].indexOf(row), left = row.scrollLeft;
    if (i >= 0 && left) setTimeout(() => { const now = chipRows()[i]; if (now) now.scrollLeft = left; });
  }, true);

  // ---------- sök ----------
  const NAMES = { home: 'Idag', stocks: 'Aktier', market: 'Börs', news: 'Nyheter', deals: 'Affärer', portfolio: 'Portfölj', jobs: 'Jobb', quiz: 'Quiz', interview: 'Intervju', glossary: 'Ordlista', profile: 'Profil' };
  const sheet = document.createElement('div');
  sheet.id = 'search';
  sheet.hidden = true;
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-label', 'Sök aktie');
  sheet.innerHTML = `<div class="shead"><input id="sq" class="qinput" type="search" placeholder="Sök aktie" aria-label="Sök aktie" maxlength="60" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"><button id="sqclose">Avbryt</button></div><div id="sqres"></div>`;
  document.body.appendChild(sheet);

  const recent = () => { try { const l = JSON.parse(localStorage.getItem('ma.recent')); return Array.isArray(l) ? l : []; } catch { return []; } };
  let timer = 0, no = 0, hits = [];

  function show(list, title, empty) {
    hits = list;
    $('#sqres').innerHTML = (title && list.length ? `<h4 class="kth">${title}</h4>` : '')
      + (list.map((x, i) => `<button class="sresult" data-i="${i}"><b>${window.logo(x.symbol, x.name)}${esc(x.symbol)}</b><span>${esc(x.name)}</span><span class="smuted">${esc(x.exchange || '')}</span></button>`).join('') || `<p class="smuted">${empty}</p>`);
  }
  const showRecent = () => show(recent(), 'Senast besökta', 'Skriv ett bolagsnamn eller en förkortning.');

  async function search() {
    const q = $('#sq').value.trim(), mine = ++no;
    if (!q) return showRecent();
    const C = window.CONFIG;
    let r;
    try {
      r = await (await fetch(C.SUPABASE_URL + '/functions/v1/ma-quote', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'search', q }) })).json();
    } catch { r = { ok: false }; }
    if (mine !== no || sheet.hidden) return; // man har hunnit skriva vidare eller stänga
    show(r.ok ? r.results : [], '', r.ok ? 'Ingen aktie hittades.' : 'Kunde inte nå servern.');
  }

  function close() { sheet.hidden = true; no++; clearTimeout(timer); document.body.classList.remove('searching'); }
  function open() {
    sheet.hidden = false;
    document.body.classList.add('searching');
    const input = $('#sq');
    input.value = '';
    showRecent();
    input.focus(); // direkt i knapptrycket, annars öppnar iPhone inte tangentbordet
  }
  window.openSearch = open;

  $('#sq').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 250); });
  $('#sqclose').addEventListener('click', close);
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  $('#sqres').addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    const x = hits[b.dataset.i];
    close();
    window.openStock(x.symbol, x.name, current, NAMES[current] || 'Tillbaka');
  });
  document.querySelector('#searchbtn').addEventListener('click', open);
})();
