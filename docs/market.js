// Fliken Börs: index, valutor, räntor och råvaror, vinnare och förlorare på Stockholmsbörsen samt branschindex.
(() => {
  const el = document.querySelector('#view-market');
  const C = window.CONFIG;
  const SEGS = [['large', 'Large Cap'], ['mid', 'Mid Cap'], ['small', 'Small Cap'], ['all', 'Alla']];
  let data = null, seg = 'large', failed = false, at = 0;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, d = 2) => v.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d });
  const sign = (v) => (v > 0 ? '+' : '') + num(v);
  const dir = (v) => (v > 0 ? 'sup' : v < 0 ? 'sdown' : '');

  const tile = (i) => `
    <div class="mtile">
      <span>${i.name}</span>
      <b>${num(i.price, i.kind === 'fx' || i.kind === 'rate' ? 2 : i.price > 1000 ? 0 : 2)}${i.kind === 'rate' ? ' %' : ''}</b>
      <span class="${dir(i.change)}">${i.change == null ? '–' : sign(i.change) + (i.kind === 'rate' ? ' p.e.' : ' %')}</span>
    </div>`;

  const table = (title, rows) => `
    <div>
      <h3 class="kth">${title}</h3>
      ${rows.length ? `<table class="ptable"><tr><th>Aktie</th><th>+/- %</th><th>Senast</th></tr>${rows.map((r) => `
        <tr><td>${esc(r.name)}</td><td class="${dir(r.change)}">${sign(r.change)}</td><td>${num(r.price)}</td></tr>`).join('')}</table>` : '<p class="smuted">Inga aktier.</p>'}
    </div>`;

  function render() {
    if (!data) {
      el.innerHTML = `<div class="empty">${failed ? 'Kunde inte hämta börsen. Försök igen om en stund.' : 'Hämtar börsen…'}</div>`;
      return;
    }
    const s = data.segments[seg], total = s.up + s.down + s.flat;
    const when = data.time ? new Date(data.time).toLocaleDateString('sv-SE', { day: 'numeric', month: 'long' }) : '';
    el.innerHTML = `
      <h2 class="qh">Börsen idag</h2>
      <p class="qsub">${when ? `Senaste handelsdag ${when}. ` : ''}Kurserna kan vara fördröjda.</p>
      ${data.tiles.map((g) => `<h3 class="kth">${g.title}</h3><div class="mtiles">${g.items.map(tile).join('')}</div>`).join('')}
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
    el.querySelectorAll('[data-seg]').forEach((b) => { b.onclick = () => { seg = b.dataset.seg; render(); }; });
  }

  async function load() {
    if (Date.now() - at < 60000) return;
    at = Date.now();
    try {
      const r = await (await fetch(C.SUPABASE_URL + '/functions/v1/ma-market', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: '{}' })).json();
      if (!r.ok) throw new Error();
      data = r; failed = false;
    } catch { failed = true; at = 0; } // vid fel står senaste siffrorna kvar
    render();
  }

  window.onMarketShow = () => { render(); load(); };
  setInterval(() => { if (!document.hidden && !el.hidden) load(); }, 5 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !el.hidden) load(); });
})();
