// Portföljligan under Portfölj: tävla med kompisar. Allt räknas på servern (funktionen ma-league).
(() => {
  const C = window.CONFIG;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, d = 0) => v.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d });
  const kr = (v) => window.amounts.show(num(v) + ' kr');
  const ERRORS = {
    login: 'Logga in igen under Profil.', nick_short: 'Smeknamnet måste ha minst två tecken.', name_short: 'Ligan måste ha ett namn.',
    too_many: 'Du kan vara med i högst tre ligor.', code: 'Ingen liga har den koden.', full: 'Ligan är full.', nick: 'Smeknamnet är upptaget i den ligan.',
    cash: 'Pengarna räcker inte.', shares: 'Du har inte så många aktier.', holdings: 'Högst 15 olika aktier.', price: 'Kunde inte hämta kursen för det värdepappret.', busy: 'Försök igen.', pending: 'Högst tio väntande ordrar.', gone: 'Ordern är redan utförd och kan inte tas bort.', open: 'Börsen har öppnat sedan du lade ordern, så den går inte att ångra.',
  };

  let box = null, ctx = null, leagues = null, current = null, data = null, results = [], picked = null, msg = '', leaving = false, timer = 0, searchNo = 0, busy = false, owner = null;

  async function call(body) {
    const token = await window.account.token();
    try {
      const res = await fetch(C.SUPABASE_URL + '/functions/v1/ma-league', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, token }) });
      return await res.json();
    } catch { return { ok: false, error: 'network' }; }
  }
  const text = (r) => ERRORS[r.error] || 'Det gick inte. Försök igen.';

  async function load() {
    if (!window.account.email) return draw();
    const r = await call({ action: 'mine' });
    if (!r.ok) { msg = text(r); return draw(); }
    leagues = r.leagues;
    if (!leagues.some((l) => l.id === current)) current = leagues[0]?.id || null;
    draw();
    await loadBoard();
  }
  async function loadBoard() {
    if (!current) return;
    const id = current, r = await call({ action: 'view', league: id });
    if (id !== current) return;
    if (r.ok) data = r; else msg = text(r);
    draw();
  }

  async function act(body, after) {
    if (busy) return;
    busy = true;
    const r = await call(body);
    busy = false;
    if (!r.ok) { msg = text(r); return draw(true); }
    after(r);
  }

  const forms = () => `
    <form class="card" id="lgjoin"><h3 class="kth">Gå med i en liga</h3>
      <label class="pfield">Kod från en kompis<input id="lgcode" class="qinput" maxlength="8" autocapitalize="characters" autocomplete="off" required></label>
      <label class="pfield">Ditt smeknamn i ligan<input id="lgnick1" class="qinput" maxlength="20" required></label>
      <button class="qbtn primary">Gå med</button></form>
    <form class="card" id="lgnew"><h3 class="kth">Starta en liga</h3>
      <label class="pfield">Ligans namn<input id="lgname" class="qinput" maxlength="30" required></label>
      <label class="pfield">Ditt smeknamn i ligan<input id="lgnick2" class="qinput" maxlength="20" required></label>
      <button class="qbtn primary">Starta ligan</button></form>`;

  const globalForm = () => leagues.some((x) => x.global) ? '' : `<form class="card" id="lgglobal"><h3 class="kth">Globala ligan</h3>
    <p class="smuted">Tävla mot alla som använder appen. Ditt smeknamn och resultat syns för alla med i ligan.</p>
    <label class="pfield">Ditt smeknamn<input id="lgnick0" class="qinput" maxlength="20" required></label>
    <button class="qbtn primary">Gå med i globala ligan</button></form>`;

  function bindForms() {
    const done = (r) => { current = r.id; data = null; msg = ''; document.activeElement?.blur(); load(); };
    const $ = (s) => box.querySelector(s);
    if ($('#lgglobal')) $('#lgglobal').onsubmit = (e) => { e.preventDefault(); act({ action: 'global', nick: $('#lgnick0').value }, done); };
    if ($('#lgjoin')) $('#lgjoin').onsubmit = (e) => { e.preventDefault(); act({ action: 'join', code: $('#lgcode').value, nick: $('#lgnick1').value }, done); };
    if ($('#lgnew')) $('#lgnew').onsubmit = (e) => { e.preventDefault(); act({ action: 'create', name: $('#lgname').value, nick: $('#lgnick2').value }, done); };
  }

  function draw(force) {
    if (!box || box.hidden) return;
    const typing = box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT';
    if (typing && !force) return;
    const intro = `<p class="qsub">Tävla med kompisar. Alla börjar med 100 000 låtsaskronor, och bäst avkastning vinner.</p>`;
    const status = `<div class="iqnote" role="status">${esc(msg)}</div>`;
    if (!window.account.email) { box.innerHTML = intro + '<div class="card"><p>Du behöver ett konto för att vara med i en liga.</p><button class="qbtn primary" id="lglogin">Logga in eller skapa konto</button></div>'; box.querySelector('#lglogin').onclick = () => window.showView('profile'); return; }
    if (!leagues) { box.innerHTML = intro + status + '<p class="smuted">Hämtar ligor…</p>'; return; }
    const l = leagues.find((x) => x.id === current);
    if (!l) { box.innerHTML = intro + status + globalForm() + forms(); return bindForms(); }
    box.innerHTML = intro + (data ? '' : status) + `
      ${globalForm()}
      ${leagues.length > 1 ? `<div class="qchips">${leagues.map((x) => `<button class="chip ${x.id === current ? 'active' : ''}" data-lg="${x.id}">${esc(x.name)}</button>`).join('')}</div>` : ''}
      <div class="card"><h3 class="kth">${esc(l.name)}</h3>
        ${data ? `<table class="ptable"><tr><th>Plats</th><th>Värde</th><th>Avkastning</th></tr>${data.board.map((m) => `<tr><td>${m.rank}. ${m.me ? `<b>${esc(m.nick)} (du)</b>` : esc(m.nick)}<span class="smuted">${m.trades} ${m.trades === 1 ? 'affär' : 'affärer'}</span></td><td>${kr(m.value)}</td><td class="${m.pct > 0.005 ? 'sup' : m.pct < -0.005 ? 'sdown' : ''}">${m.pct > 0 ? '+' : ''}${num(m.pct, 2)} %</td></tr>`).join('')}</table>` : '<p class="smuted">Hämtar ställningen…</p>'}
        ${l.global ? `<p class="smuted">${data ? `${data.players} deltagare. De 50 bästa visas.` : ''}</p>` : `<p class="smuted">Bjud in med koden <b>${esc(l.code)}</b></p><button class="qbtn ghost" id="lgshare">Dela koden</button>`}</div>
      ${data ? `<div class="card"><h3 class="kth">Mina aktier i ligan</h3><p class="smuted">Kontanter: ${kr(data.cash)}</p>${status}
        ${data.holdings.map((h) => `<div class="kt"><span><b>${esc(h.name)}</b><span class="smuted">${num(h.shares)} st${h.price ? ` · ${kr(h.shares * h.price)}` : ''}</span></span><button class="chip" data-sell="${esc(h.symbol)}">Handla</button></div>`).join('') || '<p class="smuted">Inga aktier än.</p>'}
        <input id="lgq" class="qinput" placeholder="Sök aktie att handla" aria-label="Sök aktie" autocomplete="off"><div id="lgres"></div></div>` : ''}
      ${data?.orders?.length ? `<div class="card"><h3 class="kth">Mina ordrar</h3>${data.orders.map((o) => `<div class="kt"><span><b>${o.shares > 0 ? 'Köp' : 'Sälj'} ${num(Math.abs(o.shares))} ${esc(o.name)}</b><span class="smuted">${new Date(o.placed).toLocaleString('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${o.status === 'done' ? `utförd till ${num(Number(o.price), 2)} kr, courtage ${num(Number(o.fee), 2)} kr` : o.status === 'failed' ? `struken: ${esc(o.note)}` : 'väntar på nästa kurs'}</span></span>${o.status === 'pending' ? `<button class="chip" data-cancel="${o.id}">Ångra</button>` : ''}</div>`).join('')}</div>` : ''}
      <details class="card"><summary><b>Fler ligor och inställningar</b></summary>${leagues.filter((x) => !x.global).length < 3 ? forms() : ''}<button class="qlink" id="lgleave">${leaving ? (l.global ? 'Tryck igen: du döljs i ställningen' : 'Tryck igen: ditt resultat i ligan raderas') : 'Lämna ligan'}</button></details>
      <p class="iqnote">De andra ser ditt smeknamn, värde och antal affärer, inte vilka aktier du äger. En order görs till den första kursen efter att du lagt den och kan bara ångras innan börsen öppnar. Courtaget är 0,25 % och utdelningar räknas inte.</p>`;
    const $ = (s) => box.querySelector(s);
    box.querySelectorAll('[data-lg]').forEach((b) => { b.onclick = () => { current = Number(b.dataset.lg); data = null; picked = null; msg = ''; draw(true); loadBoard(); }; });
    if ($('#lgshare')) $('#lgshare').onclick = async () => {
      const invite = `Gå med i min portföljliga "${l.name}" i Din Finans. Koden är ${l.code}. ${location.origin}${location.pathname}`;
      try { if (navigator.share) await navigator.share({ text: invite }); else { await navigator.clipboard.writeText(invite); msg = 'Inbjudan är kopierad.'; draw(true); } } catch {}
    };
    $('#lgleave').onclick = () => {
      if (!leaving) { leaving = true; draw(true); box.querySelector('details').open = true; return; }
      leaving = false; act({ action: 'leave', league: current }, () => { current = null; data = null; leagues = null; msg = ''; load(); });
    };
    bindForms();
    if (!data) return;
    box.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = () => act({ action: 'cancel', league: current, order: Number(b.dataset.cancel) }, () => { msg = 'Ordern är borttagen.'; draw(true); loadBoard(); }); });
    box.querySelectorAll('[data-sell]').forEach((b) => { b.onclick = () => { const h = data.holdings.find((x) => x.symbol === b.dataset.sell); picked = { symbol: h.symbol, name: h.name }; msg = ''; drawTrade(); }; });
    $('#lgq').oninput = (e) => {
      const q = e.target.value.trim(), no = ++searchNo;
      clearTimeout(timer); picked = null;
      if (!q) { results = []; return drawTrade(); }
      timer = setTimeout(async () => {
        const r = await ctx.api({ action: 'search', q });
        if (no !== searchNo) return;
        results = r.ok ? r.results : [];
        drawTrade();
      }, 250);
    };
    drawTrade();
  }

  function drawTrade() {
    const el = box.querySelector('#lgres');
    if (!el) return;
    if (!picked) {
      el.innerHTML = results.map((r, n) => `<button class="pfhit" data-hit="${n}"><b>${window.logo(r.symbol, r.name)}${esc(r.name)}</b><span class="smuted">${esc(r.symbol)} · ${esc(r.exchange)}</span></button>`).join('');
      el.querySelectorAll('[data-hit]').forEach((b) => { b.onclick = () => { picked = results[b.dataset.hit]; msg = ''; drawTrade(); }; });
      return;
    }
    el.innerHTML = `<form id="lgtrade"><p><b>${esc(picked.name)}</b> <span class="smuted">${esc(picked.symbol)}</span></p>
      <label class="pfield">Antal aktier<input id="lgn" class="qinput" inputmode="numeric" required></label>
      <button class="qbtn primary" name="buy">Köp</button><button class="qbtn ghost" name="sell">Sälj</button><button type="button" class="qlink" id="lgcancel">Avbryt</button>
      <p class="smuted">Ordern görs till nästa kurs: ungefär en kvart när börsen är öppen, annars nästa börsdag. Courtage 0,25 %.</p></form>`;
    el.querySelector('#lgcancel').onclick = () => { picked = null; drawTrade(); };
    el.querySelector('#lgtrade').onsubmit = (e) => {
      e.preventDefault();
      const n = Number(el.querySelector('#lgn').value.replace(/\s/g, ''));
      if (!Number.isInteger(n) || n <= 0) { msg = 'Skriv ett helt antal aktier.'; return draw(true); }
      const sell = e.submitter?.name === 'sell', symbol = picked.symbol;
      act({ action: 'trade', league: current, symbol, shares: sell ? -n : n }, (r) => {
        msg = `Ordern är lagd: ${sell ? 'sälj' : 'köp'} ${num(n)} ${r.name}.`;
        picked = null; results = []; searchNo++; document.activeElement?.blur(); draw(true); loadBoard();
      });
    };
  }

  window.League = {
    render(el, context) {
      box = el; ctx = context;
      if (owner !== window.account.email) { owner = window.account.email; leagues = null; current = null; data = null; picked = null; results = []; msg = ''; }
      draw();
    },
    show() { msg = ''; leaving = false; load(); },
  };
})();
