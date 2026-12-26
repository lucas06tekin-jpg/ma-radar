// Aktiebevakning: lägg till bolag och få alla nyheter om dem, med svensk sammanfattning och notiser.
// Lösenordsskyddad (samma lösenord som Jobbspåraren), så listan är privat och följer med mellan dina enheter.
(() => {
  const host = document.querySelector('#view-stocks');
  const $ = (s) => host.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rpc = (fn, args) => window.Terms.rpc(fn, args);
  const ERR = {
    forbidden: 'Fel lösenord.', locked: 'För många felaktiga försök. Vänta 15 minuter.', not_configured: 'Lösenordet är inte inställt än.',
    invalid: 'Skriv ett bolagsnamn (2–60 tecken).', full: 'Du kan bevaka högst 15 aktier. Ta bort en först.', network: 'Kunde inte nå servern. Försök igen.',
  };

  const PASS_KEY = 'ma.admin';
  const readPass = () => { try { return sessionStorage.getItem(PASS_KEY) || localStorage.getItem(PASS_KEY) || null; } catch { return null; } };
  let pass = null;
  let stocks = [], news = [];
  let loaded = false, selected = null, flash = '', pushOn = false, timer = null;

  const forget = () => { pass = null; loaded = false; try { sessionStorage.removeItem(PASS_KEY); localStorage.removeItem(PASS_KEY); } catch {} };
  const ago = (d) => {
    const m = Math.max(1, Math.round((Date.now() - new Date(d)) / 60000));
    return m < 60 ? `${m} min sedan` : m < 1440 ? `${Math.round(m / 60)} h sedan` : `${Math.round(m / 1440)} d sedan`;
  };

  async function load() {
    const r = await rpc('ma_stocks_list', { p_pass: pass });
    if (!r.ok) { if (r.error === 'forbidden') forget(); flash = ERR[r.error] || ERR.network; return render(); }
    stocks = r.stocks; news = r.news; loaded = true;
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
      load().then(() => { if (loaded) try { (keep ? localStorage : sessionStorage).setItem(PASS_KEY, pass); } catch {} });
    };
  }

  function render() {
    if (!pass || !loaded) return renderGate();
    const typed = $('#sname')?.value || '';
    const nameOf = (id) => stocks.find((s) => s.id === id)?.name || '';
    const list = news.filter((n) => !selected || n.stock_id === selected);
    const waiting = stocks.some((s) => !s.fetched && (!selected || s.id === selected));
    host.innerHTML = `
      ${flash ? `<div class="gflash">${esc(flash)}</div>` : ''}
      <form id="sadd" class="tlinkrow" autocomplete="off">
        <input id="sname" class="qinput" placeholder="Bolag, t.ex. Volvo" aria-label="Bolagsnamn" maxlength="60" value="${esc(typed)}">
        <button class="chip active" type="submit">Bevaka</button>
      </form>
      <div class="qchips" style="margin-top:10px">
        ${stocks.length > 1 ? `<button class="chip ${selected ? '' : 'active'}" data-id="">Alla</button>` : ''}
        ${stocks.map((s) => `<button class="chip ${selected === s.id ? 'active' : ''}" data-id="${s.id}">${esc(s.name)}</button>`).join('')}
      </div>
      ${selected ? `<button class="qlink danger" id="sdel">Sluta bevaka ${esc(nameOf(selected))}</button>` : ''}
      <button class="qbtn ghost" id="spush">${pushOn ? 'Stäng av aktienotiser' : 'Slå på aktienotiser'}</button>
      <div>${list.length ? list.map((n) => `
        <article class="card ncard">
          <div class="nmeta"><b>${esc(nameOf(n.stock_id))}</b><span>${esc(n.source)}</span><span>${ago(n.published)}</span></div>
          <a class="ntitle" href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>
          ${n.summary_sv ? `<p class="nsum">${esc(n.summary_sv)}</p>` : ''}
        </article>`).join('') : `<div class="empty">${!stocks.length ? 'Lägg till ett bolag ovan.' : waiting ? 'Hämtar nyheter, det tar en liten stund…' : 'Inga nyheter den senaste veckan.'}</div>`}</div>
      <p class="iqnote">Sammanfattningarna är AI-genererade från rubriken, inte från hela artikeln, och är inte finansiell rådgivning.</p>
      <button class="qlink" id="slock">Lås</button>`;

    $('#sadd').onsubmit = async (e) => {
      e.preventDefault();
      const name = $('#sname').value.trim();
      const r = await rpc('ma_stock_add', { p_pass: pass, p_name: name });
      flash = r.ok ? '' : ERR[r.error] || ERR.network;
      if (r.ok) { $('#sname').value = ''; selected = null; await load(); } else render();
    };
    host.querySelectorAll('.chip[data-id]').forEach((b) => { b.onclick = () => { selected = Number(b.dataset.id) || null; render(); }; });
    const del = $('#sdel');
    if (del) del.onclick = async () => {
      if (!confirm(`Sluta bevaka ${nameOf(selected)}?`)) return;
      const r = await rpc('ma_stock_remove', { p_pass: pass, p_id: selected });
      flash = r.ok ? '' : ERR[r.error] || ERR.network;
      await load();
    };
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
    if (pass) load();
  };
})();
