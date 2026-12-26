// Börsrutorna under headern: OMXS30, S&P 500 och Nasdaq. Uppdateras varje minut medan appen är synlig.
(() => {
  const el = document.querySelector('#indices');
  const C = window.CONFIG;
  const num = (v) => v.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = (v) => (v > 0 ? '+' : '') + num(v);

  async function load() {
    try {
      const r = await (await fetch(C.SUPABASE_URL + '/functions/v1/ma-quote', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'indices' }) })).json();
      if (!r.ok) return;
      el.innerHTML = r.indices.filter((i) => i.price != null).map((i) => `
        <div class="ibox ${i.points < 0 ? 'down' : ''}">
          <span class="iname">${i.name}</span>
          <b>${num(i.price)}</b>
          <span>${i.points < 0 ? '▼' : '▲'} ${sign(i.change)} %</span>
          <span class="ismall">${sign(i.points)} · ${new Date(i.time).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' })}</span>
        </div>`).join('');
      el.hidden = !el.innerHTML;
    } catch {} // vid fel står senaste värdena kvar
  }

  load();
  setInterval(() => { if (!document.hidden) load(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
})();
