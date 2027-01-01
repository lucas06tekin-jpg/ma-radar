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
  // ett avsnitt: rubrik med "Visa alla" till höger och innehållet i ett kort
  function section(id, title, body, view, link = 'Visa alla', bare = false) {
    const box = $(id);
    if (!box) return;
    box.innerHTML = `<div class="hhead"><h3>${title}</h3>${view ? `<button class="hlink" data-go="${view}">${link}</button>` : ''}</div>${bare ? body : `<div class="hcard">${body}</div>`}`;
    bind(box);
  }
  const pill = (c) => (c == null ? '<span class="pill">–</span>' : `<span class="pill ${c > 0 ? 'up' : c < 0 ? 'down' : ''}">${pct(c)}</span>`);
  const ago = (d) => { const m = Math.max(1, Math.round((Date.now() - Date.parse(d)) / 60000)); return m < 60 ? `${m} min sedan` : m < 1440 ? `${Math.round(m / 60)} h sedan` : `${Math.round(m / 1440)} d sedan`; };
  const kr = (v) => Math.round(v).toLocaleString('sv-SE') + ' kr';
  const signedKr = (v) => (v > 0 ? '+' : '') + kr(v);
  const dir = (v) => (v > 0 ? 'sup' : v < 0 ? 'sdown' : '');

  function go(view) {
    const [name, part] = view.split(':');
    if (name === 'stocks' && part === 'search') return window.openSearch();
    window.showView(name);
    if (part) document.querySelector(`#jseg [data-v="${part}"]`)?.click();
  }
  const bind = (box) => box?.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => go(b.dataset.go); });

  // ---------- egna aktier: bevakningar och innehav ----------
  const quoteApi = async (body) => (await fetch(C.SUPABASE_URL + '/functions/v1/ma-quote', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

  // innehaven i portföljen: från kontot om man är inloggad, annars från enheten
  async function holdings(token) {
    let local = {};
    try { local = JSON.parse(localStorage.getItem('ma.portfolio')) || {}; } catch {}
    if (token) {
      try {
        const r = await fetch(C.SUPABASE_URL + '/rest/v1/ma_portfolio?select=holdings', { headers: { apikey: C.SUPABASE_KEY, Authorization: 'Bearer ' + token } });
        if (r.ok) { const rows = await r.json(); if (rows.length) return rows[0].holdings || []; }
      } catch {}
      if (local.owner && local.owner !== window.account.email) return [];
    } else if (local.owner) return []; // listan hör till ett konto man loggat ut från
    return Array.isArray(local.items) ? local.items : [];
  }

  // nyheter om innehav som inte bevakas: bolagsnamnet måste finnas bland nyhetens bolag
  const simple = (n) => String(n || '').toLowerCase().replace(/\b(ab|inc|corp(oration)?|plc|asa|oyj|ltd|ser\.? ?[a-d]|class [a-c]|[ab])\b\.?/g, ' ').replace(/[^a-zåäö0-9]+/g, ' ').trim();
  async function holdingNews(names) {
    if (!names.length) return [];
    try {
      const rows = await table('ma_news?select=url,title,source,published,companies&order=published.desc&limit=150');
      const wanted = names.map((n) => ({ name: n, key: simple(n) })).filter((x) => x.key);
      return rows.flatMap((n) => {
        const hit = wanted.find((w) => (n.companies || []).some((c) => { const k = simple(c); return k && (k === w.key || k.startsWith(w.key + ' ') || w.key.startsWith(k + ' ')); }));
        return hit ? [{ ...n, about: hit.name }] : [];
      });
    } catch { return []; }
  }

  const empty = (id, text, view, link) => {
    $('tmine').innerHTML = '';
    section(id, 'Dina aktier', `<p class="smuted">${text}</p><button class="qbtn primary" data-go="${view}">${link}</button>`);
  };

  async function stocks() {
    const me = !!window.account.email, old = !me && pass();
    try {
      let list = { stocks: [], news: [] }, quotes = {}, token = null;
      if (me) { await window.account.claim(); token = await window.account.token(); }
      if (me || old) {
        list = me ? await window.account.rpc('ma_me_stocks') : await window.Terms.rpc('ma_stocks_list', { p_pass: old });
        if (!list.ok) throw new Error();
        if (list.stocks.length) {
          const r = await quoteApi(me ? { token } : { pass: old });
          if (!r.ok) throw new Error();
          quotes = r.quotes;
        }
      }
      const watched = list.stocks.map((s) => ({ name: s.name, symbol: quotes[s.id]?.symbol, change: quotes[s.id]?.change })).filter((s) => s.symbol);
      const own = (await holdings(token)).slice(0, 40);
      let prices = {};
      if (own.length) prices = (await quoteApi({ action: 'prices', symbols: own.map((h) => h.symbol) })).prices || {};
      const extra = own.filter((h) => !watched.some((s) => s.symbol === h.symbol));
      const rows = [...watched, ...extra.map((h) => ({ name: h.name || h.symbol, symbol: h.symbol, change: prices[h.symbol]?.change }))];

      if (!rows.length) {
        news([]);
        return me || old ? empty('tsum', 'Du har inga bevakningar eller innehav än.', 'stocks', 'Lägg till en aktie')
          : empty('tsum', 'Logga in för att se dina aktier och din portfölj här.', 'profile', 'Logga in');
      }

      // brickorna överst: störst rörelse först
      const tiles = [...rows].sort((a, b) => Math.abs(b.change || 0) - Math.abs(a.change || 0)).slice(0, 12);
      $('tmine').innerHTML = `<div class="tiles">${tiles.map((s) => `<button class="tile" data-s="${esc(s.symbol)}" data-n="${esc(s.name)}">
        <span class="tdot ${dir(s.change)}">${esc(s.name.trim().charAt(0).toUpperCase())}</span><span class="tname">${esc(s.name)}</span><span class="${dir(s.change) || 'smuted'}">${s.change == null ? '–' : pct(s.change)}</span></button>`).join('')}</div>`;

      // portföljens värde, om alla innehav har en kurs
      let total = '';
      const priced = own.filter((h) => prices[h.symbol] && h.shares > 0);
      if (priced.length) {
        let value = 0, day = 0, cost = 0;
        priced.forEach((h) => { const p = prices[h.symbol], v = h.shares * p.sek; value += v; day += p.change == null ? 0 : v - v / (1 + p.change / 100); cost += h.shares * (h.gav || 0); });
        total = `<div class="sumrow"><div><span class="smuted">Portföljvärde</span><b class="big">${kr(value)}</b></div>
          <div><span class="smuted">Senaste dagen</span><b class="big ${dir(day)}">${signedKr(day)}</b></div></div>
          <p class="smuted">Sedan köp: <span class="${dir(value - cost)}">${signedKr(value - cost)}${cost > 0 ? ` (${pct(((value - cost) / cost) * 100)})` : ''}</span>${priced.length < own.length ? ` · ${own.length - priced.length} innehav saknar kurs` : ''}</p>`;
      }
      const moved = rows.filter((s) => s.change != null).sort((a, b) => b.change - a.change);
      const line = (s) => `<button class="hrow" data-s="${esc(s.symbol)}" data-n="${esc(s.name)}"><span class="arrow ${dir(s.change)}">${s.change < 0 ? '↘' : '↗'}</span><span class="grow1">${esc(s.name)}</span>${pill(s.change)}</button>`;
      const group = (title, items) => (items.length ? `<h4 class="ksub">${title}</h4>${items.map(line).join('')}` : '');
      const best = moved.filter((s) => s.change >= 0).slice(0, 3), worst = moved.filter((s) => s.change < 0).slice(-3).reverse();
      section('tsum', own.length ? 'Din portfölj' : 'Dina aktier', total + group('Bäst', best) + group('Sämst', worst) || '<p class="smuted">Inga kurser just nu.</p>', own.length ? 'portfolio' : 'stocks');
      el.querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => window.openStock(b.dataset.s, b.dataset.n, 'home', 'Idag'); });

      const names = Object.fromEntries(list.stocks.map((s) => [s.id, s.name]));
      news([...list.news.map((n) => ({ ...n, about: names[n.stock_id] })), ...(await holdingNews(extra.map((h) => h.name).filter(Boolean)))]);
    } catch { news([]); empty('tsum', 'Kunde inte hämta kurserna.', 'stocks', 'Till Aktier'); }
  }

  // ---------- nyheter: om dina aktier, annars de viktigaste ----------
  async function news(mine) {
    const seen = new Set();
    let list = mine.sort((a, b) => Date.parse(b.published) - Date.parse(a.published)), title = 'Nyheter om dina aktier';
    if (!list.length) {
      title = 'Viktiga nyheter';
      try { list = await table('ma_news?select=url,title,source,published,summary_sv&importance=gte.4&order=published.desc&limit=3'); } catch {}
    }
    list = list.filter((n) => /^https?:/.test(n.url) && !seen.has(n.url) && seen.add(n.url)).slice(0, 3);
    section('tnews', title, list.map((n) => `<a class="hnews" href="${esc(n.url)}" target="_blank" rel="noopener">
      <span class="hmeta">${n.about ? `<b>${esc(n.about)}</b> · ` : ''}${esc(n.source)} · ${ago(n.published)}</span><b>${esc(n.title)}</b>${n.summary_sv ? `<span class="clamp">${esc(n.summary_sv)}</span>` : ''}</a>`).join('') || '<p class="smuted">Inga nyheter just nu.</p>', window.features.has('news') ? 'news' : null);
  }

  // ---------- börsen ----------
  async function market() {
    try {
      const r = await quoteApi({ action: 'indices' });
      if (!r.ok) throw new Error();
      section('tindex', 'Börsen', r.indices.filter((i) => i.price != null).map((i) => `<div class="hrow"><span class="grow1"><b>${esc(i.name)}</b><span class="smuted">${i.price.toLocaleString('sv-SE', { maximumFractionDigits: 2 })}</span></span>${pill(i.change)}</div>`).join(''), window.features.has('market') ? 'market' : null);
    } catch { section('tindex', 'Börsen', '<p class="smuted">Kunde inte hämta index.</p>'); }
  }

  // ---------- genvägar ----------
  const ICONS = {
    'stocks:search': '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.8-4.8"/>',
    portfolio: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    'jobs:cal': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    quiz: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.8-.9 1.5M12 17h.01"/>',
  };
  function shortcuts() {
    const list = [['stocks:search', 'Sök aktie'], ['portfolio', 'Portfölj'], ['jobs:cal', 'Kalender'], ['quiz', 'Quiz']].filter(([v]) => window.features.has(v.split(':')[0]));
    const box = $('tshort');
    box.innerHTML = list.length ? `<div class="hcard shorts">${list.map(([v, label]) => `<button data-go="${v}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[v]}</svg>${label}</button>`).join('')}</div>` : '';
    bind(box);
  }

  // ---------- ansökningar ----------
  async function applications() {
    const own = window.AppCalendar.soon();
    let ads = [];
    try {
      const rows = await table(`ma_jobs?select=headline,employer,deadline,url&level=in.(praktik,trainee,junior)&deadline=gte.${encodeURIComponent(new Date().toISOString())}&order=deadline&limit=3`);
      ads = rows.map((j) => ({ title: j.headline, who: j.employer || 'Okänd arbetsgivare', date: iso(j.deadline), url: j.url }));
    } catch {}
    const month = (d) => new Date(d + 'T12:00').toLocaleDateString('sv-SE', { month: 'short' }).replace('.', '');
    const row = (x) => {
      const inner = `<span class="datebox"><b>${Number(x.date.slice(8, 10))}</b>${month(x.date)}</span><span class="grow1"><b class="clamp">${esc(x.title)}</b><span class="smuted">${esc([x.who, `${x.kind || 'Sista ansökan'} ${when(x.date)}`].filter(Boolean).join(' · '))}</span></span>`;
      return x.url ? `<a class="hrow" href="${esc(x.url)}" target="_blank" rel="noopener">${inner}</a>` : `<div class="hrow">${inner}</div>`;
    };
    section('tjobs', 'Stänger snart', [...own, ...ads].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4).map(row).join('') || '<p class="smuted">Inget stänger de närmaste dagarna.</p>', 'jobs:cal', 'Kalendern');
  }

  // ---------- senaste affären ----------
  async function deal() {
    try {
      // den viktigaste bland de 20 senaste, vid lika den nyaste
      const d = (await table('ma_deals?select=data&order=created_at.desc&limit=20')).map((x) => x.data).sort((a, b) => (b.importance || 1) - (a.importance || 1))[0];
      if (!d) return section('tdeal', 'Aktuell affär', '<p class="smuted">Inga affärer än.</p>');
      const value = d.value_usd_bn ? `${Number(d.value_usd_bn).toLocaleString('sv-SE')} mdr USD` : d.value_text || '';
      section('tdeal', 'Aktuell affär', `${value ? `<span class="pill">${esc(value)}</span>` : ''}<p class="dname"><b>${/^(okänd|okänt|unknown|null|n\/a)?$/i.test(String(d.acquirer || '').trim()) ? '' : esc(d.acquirer) + ' → '}${esc(d.target)}</b></p><p class="smuted clamp3">${esc(d.summary)}</p>`, 'deals');
    } catch { section('tdeal', 'Aktuell affär', '<p class="smuted">Kunde inte hämta affären.</p>', 'deals'); }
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
    box.innerHTML = `<div class="hhead"><h3>Dagens fråga</h3></div><div class="hcard">
      <p>Vad står <b>${esc(q.a)}</b> för?</p>
      <div class="qopts">${options.map((o, i) => `<button class="qopt ${done && o.a === q.a ? 'right' : done && o.a === s.choice ? 'wrong' : ''}" data-i="${i}" ${done ? 'disabled' : ''}>${esc(o.f)}</button>`).join('')}</div>
      ${done ? `<p class="smuted">${esc(q.s)}</p>` : ''}
      <p class="smuted">${streak ? `${streak} ${streak === 1 ? 'dag' : 'dagar'} i rad.` : 'Svara varje dag och bygg upp en svit.'}</p></div>`;
    box.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => {
      try { localStorage.setItem('ma.daily', JSON.stringify({ last: today, streak: streak + 1, choice: options[b.dataset.i].a })); } catch {}
      daily();
    }; });
  }

  window.onHomeShow = () => {
    const has = window.features.has;
    const box = (id, on = true) => (on ? `<div id="${id}"></div>` : '');
    const wait = (id, on = true) => (on ? `<div id="${id}"><div class="hcard"><p class="smuted">Hämtar…</p></div></div>` : '');
    // två spalter på dator, en på mobilen (ordningen där sätts i stilmallen)
    el.innerHTML = `<h2 class="qh">Idag</h2><div class="home">
      <div class="hmain">${box('tmine', has('stocks'))}${wait('tsum', has('stocks'))}${wait('tnews', has('stocks') || has('news'))}${wait('tdeal', has('deals'))}</div>
      <div class="hside">${box('tshort')}${wait('tindex', has('stocks') || has('market'))}${wait('tjobs', has('jobs'))}${box('tdaily', has('quiz'))}</div></div>`;
    shortcuts();
    if (has('stocks')) stocks(); else if (has('news')) news([]);
    if (has('stocks') || has('market')) market();
    if (has('jobs')) applications();
    if (has('deals')) deal();
    daily();
  };
})();
