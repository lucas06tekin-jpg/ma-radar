// Aktiebevakning: lägg till bolag och få alla nyheter om dem, med svensk sammanfattning och notiser.
// Lösenordsskyddad (samma lösenord som Jobbspåraren), så listan är privat och följer med mellan dina enheter.
(() => {
  const host = document.querySelector('#view-stocks');
  const $ = (s) => host.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rpc = (fn, args) => window.Terms.rpc(fn, args);
  const ERR = {
    forbidden: 'Fel lösenord.', locked: 'För många felaktiga försök. Vänta 15 minuter.', not_configured: 'Lösenordet är inte inställt än.',
    invalid: 'Skriv ett bolagsnamn eller en förkortning.', full: 'Du kan bevaka högst 15 aktier. Ta bort en först.', network: 'Kunde inte nå servern. Försök igen.',
  };

  const PASS_KEY = 'ma.admin';
  const readPass = () => { try { return sessionStorage.getItem(PASS_KEY) || localStorage.getItem(PASS_KEY) || null; } catch { return null; } };
  let pass = null;
  let stocks = [], news = [], digests = [], hour = 18;
  let loaded = false, selected = null, flash = '', pushOn = false, timer = null;

  let quotes = {}, results = null, searching = false, quoteTimer = null;

  // Sökning, tillägg och kurser går via funktionen ma-quote (kurser från Yahoo Finance)
  async function quoteApi(body) {
    const C = window.CONFIG;
    try {
      const r = await fetch(C.SUPABASE_URL + '/functions/v1/ma-quote', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ pass, ...body }) });
      return await r.json();
    } catch { return { ok: false, error: 'network' }; }
  }
  async function loadQuotes() {
    clearTimeout(quoteTimer);
    if (!pass || !loaded || host.hidden) return;
    if (!document.hidden && stocks.length) {
      const r = await quoteApi({});
      if (r.ok) { quotes = r.quotes; render(); }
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

  const forget = () => { pass = null; loaded = false; try { sessionStorage.removeItem(PASS_KEY); localStorage.removeItem(PASS_KEY); } catch {} };
  const ago = (d) => {
    const m = Math.max(1, Math.round((Date.now() - new Date(d)) / 60000));
    return m < 60 ? `${m} min sedan` : m < 1440 ? `${Math.round(m / 60)} h sedan` : `${Math.round(m / 1440)} d sedan`;
  };

  async function load() {
    const r = await rpc('ma_stocks_list', { p_pass: pass });
    if (!r.ok) { if (r.error === 'forbidden') forget(); flash = ERR[r.error] || ERR.network; return render(); }
    stocks = r.stocks; news = r.news; digests = r.digests || []; hour = r.hour ?? 18; loaded = true;
    if (!stocks.some((s) => s.id === selected)) selected = null;
    const ep = await window.PushUtil.currentEndpoint();
    if (ep) pushOn = (await rpc('ma_stock_push_on', { p_endpoint: ep })) === true;
    render();
    // En nyss tillagd aktie hämtas i bakgrunden: titta igen om en stund
    clearTimeout(timer);
    if (stocks.some((s) => !s.fetched) && !host.hidden) timer = setTimeout(load, 10000);
  }

  function renderGate() {
    host.innerHTML = `
      <div class="card">
        <h3 class="qh">Aktier</h3>
        <p class="qsub">Bevaka bolag och få alla nyheter om dem, med svensk sammanfattning och notiser. Listan är privat.</p>
        ${flash ? `<div class="gflash">${esc(flash)}</div>` : ''}
        <form id="sgate" autocomplete="off">
          <input id="spass" class="qinput" type="password" placeholder="Lösenord" aria-label="Lösenord" autocomplete="current-password">
          <label class="gremember"><input type="checkbox" id="skeep" checked> Kom ihåg på den här enheten</label>
          <button class="qbtn primary" type="submit">Lås upp</button>
        </form>
      </div>`;
    $('#sgate').onsubmit = (e) => {
      e.preventDefault();
      pass = $('#spass').value;
      const keep = $('#skeep').checked;
      flash = '';
      load().then(() => { if (!loaded) return; try { (keep ? localStorage : sessionStorage).setItem(PASS_KEY, pass); } catch {} loadQuotes(); });
    };
  }

  function render() {
    if (!pass || !loaded) return renderGate();
    const typed = $('#sname')?.value || '';
    const focused = document.activeElement?.id === 'sname';
    const shown = stocks.filter((s) => !selected || s.id === selected);
    const nameOf = (id) => stocks.find((s) => s.id === id)?.name || '';
    const list = news.filter((n) => !selected || n.stock_id === selected);
    const waiting = stocks.some((s) => !s.fetched && (!selected || s.id === selected));
    host.innerHTML = `
      ${flash ? `<div class="gflash">${esc(flash)}</div>` : ''}
      <form id="sadd" class="tlinkrow" autocomplete="off">
        <input id="sname" class="qinput" placeholder="Namn eller förkortning, t.ex. VOLV-B" aria-label="Sök aktie" maxlength="60" value="${esc(typed)}">
        <button class="chip active" type="submit">Sök</button>
      </form>
      ${searching ? '<div class="empty">Söker…</div>' : results ? `<div>${results.length ? results.map((x) => `
        <button class="sresult" data-sym="${esc(x.symbol)}"><b>${esc(x.symbol)}</b><span>${esc(x.name)}</span><span class="smuted">${esc(x.exchange)}</span></button>`).join('') : '<div class="empty">Ingen aktie hittades.</div>'}
        <button class="qlink" id="sclose">Stäng sökningen</button></div>` : ''}
      <div class="qchips" style="margin-top:10px">
        ${stocks.length > 1 ? `<button class="chip ${selected ? '' : 'active'}" data-id="">Alla</button>` : ''}
        ${stocks.map((s) => `<button class="chip ${selected === s.id ? 'active' : ''}" data-id="${s.id}">${esc(s.name)}</button>`).join('')}
      </div>
      ${shown.length ? `<div class="squotes">${shown.map((s) => { const q = quotes[s.id]; const dg = s.daily && digests.find((x) => x.stock_id === s.id); return `
        <div class="squote"><div><b>${esc(s.name)}</b><span class="smuted">${esc(q?.symbol || '')}${q?.time ? ' · ' + day(q.time) : ''}</span></div><div class="sright"><span>${priceHtml(q)}</span><button class="sx" data-del="${s.id}" aria-label="Sluta bevaka ${esc(s.name)}">×</button></div></div>
        <div class="sdaily">
          <button class="chip ${s.daily ? 'active' : ''}" data-daily="${s.id}" aria-pressed="${!!s.daily}">${s.daily ? 'Daglig uppdatering på' : 'Daglig uppdatering'}</button>
          ${dg ? `<p><b>${day(dg.day)}</b>${dg.price_line ? ' · ' + esc(dg.price_line) : ''}<br>${esc(dg.summary)}</p>` : s.daily ? `<p class="smuted">Första uppdateringen kommer kl. ${String(hour).padStart(2, '0')}.00.</p>` : ''}
        </div>`; }).join('')}</div>
      ${stocks.some((s) => s.daily) ? `<label class="shour">Daglig uppdatering kl.
        <select id="shour" class="qinput">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === hour ? 'selected' : ''}>${String(h).padStart(2, '0')}.00</option>`).join('')}</select></label>
        ${pushOn ? '' : '<p class="iqnote">Slå på aktienotiser nedan för att även få uppdateringen som notis.</p>'}` : ''}` : ''}
      <button class="qbtn ghost" id="spush">${pushOn ? 'Stäng av aktienotiser' : 'Slå på aktienotiser'}</button>
      <div>${list.length ? list.map((n) => `
        <article class="card ncard">
          <div class="nmeta"><b>${esc(nameOf(n.stock_id))}</b><span>${esc(n.source)}</span><span>${ago(n.published)}</span></div>
          <a class="ntitle" href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>
          ${n.summary_sv ? `<p class="nsum">${esc(n.summary_sv)}</p>` : ''}
        </article>`).join('') : `<div class="empty">${!stocks.length ? 'Lägg till ett bolag ovan.' : waiting ? 'Hämtar nyheter, det tar en liten stund…' : 'Inga nyheter den senaste veckan.'}</div>`}</div>
      <p class="iqnote">Kurserna kommer från Yahoo Finance, kan vara fördröjda och visar förändringen under senaste handelsdagen. Sammanfattningarna är AI-genererade från rubriken, inte från hela artikeln. Inget av detta är finansiell rådgivning.</p>
      <button class="qlink" id="slock">Lås</button>`;

    $('#sadd').onsubmit = async (e) => {
      e.preventDefault();
      const q = $('#sname').value.trim();
      if (!q) return;
      searching = true; flash = ''; render();
      const r = await quoteApi({ action: 'search', q });
      searching = false;
      results = r.ok ? r.results : null;
      flash = r.ok ? '' : ERR[r.error] || ERR.network;
      render();
    };
    const close = $('#sclose');
    if (close) close.onclick = () => { results = null; $('#sname').value = ''; render(); };
    host.querySelectorAll('.sresult').forEach((el) => { el.onclick = async () => {
      el.disabled = true;
      const r = await quoteApi({ action: 'add', symbol: el.dataset.sym });
      flash = r.ok ? '' : ERR[r.error] || ERR.network;
      if (!r.ok) return render();
      results = null; selected = null; $('#sname').value = '';
      await load();
      loadQuotes();
    }; });
    if (focused) $('#sname').focus();
    host.querySelectorAll('.chip[data-id]').forEach((b) => { b.onclick = () => { selected = Number(b.dataset.id) || null; render(); }; });
    const setDaily = async (args) => {
      const r = await rpc('ma_stock_daily_set', { p_pass: pass, p_id: null, p_on: null, p_hour: null, ...args });
      flash = r.ok ? '' : ERR[r.error] || ERR.network;
      await load();
    };
    host.querySelectorAll('[data-daily]').forEach((el) => { el.onclick = () => setDaily({ p_id: Number(el.dataset.daily), p_on: el.getAttribute('aria-pressed') !== 'true' }); });
    const sel = $('#shour');
    if (sel) sel.onchange = () => setDaily({ p_hour: Number(sel.value) });
    host.querySelectorAll('.sx').forEach((el) => { el.onclick = async () => {
      const id = Number(el.dataset.del);
      const r = await rpc('ma_stock_remove', { p_pass: pass, p_id: id });
      flash = r.ok ? '' : ERR[r.error] || ERR.network;
      await load();
    }; });
    $('#spush').onclick = async () => {
      try {
        const blocked = window.PushUtil.blockedReason();
        if (blocked) { flash = blocked; return render(); }
        const j = (await window.PushUtil.ensure()).toJSON();
        const r = await rpc('ma_stock_push_set', { p_pass: pass, p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_on: !pushOn });
        if (!r.ok) throw new Error(ERR[r.error] || ERR.network);
        pushOn = !pushOn;
        flash = pushOn ? 'Aktienotiser är på.' : 'Aktienotiser är av.';
      } catch (e) { flash = e.message === 'blocked' ? 'Notiser är blockerade. Tillåt dem för appen i telefonens inställningar.' : e.message; }
      render();
    };
    $('#slock').onclick = () => { forget(); stocks = []; news = []; flash = ''; render(); };
  }

  window.onStocksShow = () => {
    const p = readPass();
    if (p !== pass) { pass = p; loaded = false; flash = ''; }
    render();
    if (pass) load().then(loadQuotes);
  };
})();
