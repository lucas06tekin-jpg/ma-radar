// Övningsportföljer: köp och sälj aktier med låtsaspengar till aktuell kurs. portfolio.js sparar dem.
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, d = 0) => v.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d });
  const kr = (v) => num(v) + ' kr';
  const signed = (v, d = 0) => (v > 0 ? '+' : '') + num(v, d);
  const dir = (v) => (v > 0 ? 'sup' : v < 0 ? 'sdown' : '');
  const number = (s) => Number(String(s).replace(/\s/g, '').replace(',', '.'));
  const round = (v) => Math.round(v * 100) / 100;

  let box = null, ctx = null;
  let current = null, creating = false, openRow = null, picked = null, results = [], query = '', note = '', msg = '', removing = false, busy = false;
  let prices = {}, priced = 0, timer = 0, searchNo = 0;

  const all = () => ctx.list();
  const portfolio = () => all().find((p) => p.id === current) || all()[0] || null;

  async function loadPrices(force) {
    const p = portfolio();
    const symbols = [...new Set([...(p?.positions || []).map((x) => x.symbol), ...(picked ? [picked.symbol] : [])])];
    if (!symbols.length || (!force && Date.now() - priced < 60000 && symbols.every((s) => prices[s]))) return;
    priced = Date.now();
    const r = await ctx.api({ action: 'prices', symbols });
    if (r.ok) { prices = { ...prices, ...r.prices }; draw(); }
  }

  // köp (antal > 0) eller sälj (antal < 0) till den senaste kursen
  async function trade(symbol, name, shares) {
    if (busy) return;
    if (!Number.isInteger(shares) || !shares) { msg = 'Skriv ett helt antal aktier.'; return draw(true); }
    busy = true;
    const id = portfolio().id;
    const r = await ctx.api({ action: 'prices', symbols: [symbol] });
    busy = false;
    const p = all().find((x) => x.id === id), price = r.ok ? r.prices[symbol]?.sek : null; // listan kan ha lästs om under tiden
    if (!p) return draw(true);
    if (!price) { msg = 'Kunde inte hämta kursen. Försök igen.'; return draw(true); }
    prices = { ...prices, ...r.prices };
    const have = p.positions.find((x) => x.symbol === symbol);
    const cost = round(price * shares);
    if (shares > 0) {
      if (cost > p.cash) { msg = `Pengarna räcker inte. Det kostar ${kr(cost)} och du har ${kr(p.cash)}.`; return draw(true); }
      if (have) { have.gav = (have.gav * have.shares + cost) / (have.shares + shares); have.shares += shares; }
      else if (p.positions.length >= 30) { msg = 'En portfölj rymmer högst 30 olika aktier.'; return draw(true); }
      else p.positions.push({ symbol, name, shares, gav: price });
    } else {
      if (!have || -shares > have.shares) { msg = `Du har bara ${num(have?.shares || 0)} aktier.`; return draw(true); }
      have.shares += shares;
      if (!have.shares) { p.positions = p.positions.filter((x) => x !== have); openRow = null; }
    }
    p.cash = round(p.cash - cost);
    p.log = [{ t: Date.now(), n: name, q: shares, p: round(price) }, ...p.log].slice(0, 50);
    msg = `${shares > 0 ? 'Köpte' : 'Sålde'} ${num(Math.abs(shares))} ${name} för ${kr(Math.abs(cost))}.`;
    if (shares > 0) { picked = null; results = []; query = ''; searchNo++; }
    document.activeElement?.blur();
    draw(true);
    ctx.save();
  }

  function createForm() {
    return `<form class="card" id="ppnew"><h3 class="kth">Ny övningsportfölj</h3>
      <label class="pfield">Namn<input id="ppname" class="qinput" maxlength="30" value="Portfölj ${all().length + 1}"></label>
      <label class="pfield">Startkapital i kronor<input id="ppcash" class="qinput" inputmode="numeric" value="100000"></label>
      <button class="qbtn primary">Skapa portföljen</button>${all().length ? '<button type="button" class="qlink" id="ppcancel">Avbryt</button>' : ''}</form>`;
  }

  function buyBox() {
    const p = portfolio();
    if (picked) {
      const price = prices[picked.symbol]?.sek;
      return `<form id="ppbuy"><p><b>${esc(picked.name)}</b> <span class="smuted">${esc(picked.symbol)}</span></p>
        <p class="smuted">${price ? `Kurs ${num(price, 2)} kr · du har ${kr(p.cash)}, det räcker till ${num(Math.floor(p.cash / price))} aktier.` : 'Hämtar kursen…'}</p>
        <label class="pfield">Antal aktier<input id="ppq" class="qinput" inputmode="numeric" required></label><div class="smuted" id="ppsum"></div>
        <button class="qbtn primary">Köp</button><button type="button" class="qlink" id="ppback">Avbryt</button></form>`;
    }
    return results.map((r, n) => `<button class="pfhit" data-hit="${n}"><b>${esc(r.name)}</b><span class="smuted">${esc(r.symbol)} · ${esc(r.exchange)}</span></button>`).join('') || (note ? `<p class="smuted">${note}</p>` : '');
  }

  function drawBuy() {
    const el = box.querySelector('#ppres');
    if (!el) return;
    el.innerHTML = buyBox();
    el.querySelectorAll('[data-hit]').forEach((b) => { b.onclick = () => { picked = results[b.dataset.hit]; msg = ''; drawBuy(); loadPrices(true).then(drawBuy); }; });
    const form = el.querySelector('#ppbuy');
    if (!form) return;
    const q = el.querySelector('#ppq');
    q.oninput = () => {
      const n = number(q.value), price = prices[picked.symbol]?.sek;
      el.querySelector('#ppsum').textContent = n > 0 && price ? `Kostar ungefär ${kr(n * price)}.` : '';
    };
    form.onsubmit = (e) => { e.preventDefault(); trade(picked.symbol, picked.name, number(q.value)); };
    el.querySelector('#ppback').onclick = () => { picked = null; drawBuy(); };
  }

  // force: rita om även om man står i ett fält (efter en affär)
  function draw(force) {
    if (!box || box.hidden) return;
    if (!force && box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    const p = portfolio();
    if (!p || creating) {
      box.innerHTML = `<p class="qsub">Öva på att handla aktier med låtsaspengar. Inga riktiga pengar används.</p>${createForm()}`;
      box.querySelector('#ppnew').onsubmit = (e) => {
        e.preventDefault();
        const cash = Math.round(number(box.querySelector('#ppcash').value));
        if (!(cash >= 1000 && cash <= 1e8)) return void alertLine('Startkapitalet ska vara mellan 1 000 och 100 000 000 kr.');
        const id = Date.now().toString(36);
        all().push({ id, name: box.querySelector('#ppname').value.trim() || `Portfölj ${all().length + 1}`, start: cash, cash, positions: [], log: [] });
        current = id; creating = false; msg = ''; document.activeElement?.blur(); draw(true); ctx.save();
      };
      const cancel = box.querySelector('#ppcancel');
      if (cancel) cancel.onclick = () => { creating = false; draw(true); };
      return;
    }
    current = p.id;
    const rows = p.positions.map((x) => {
      const q = prices[x.symbol], value = q ? q.sek * x.shares : null;
      return { ...x, value, day: q?.change != null ? value - value / (1 + q.change / 100) : null, dayPct: q?.change ?? null };
    }).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const complete = rows.every((r) => r.value != null);
    const value = p.cash + rows.reduce((s, r) => s + (r.value || 0), 0), gain = value - p.start, day = rows.reduce((s, r) => s + (r.day || 0), 0);
    const fact = (label, text, cls = '') => `<div class="kt"><span>${label}</span><b class="${cls}">${text}</b></div>`;
    box.innerHTML = `<p class="qsub">Låtsaspengar, inga riktiga affärer. Kurserna kan vara fördröjda.</p>
      <div class="qchips">${all().map((x) => `<button class="chip ${x.id === p.id ? 'active' : ''}" data-pp="${esc(x.id)}" aria-pressed="${x.id === p.id}">${esc(x.name)}</button>`).join('')}${all().length < 5 ? '<button class="chip" id="ppadd">+ Ny</button>' : ''}</div>
      <div class="mfacts">${fact('Totalt värde', complete ? kr(value) : '…')}${fact('Sedan start', complete ? `${signed(gain)} kr <small>(${signed((gain / p.start) * 100, 2)} %)</small>` : '…', complete ? dir(Math.round(gain)) : '')}${fact('Kontanter', kr(p.cash))}${fact('Idag', complete ? signed(day) + ' kr' : '…', dir(Math.round(day)))}</div>
      <div class="iqnote" role="status">${esc(msg)}</div>
      ${rows.length ? `<table class="ptable"><tr><th>Aktie</th><th>Värde</th><th>Idag</th><th>Totalt</th></tr>${rows.map((r) => {
        const total = r.value == null ? null : ((r.value - r.gav * r.shares) / (r.gav * r.shares)) * 100;
        return `<tr><td><button class="rlink" data-row="${esc(r.symbol)}" aria-expanded="${openRow === r.symbol}">${esc(r.name)} ›</button><br><span class="smuted">${num(r.shares)} st · köpt för ${num(r.gav, 2)} kr</span></td>
          <td>${r.value == null ? '–' : kr(r.value)}</td><td class="${dir(r.dayPct)}">${r.dayPct == null ? '–' : signed(r.dayPct, 2) + ' %'}</td><td class="${dir(total)}">${total == null ? '–' : signed(total, 2) + ' %'}</td></tr>`
          + (openRow === r.symbol ? `<tr><td colspan="4"><form data-sell="${esc(r.symbol)}"><label class="pfield">Antal aktier<input id="pptrade" class="qinput" inputmode="numeric" value="${r.shares}"></label>
            <button class="qbtn primary" name="sell">Sälj</button><button class="qbtn ghost" name="buy">Köp fler</button><button type="button" class="qlink" data-graph>Visa graf</button></form></td></tr>` : '');
      }).join('')}</table>` : '<p class="smuted">Inga aktier än. Sök upp en nedan och köp.</p>'}
      <div class="card"><h3 class="kth">Köp aktier</h3><input id="ppsearch" class="qinput" placeholder="Sök aktie" aria-label="Sök aktie att köpa" autocomplete="off" value="${esc(query)}"><div id="ppres"></div></div>
      ${p.log.length ? `<h3 class="kth">Historik</h3><table class="ptable"><tr><th>Affär</th><th>Kurs</th><th>Summa</th></tr>${p.log.map((l) => `<tr><td>${l.q > 0 ? 'Köp' : 'Sälj'} ${num(Math.abs(l.q))} ${esc(l.n)}<span class="smuted">${new Date(l.t).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' })}</span></td><td>${num(l.p, 2)}</td><td>${kr(Math.abs(l.q * l.p))}</td></tr>`).join('')}</table>` : ''}
      <button class="qlink" id="ppremove">${removing ? 'Tryck igen för att ta bort portföljen och historiken' : 'Ta bort portföljen'}</button>`;

    box.querySelectorAll('[data-pp]').forEach((b) => { b.onclick = () => { current = b.dataset.pp; openRow = null; picked = null; msg = ''; removing = false; draw(true); loadPrices(); }; });
    const add = box.querySelector('#ppadd');
    if (add) add.onclick = () => { creating = true; draw(true); };
    box.querySelectorAll('[data-row]').forEach((b) => { b.onclick = () => { openRow = openRow === b.dataset.row ? null : b.dataset.row; msg = ''; draw(true); }; });
    const sell = box.querySelector('[data-sell]');
    if (sell) {
      const x = p.positions.find((i) => i.symbol === sell.dataset.sell);
      sell.onsubmit = (e) => {
        e.preventDefault();
        const n = number(sell.querySelector('#pptrade').value);
        trade(x.symbol, x.name, e.submitter?.name === 'buy' ? n : -n);
      };
      sell.querySelector('[data-graph]').onclick = () => window.openStock(x.symbol, x.name, 'portfolio', 'Portfölj');
    }
    box.querySelector('#ppremove').onclick = () => {
      if (!removing) { removing = true; return draw(true); }
      const list = all();
      list.splice(list.indexOf(p), 1);
      removing = false; current = null; openRow = null; msg = ''; draw(true); loadPrices(); ctx.save();
    };
    const search = box.querySelector('#ppsearch');
    search.oninput = () => {
      query = search.value;
      const q = query.trim(), no = ++searchNo;
      clearTimeout(timer); picked = null;
      if (!q) { results = []; note = ''; return drawBuy(); }
      timer = setTimeout(async () => {
        const r = await ctx.api({ action: 'search', q });
        if (no !== searchNo) return;
        results = r.ok ? r.results : [];
        note = r.ok ? (results.length ? '' : 'Ingen träff.') : 'Sökningen misslyckades.';
        drawBuy();
      }, 250);
    };
    drawBuy();
  }

  function alertLine(text) {
    let line = box.querySelector('#pperr');
    if (!line) { line = document.createElement('div'); line.id = 'pperr'; line.className = 'iqnote'; box.appendChild(line); }
    line.textContent = text;
  }

  window.paper = {
    render(el, context) { box = el; ctx = context; draw(); loadPrices(); },
    reset() { current = null; creating = false; openRow = null; picked = null; results = []; query = ''; note = ''; msg = ''; removing = false; },
  };
})();
