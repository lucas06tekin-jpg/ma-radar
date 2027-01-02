// Bolagsloggor från Logo.dev. Hämtas först när de syns; saknas en logga står bokstaven kvar.
// Nyckeln är den publika (pk_), gjord för att synas i appen. Gratiskontot tillåter 100 hämtningar per minut och besökare.
(() => {
  const KEY = 'pk_CPObjd8YRwaAUmjvq5l2Iw';
  const PER_MINUTE = 80;
  const url = (s) => `https://img.logo.dev/ticker/${encodeURIComponent(s)}?token=${KEY}&size=64&retina=true&format=png&fallback=404`;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const loaded = new Set(); // redan hämtade, ligger i webbläsarens cache
  const failed = new Map(); // saknas eller stoppades av spärren; prövas igen om en stund
  const queue = [];
  let sent = [], timer = 0;

  // egna kopior på vår server, för de viktigaste bolagen: de fungerar även om Logo.dev:s tak är nått
  let own = {};
  try { own = JSON.parse(localStorage.getItem('ma.logos')) || {}; } catch {}
  const C = window.CONFIG;
  fetch(C.SUPABASE_URL + '/rest/v1/rpc/ma_logo_list', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: '{}' })
    .then((r) => (r.ok ? r.json() : null))
    .then((list) => { if (!list) return; own = list; try { localStorage.setItem('ma.logos', JSON.stringify(list)); } catch {} })
    .catch(() => {});
  const copy = (s) => own[s] && `${C.SUPABASE_URL}/storage/v1/object/public/ma-logos/${encodeURIComponent(own[s])}`;

  // index och valutor har ingen logga
  window.logo = (symbol, name, cls = '') => {
    const ok = symbol && !/[\^=]/.test(symbol);
    return `<span class="logo ${cls}"${ok ? ` data-logo="${esc(symbol)}"` : ''} aria-hidden="true">${esc(String(name || symbol || '?').trim().charAt(0).toUpperCase())}</span>`;
  };

  function put(el, done) {
    const img = new Image();
    img.alt = '';
    img.onload = () => { loaded.add(el.dataset.logo); el.textContent = ''; el.appendChild(img); el.classList.add('has'); done?.(); };
    // går vår kopia inte att hämta prövas Logo.dev
    img.onerror = () => {
      if (img.src.includes('/ma-logos/')) { img.src = url(el.dataset.logo); return; }
      failed.set(el.dataset.logo, Date.now());
    };
    img.src = copy(el.dataset.logo) || url(el.dataset.logo);
  }

  function pump() {
    clearTimeout(timer);
    const now = Date.now();
    sent = sent.filter((t) => now - t < 60000);
    while (queue.length && sent.length < PER_MINUTE) {
      const el = queue.shift();
      if (!el.isConnected) continue;
      if (!loaded.has(el.dataset.logo) && !own[el.dataset.logo]) sent.push(now); // egna kopior räknas inte mot spärren
      put(el);
    }
    if (queue.length) timer = setTimeout(pump, 60000 - (now - sent[0]) + 100);
  }

  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      queue.push(e.target);
    }
    pump();
  }, { rootMargin: '150px' });

  function scan() {
    document.querySelectorAll('[data-logo]:not([data-seen])').forEach((el) => {
      el.dataset.seen = '1';
      const s = el.dataset.logo;
      if (loaded.has(s)) return put(el); // direkt vid omritning, så att det inte blinkar
      if (Date.now() - (failed.get(s) || 0) < 300000) return;
      seen.observe(el);
    });
  }
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
})();
