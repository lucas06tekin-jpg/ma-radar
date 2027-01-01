// Startsidan "Idag": det viktigaste från de funktioner man har på, och en fråga om dagen.
(() => {
  const el = document.querySelector('#view-home');
  const C = window.CONFIG;
  const H = { apikey: C.SUPABASE_KEY, Authorization: 'Bearer ' + C.SUPABASE_KEY };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const iso = (d) => new Date(d).toLocaleDateString('sv-SE');
  const daysTo = (date) => Math.round((Date.parse(date + 'T12:00') - Date.parse(iso(Date.now()) + 'T12:00')) / 864e5);
  const when = (date) => { const n = daysTo(date); return n === 0 ? 'i dag' : n === 1 ? 'i morgon' : `om ${n} dagar`; };
  const pct = (v) => (v > 0 ? '+' : '') + v.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' %';
  const pass = () => { try { return sessionStorage.getItem('ma.admin') || localStorage.getItem('ma.admin') || null; } catch { return null; } };
  const table = async (path) => { const r = await fetch(`${C.SUPABASE_URL}/rest/v1/${path}`, { headers: H }); if (!r.ok) throw new Error('server'); return r.json(); };
  const $ = (id) => el.querySelector('#' + id);
  const section = (id, title, body, view, link) => { const box = $(id); if (box) box.innerHTML = `<h3 class="kth">${title}</h3>${body}${view ? `<button class="qlink" data-go="${view}">${link} ›</button>` : ''}`; bind(box); };

  function go(view) {
    const [name, part] = view.split(':');
    window.showView(name);
    if (part) document.querySelector(`#jseg [data-v="${part}"]`)?.click();
  }
  const bind = (box) => box?.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => go(b.dataset.go); });

  // ---------- bevakade aktier ----------
  async function stocks() {
    const me = !!window.account.email, old = !me && pass();
    if (!me && !old) return section('tstocks', 'Dina aktier', '<p class="smuted">Logga in för att se dina bevakningar här.</p>', 'profile', 'Logga in');
    try {
      if (me) await window.account.claim();
      const list = me ? await window.account.rpc('ma_me_stocks') : await window.Terms.rpc('ma_stocks_list', { p_pass: old });
      if (!list.ok) throw new Error();
      if (!list.stocks.length) return section('tstocks', 'Dina aktier', '<p class="smuted">Du bevakar inga aktier än.</p>', 'stocks', 'Lägg till');
      const res = await fetch(C.SUPABASE_URL + '/functions/v1/ma-quote', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(me ? { token: await window.account.token() } : { pass: old }) });
      const r = await res.json();
      if (!r.ok) throw new Error();
      // störst rörelse först
      const rows = list.stocks.map((s) => ({ ...s, q: r.quotes[s.id] })).filter((s) => s.q?.change != null).sort((a, b) => Math.abs(b.q.change) - Math.abs(a.q.change)).slice(0, 5);
      section('tstocks', 'Dina aktier', rows.map((s) => `<div class="kt"><span><button class="rlink" data-s="${esc(s.q.symbol)}" data-n="${esc(s.name)}">${esc(s.name)} ›</button></span><b class="${s.q.change > 0 ? 'sup' : s.q.change < 0 ? 'sdown' : ''}">${pct(s.q.change)}</b></div>`).join('') || '<p class="smuted">Inga kurser just nu.</p>', 'stocks', 'Alla bevakningar');
      el.querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => window.openStock(b.dataset.s, b.dataset.n, 'home', 'Idag'); });
    } catch { section('tstocks', 'Dina aktier', '<p class="smuted">Kunde inte hämta kurserna.</p>', 'stocks', 'Till Aktier'); }
  }

  // ---------- ansökningar ----------
  async function applications() {
    const own = window.AppCalendar.soon();
    let ads = [];
    try {
      const rows = await table(`ma_jobs?select=headline,employer,deadline,url&level=in.(praktik,trainee,junior)&deadline=gte.${encodeURIComponent(new Date().toISOString())}&order=deadline&limit=3`);
      ads = rows.map((j) => ({ title: `${j.employer || 'Okänd arbetsgivare'}: ${j.headline}`, date: iso(j.deadline), url: j.url }));
    } catch {}
    const row = (x) => `<div class="kt"><span>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a>` : `<b>${esc(x.title)}</b>`}<span class="smuted">${esc(x.kind || 'Sista ansökan')} ${when(x.date)}</span></span></div>`;
    section('tjobs', 'Stänger snart', [...own, ...ads].sort((a, b) => a.date.localeCompare(b.date)).map(row).join('') || '<p class="smuted">Inget stänger de närmaste dagarna.</p>', 'jobs:cal', 'Ansökningskalendern');
  }

  // ---------- senaste affären ----------
  async function deal() {
    try {
      // den viktigaste bland de 20 senaste, vid lika den nyaste
      const d = (await table('ma_deals?select=data&order=created_at.desc&limit=20')).map((x) => x.data).sort((a, b) => (b.importance || 1) - (a.importance || 1))[0];
      if (!d) return section('tdeal', 'Aktuell affär', '<p class="smuted">Inga affärer än.</p>');
      section('tdeal', 'Aktuell affär', `<p><b>${/^(okänd|okänt|unknown|null|n\/a)?$/i.test(String(d.acquirer || '').trim()) ? '' : esc(d.acquirer) + ' → '}${esc(d.target)}</b></p><p class="smuted">${esc(d.summary)}</p>`, 'deals', 'Alla affärer');
    } catch { section('tdeal', 'Aktuell affär', '<p class="smuted">Kunde inte hämta affären.</p>', 'deals', 'Till Affärer'); }
  }

  // ---------- dagens fråga ----------
  const read = () => { try { return JSON.parse(localStorage.getItem('ma.daily')) || {}; } catch { return {}; } };
  const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return iso(d); };
  // samma fråga och samma ordning hela dagen
  function pick(list) {
    let seed = [...iso(Date.now())].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
    const next = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
    const q = list[next(list.length)];
    const same = list.filter((x) => x.c === q.c && x.f !== q.f);
    const pool = same.length >= 3 ? same : list.filter((x) => x.f !== q.f);
    const options = [q];
    while (options.length < 4 && pool.length) options.push(pool.splice(next(pool.length), 1)[0]);
    for (let i = options.length - 1; i > 0; i--) { const j = next(i + 1); [options[i], options[j]] = [options[j], options[i]]; }
    return { q, options };
  }
  function daily() {
    const box = $('tdaily');
    if (!box || window.Terms.list.length < 4) return;
    const s = read(), today = iso(Date.now()), done = s.last === today;
    const streak = done || s.last === yesterday() ? s.streak || 0 : 0;
    const { q, options } = pick(window.Terms.list);
    box.innerHTML = `<h3 class="kth">Dagens fråga</h3>
      <p>Vad står <b>${esc(q.a)}</b> för?</p>
      <div class="qopts">${options.map((o, i) => `<button class="qopt ${done && o.a === q.a ? 'right' : done && o.a === s.choice ? 'wrong' : ''}" data-i="${i}" ${done ? 'disabled' : ''}>${esc(o.f)}</button>`).join('')}</div>
      ${done ? `<p class="smuted">${esc(q.s)}</p>` : ''}
      <p class="smuted">${streak ? `${streak} ${streak === 1 ? 'dag' : 'dagar'} i rad.` : 'Svara varje dag och bygg upp en svit.'}</p>`;
    box.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => {
      try { localStorage.setItem('ma.daily', JSON.stringify({ last: today, streak: streak + 1, choice: options[b.dataset.i].a })); } catch {}
      daily();
    }; });
  }

  window.onHomeShow = () => {
    const has = window.features.has;
    const wanted = [has('stocks') && 'tstocks', has('jobs') && 'tjobs', has('deals') && 'tdeal', has('quiz') && 'tdaily'].filter(Boolean);
    el.innerHTML = `<h2 class="qh">Idag</h2>${wanted.map((id) => `<div class="card" id="${id}"><p class="smuted">Hämtar…</p></div>`).join('')}`;
    if (has('stocks')) stocks();
    if (has('jobs')) applications();
    if (has('deals')) deal();
    daily();
  };
})();
