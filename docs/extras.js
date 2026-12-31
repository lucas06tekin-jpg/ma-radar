// Extra sidor under Börs: valutaomvandlare och elpris. market.js ropar på window.marketPages[sida](el, data).
(() => {
  const num = (v, d = 2) => v.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

  // ---------- valutor ----------
  const NAMES = { SEK: 'Svenska kronor', USD: 'Amerikanska dollar', EUR: 'Euro', GBP: 'Brittiska pund', NOK: 'Norska kronor', DKK: 'Danska kronor', CHF: 'Schweizerfranc', JPY: 'Japanska yen', CNY: 'Kinesiska yuan', CAD: 'Kanadensiska dollar', AUD: 'Australiska dollar', PLN: 'Polska zloty' };
  const fx = { amount: '100', from: 'EUR', to: 'SEK' };
  function currency(el, data) {
    const rates = { SEK: 1, ...(data.fx || {}) };
    const codes = Object.keys(NAMES).filter((c) => rates[c]);
    if (codes.length < 2) { el.innerHTML = '<h2 class="qh">Valutor</h2><div class="empty">Kurserna är inte hämtade än. Titta igen om en stund.</div>'; return; }
    const options = (sel) => codes.map((c) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${c} – ${NAMES[c]}</option>`).join('');
    el.innerHTML = `<h2 class="qh">Valutor</h2><p class="qsub">Räkna om mellan valutor. Kurserna kan vara fördröjda och är inte bankens växlingskurs.</p>
      <div class="card"><label class="pfield">Belopp<input id="fxa" class="qinput" inputmode="decimal" value="${esc(fx.amount)}"></label>
        <label class="pfield">Från<select id="fxf" class="qinput">${options(fx.from)}</select></label>
        <button class="chip" id="fxs">⇅ Byt plats</button>
        <label class="pfield">Till<select id="fxt" class="qinput">${options(fx.to)}</select></label>
        <div class="sbig" id="fxr" aria-live="polite"></div></div>
      <h3 class="kth">Kurser i svenska kronor</h3>
      <table class="ptable"><tr><th>Valuta</th><th>1 i SEK</th><th>100 SEK blir</th></tr>${codes.filter((c) => c !== 'SEK').map((c) => `<tr><td>${c} <span class="smuted">${NAMES[c]}</span></td><td>${num(rates[c], rates[c] < 0.5 ? 4 : 2)}</td><td>${num(100 / rates[c])}</td></tr>`).join('')}</table>`;
    const $ = (s) => el.querySelector(s);
    const calc = () => {
      fx.amount = $('#fxa').value; fx.from = $('#fxf').value; fx.to = $('#fxt').value;
      const v = Number(fx.amount.replace(/\s/g, '').replace(',', '.'));
      $('#fxr').innerHTML = fx.amount && Number.isFinite(v) ? `<b>${num((v * rates[fx.from]) / rates[fx.to])}</b> <span class="smuted">${fx.to}</span>` : '<span class="smuted">Skriv ett belopp.</span>';
    };
    $('#fxa').oninput = calc; $('#fxf').onchange = calc; $('#fxt').onchange = calc;
    $('#fxs').onclick = () => { [$('#fxf').value, $('#fxt').value] = [$('#fxt').value, $('#fxf').value]; calc(); };
    calc();
  }

  // ---------- elpris ----------
  const ZONES = [['SE1', 'Norra'], ['SE2', 'Norra mellersta'], ['SE3', 'Södra mellersta'], ['SE4', 'Södra']];
  let zone = get('ma.elzone') || 'SE3', which = 0;
  const cache = {};
  const dateOf = (offset) => new Date(Date.now() + offset * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
  async function load(day) {
    const key = day + zone;
    if (cache[key]?.rows) return cache[key];
    try {
      const res = await fetch(`https://www.elprisetjustnu.se/api/v1/prices/${day.slice(0, 4)}/${day.slice(5)}_${zone}.json`);
      if (!res.ok) return (cache[key] = { missing: true });
      // priserna kommer per kvart, här visas medel per timme i öre
      const hours = {};
      for (const r of await res.json()) (hours[r.time_start.slice(11, 13)] ||= []).push(r.SEK_per_kWh * 100);
      return (cache[key] = { rows: Object.keys(hours).sort().map((h) => [Number(h), hours[h].reduce((a, b) => a + b, 0) / hours[h].length]) });
    } catch { return { failed: true }; }
  }
  async function power(el) {
    const day = dateOf(which);
    el.innerHTML = `<h2 class="qh">Elpris</h2><p class="qsub">Spotpris i öre per kWh, utan moms, skatt och nätavgift.</p>
      <div class="qchips">${ZONES.map(([z, n]) => `<button class="chip ${z === zone ? 'active' : ''}" data-zone="${z}" aria-pressed="${z === zone}">${z} ${n}</button>`).join('')}</div>
      <div class="qchips">${['I dag', 'I morgon'].map((n, i) => `<button class="chip ${i === which ? 'active' : ''}" data-day="${i}" aria-pressed="${i === which}">${n}</button>`).join('')}</div>
      <div id="elbody"><div class="empty">Hämtar…</div></div>
      <p class="iqnote">Elpriser tillhandahålls av <a href="https://www.elprisetjustnu.se" target="_blank" rel="noopener">Elpriset just nu.se</a>.</p>`;
    el.querySelectorAll('[data-zone]').forEach((b) => { b.onclick = () => { zone = b.dataset.zone; set('ma.elzone', zone); power(el); }; });
    el.querySelectorAll('[data-day]').forEach((b) => { b.onclick = () => { which = Number(b.dataset.day); power(el); }; });
    const asked = day + zone, r = await load(day);
    const box = el.querySelector('#elbody');
    if (!box || asked !== dateOf(which) + zone) return;
    if (!r.rows?.length) { box.innerHTML = `<div class="empty">${r.failed ? 'Kunde inte hämta priserna.' : which ? 'Morgondagens priser brukar komma vid 13-tiden.' : 'Inga priser för i dag än.'}</div>`; return; }
    const now = which ? null : Number(new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit' }));
    const vals = r.rows.map((x) => x[1]), max = Math.max(...vals, 1), min = Math.min(...vals);
    const hh = (h) => String(h).padStart(2, '0');
    const at = (v) => hh(r.rows.find((x) => x[1] === v)[0]);
    const current = r.rows.find((x) => x[0] === now);
    const fact = (label, v) => `<div class="kt"><span>${label}</span><b>${num(v, 0)} öre</b></div>`;
    box.innerHTML = `<div class="mfacts">${current ? fact('Just nu', current[1]) : ''}${fact('Medel', vals.reduce((a, b) => a + b, 0) / vals.length)}${fact(`Billigast, kl. ${at(min)}`, min)}${fact(`Dyrast, kl. ${at(Math.max(...vals))}`, Math.max(...vals))}</div>
      <div class="elbars">${r.rows.map(([h, v]) => `<div class="elrow ${h === now ? 'now' : ''}"><span>${hh(h)}</span><i><b style="width:${Math.max(0, (v / max) * 100).toFixed(1)}%"></b></i><span>${num(v, 0)}</span></div>`).join('')}</div>`;
  }

  // ---------- utdelningar ----------
  function dividends(el, data) {
    const rows = data.dividends || [];
    el.innerHTML = `<h2 class="qh">Utdelningar</h2><p class="qsub">Kommande utdelningar på Stockholmsbörsen. X-dagen är första dagen aktien handlas utan rätt till utdelningen.</p>
      ${rows.length ? `<table class="ptable"><tr><th>Aktie</th><th>X-dag</th><th>Per aktie</th><th>Av kursen</th></tr>${rows.map((r) => `<tr>
        <td><button class="rlink" data-stock="${esc(r.symbol)}" data-name="${esc(r.name)}">${esc(r.name)} ›</button></td>
        <td>${new Date(r.date + 'T12:00').toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' })}</td><td>${num(r.amount)} ${esc(r.currency || '')}</td>
        <td>${r.price && r.currency === 'SEK' ? num((r.amount / r.price) * 100, 1) + ' %' : '–'}</td></tr>`).join('')}</table>`
      : '<p class="smuted">Inga beslutade eller föreslagna utdelningar framåt just nu. Listan fylls på när bolagen lämnar besked.</p>'}`;
    el.querySelectorAll('[data-stock]').forEach((b) => { b.onclick = () => window.openStock(b.dataset.stock, b.dataset.name, 'market', 'Börs'); });
  }

  window.marketPages = { currency, power, dividends };
})();
