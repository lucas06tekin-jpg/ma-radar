// Alla notisinställningar på ett ställe, öppnas från profilsidan.
// Varje del ritas av den modul som äger den, förutom affärs- och aktienotiserna som ritas här.
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rpc = (fn, args) => window.Terms.rpc(fn, args);
  // affärsfunktionerna svarar utan innehåll, så de anropas utan att svaret tolkas
  const api = (fn, args) => fetch(window.CONFIG.SUPABASE_URL + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: window.CONFIG.SUPABASE_KEY, Authorization: 'Bearer ' + window.CONFIG.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const readPass = () => { try { return sessionStorage.getItem('ma.admin') || localStorage.getItem('ma.admin') || null; } catch { return null; } };
  const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const BLOCKED = 'Notiser är blockerade. Tillåt dem för appen i telefonens inställningar.';
  const fail = (e) => (e.message === 'blocked' ? BLOCKED : 'Det gick inte: ' + e.message);

  const panel = document.createElement('div');
  panel.id = 'notis';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Notiser');
  panel.innerHTML = `<div class="nsheet">
    <div class="nhead"><h3 class="qh">Notiser</h3><button class="chip" id="nclose">Stäng</button></div>
    <div id="nblocked"></div>
    <div class="card" id="nhealth" style="padding:0" hidden></div>
    <div class="card" id="nbrief" style="padding:0"></div>
    <div class="card" id="nstreak" style="padding:0"></div>
    <div class="card" id="ndeals" style="padding:0"></div>
    <div class="card" id="nnote" style="padding:0"></div>
    <div class="card" id="nstocks" style="padding:0"></div>
    <div class="card" id="niq" style="padding:0"></div>
    <div class="card" id="ncal" style="padding:0"></div>
    <div class="card" id="jnote" style="padding:0"></div>
    <div class="card" id="tpush" style="padding:0"></div>
    <div class="card" style="padding:0"><button class="nnotehead" id="nquizhead" aria-expanded="false"><span>Quizpåminnelser</span><span class="nchev">▼</span></button><div class="nnotebody" id="nquiz" hidden></div></div>
  </div>`;
  document.body.appendChild(panel);
  const $ = (s) => panel.querySelector(s);

  const head = (id, title, state, open) => `<button class="nnotehead" id="${id}" aria-expanded="${open}"><span>${title}${state == null ? '' : `: <b>${state ? 'På' : 'Av'}</b>`}</span><span class="nchev">${open ? '▲' : '▼'}</span></button>`;

  // ---------- morgonbrief ----------
  const brief = { open: false, on: false, msg: '' };
  async function loadBrief() {
    const ep = await window.PushUtil.currentEndpoint();
    brief.on = !!ep && (await rpc('ma_brief_on', { p_endpoint: ep })) === true;
    renderBrief();
  }
  function renderBrief() {
    $('#nbrief').innerHTML = head('bhead', 'Morgonbrief', brief.on, brief.open) + (brief.open ? `<div class="nnotebody">
      <p class="iqnote">Vardagar kl. 8: senaste börsläget, dollarkursen och dagens rapporter och utdelningar.</p>
      <button class="qbtn ${brief.on ? 'ghost' : 'primary'}" id="btoggle">${brief.on ? 'Stäng av morgonbriefen' : 'Slå på morgonbriefen'}</button>
      <div class="iqnote" role="status">${esc(brief.msg)}</div></div>` : '');
    $('#bhead').onclick = () => { brief.open = !brief.open; renderBrief(); };
    const toggle = $('#btoggle');
    if (toggle) toggle.onclick = async () => {
      try {
        const blocked = window.PushUtil.blockedReason();
        if (blocked) throw new Error(blocked);
        const j = (await window.PushUtil.ensure()).toJSON();
        const r = await rpc('ma_brief_set', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_on: !brief.on });
        if (!r.ok) throw new Error('Kunde inte spara.');
        brief.on = !brief.on; brief.msg = brief.on ? 'Morgonbriefen är på.' : 'Morgonbriefen är av.';
      } catch (e) { brief.msg = fail(e); }
      renderBrief();
    };
  }

  // ---------- svitpåminnelse ----------
  const streak = { open: false, on: false, msg: '' };
  async function loadStreak() {
    const ep = window.account.email ? await window.PushUtil.currentEndpoint() : null;
    streak.on = !!ep && (await window.account.rpc('ma_streak_on', { p_endpoint: ep })) === true;
    renderStreak();
  }
  function renderStreak() {
    const me = !!window.account.email;
    $('#nstreak').innerHTML = head('khead', '🔥 Svitpåminnelse', me ? streak.on : null, streak.open) + (streak.open ? `<div class="nnotebody">${!me ? '<p class="iqnote">Logga in under Profil för att få påminnelsen.</p>' : `
      <p class="iqnote">Kl. 19, om du har minst två dagar i rad och inte har svarat på dagens fråga eller gjort ett quiz i dag.</p>
      <button class="qbtn ${streak.on ? 'ghost' : 'primary'}" id="ktoggle">${streak.on ? 'Stäng av påminnelsen' : 'Slå på påminnelsen'}</button>
      <div class="iqnote" role="status">${esc(streak.msg)}</div>`}</div>` : '');
    $('#khead').onclick = () => { streak.open = !streak.open; renderStreak(); };
    const toggle = $('#ktoggle');
    if (toggle) toggle.onclick = async () => {
      try {
        const blocked = window.PushUtil.blockedReason();
        if (blocked) throw new Error(blocked);
        const j = (await window.PushUtil.ensure()).toJSON();
        await window.progress.sync();
        const r = await window.account.rpc('ma_streak_set', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_on: !streak.on });
        if (!r.ok) throw new Error('Kunde inte spara.');
        streak.on = !streak.on; streak.msg = streak.on ? 'Påminnelsen är på.' : 'Påminnelsen är av.';
      } catch (e) { streak.msg = fail(e); }
      renderStreak();
    };
  }

  // ---------- driftvarningar (visas bara för appens ägare) ----------
  const health = { open: false, data: null, msg: '' };
  async function loadHealth() {
    if (window.account.email) {
      const ep = await window.PushUtil.currentEndpoint().catch(() => null);
      health.data = await window.account.rpc('ma_health_status', { p_endpoint: ep || '' });
    } else health.data = null;
    renderHealth();
  }
  function renderHealth() {
    const d = health.data, box = $('#nhealth');
    box.hidden = !d?.owner;
    if (box.hidden) return;
    const problems = d.problems || [];
    box.innerHTML = head('hhead', 'Driftvarningar', !!d.on, health.open) + (health.open ? `<div class="nnotebody">
      <p class="iqnote">Varje morgon kl. 8 kontrolleras att kurser, nyheter, affärer och jobb fortfarande hämtas. Du får en notis bara om något är fel.</p>
      <p class="iqnote">${d.at ? `Senast kontrollerat ${new Date(d.at).toLocaleString('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: ${problems.length ? problems.map(esc).join('. ') + '.' : 'allt fungerar.'}` : 'Ingen kontroll har körts än.'}</p>
      <button class="qbtn ${d.on ? 'ghost' : 'primary'}" id="htoggle">${d.on ? 'Stäng av driftvarningar' : 'Slå på driftvarningar'}</button>
      <div class="iqnote" role="status">${esc(health.msg)}</div></div>` : '');
    $('#hhead').onclick = () => { health.open = !health.open; renderHealth(); };
    const toggle = $('#htoggle');
    if (toggle) toggle.onclick = async () => {
      try {
        const blocked = window.PushUtil.blockedReason();
        if (blocked) throw new Error(blocked);
        const j = (await window.PushUtil.ensure()).toJSON();
        const r = await window.account.rpc('ma_health_set', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_on: !d.on });
        if (!r.ok) throw new Error('Kunde inte spara.');
        d.on = !d.on; health.msg = d.on ? 'Påslaget. En testnotis är på väg.' : 'Avstängt.';
      } catch (e) { health.msg = fail(e); }
      renderHealth();
    };
  }

  // ---------- affärer ----------
  const deals = { open: false, on: false, msg: '' };
  const currentSub = async () => {
    if (!window.PushUtil.supported) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  };
  async function loadDeals() {
    const sub = await currentSub().catch(() => null);
    deals.on = !!sub && get('ma.deals') !== '0'; // saknas värdet (äldre installation) räknas en prenumeration som på
    renderDeals();
  }
  function renderDeals() {
    const min = Number(get('ma.dealsMin')) || 1;
    $('#ndeals').innerHTML = head('dhead', 'Affärsnotiser', deals.on, deals.open) + (deals.open ? `<div class="nnotebody">
      <div class="qlabel">Vilka affärer ger notis</div>
      <div class="qchips">${[[1, 'Alla'], [3, 'Viktiga'], [5, 'Megaaffärer']].map(([v, l]) => `<button class="chip ${v === min ? 'active' : ''}" data-dmin="${v}">${l}</button>`).join('')}</div>
      <button class="qbtn primary" id="dsave">${deals.on ? 'Uppdatera' : 'Slå på affärsnotiser'}</button>
      ${deals.on ? '<button class="qbtn ghost" id="doff">Stäng av affärsnotiser</button>' : ''}
      <div class="iqnote" role="status">${esc(deals.msg)}</div></div>` : '');
    $('#dhead').onclick = () => { deals.open = !deals.open; renderDeals(); };
    panel.querySelectorAll('[data-dmin]').forEach((b) => { b.onclick = () => { set('ma.dealsMin', b.dataset.dmin); deals.msg = ''; renderDeals(); }; });
    const save = $('#dsave'), off = $('#doff');
    if (save) save.onclick = async () => {
      try {
        const blocked = window.PushUtil.blockedReason();
        if (blocked) throw new Error(blocked);
        const j = (await window.PushUtil.ensure()).toJSON();
        const r = await api('ma_subscribe', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_min: Number(get('ma.dealsMin')) || 1 });
        if (!r.ok) throw new Error('Kunde inte nå servern.');
        set('ma.deals', '1'); deals.on = true; deals.msg = 'Sparat. Du får en notis om nya affärer.';
      } catch (e) { deals.msg = fail(e); }
      renderDeals();
    };
    if (off) off.onclick = async () => {
      try {
        const sub = await currentSub();
        if (sub) {
          const r = await api('ma_unsubscribe', { p_endpoint: sub.endpoint });
          if (!r.ok) throw new Error('Kunde inte nå servern.');
          // telefonens prenumeration behålls om någon annan notistyp använder den
          const u = await rpc('ma_push_uses', { p_endpoint: sub.endpoint });
          if (u && u.ok !== false && !(u.reminder || u.news || u.jobs || u.tracker || u.stocks)) await sub.unsubscribe();
        }
        set('ma.deals', '0'); deals.on = false; deals.msg = 'Affärsnotiserna är avstängda.';
      } catch (e) { deals.msg = fail(e); }
      renderDeals();
    };
  }

  // ---------- aktier ----------
  const st = { open: false, on: false, hour: 18, msg: '' };
  // inloggat konto, annars det gamla lösenordet
  const me = () => !!window.account.email;
  async function loadStocks() {
    const pass = readPass();
    if (me() || pass) {
      if (me()) await window.account.claim();
      const r = await (me() ? window.account.rpc('ma_me_stocks') : rpc('ma_stocks_list', { p_pass: pass }));
      if (r.ok) st.hour = r.hour ?? 18;
      const ep = await window.PushUtil.currentEndpoint();
      st.on = !!ep && (await (me() ? window.account.rpc('ma_me_push_on', { p_endpoint: ep }) : rpc('ma_stock_push_on', { p_endpoint: ep }))) === true;
    }
    renderStocks();
  }
  function renderStocks() {
    const hh = (h) => String(h).padStart(2, '0') + '.00';
    const pass = readPass();
    $('#nstocks').innerHTML = head('shead', 'Aktienotiser', me() || pass ? st.on : null, st.open) + (st.open ? `<div class="nnotebody">${!me() && !pass ? '<p class="iqnote">Logga in under Profil för att få aktienotiser.</p>' : `
      <p class="iqnote">Nyheter och rapporter för dina bevakade aktier, och den dagliga uppdateringen för aktier där du slagit på den.</p>
      <label class="shour">Klockslag för daglig uppdatering <select id="nhour" class="qinput">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === st.hour ? 'selected' : ''}>${hh(h)}</option>`).join('')}</select></label>
      <button class="qbtn ${st.on ? 'ghost' : 'primary'}" id="stoggle">${st.on ? 'Stäng av aktienotiser' : 'Slå på aktienotiser'}</button>
      <div class="iqnote" role="status">${esc(st.msg)}</div>`}</div>` : '');
    $('#shead').onclick = () => { st.open = !st.open; renderStocks(); };
    const hour = $('#nhour'), toggle = $('#stoggle');
    if (hour) hour.onchange = async () => {
      const args = { p_id: null, p_on: null, p_hour: Number(hour.value) };
      const r = await (me() ? window.account.rpc('ma_me_daily', args) : rpc('ma_stock_daily_set', { p_pass: pass, ...args }));
      if (r.ok) st.hour = Number(hour.value);
      st.msg = r.ok ? 'Klockslaget är sparat.' : 'Det gick inte att spara.';
      renderStocks();
    };
    if (toggle) toggle.onclick = async () => {
      try {
        const blocked = window.PushUtil.blockedReason();
        if (blocked) throw new Error(blocked);
        const j = (await window.PushUtil.ensure()).toJSON();
        const args = { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_on: !st.on };
        const r = await (me() ? window.account.rpc('ma_me_push', args) : rpc('ma_stock_push_set', { p_pass: pass, ...args }));
        if (!r.ok) throw new Error('Kunde inte spara.');
        st.on = !st.on; st.msg = st.on ? 'Aktienotiser är på.' : 'Aktienotiser är av.';
      } catch (e) { st.msg = fail(e); }
      renderStocks();
    };
  }

  // ---------- panelen ----------
  function open(show) {
    panel.hidden = false;
    document.body.style.overflow = 'hidden';
    const blocked = window.PushUtil.blockedReason();
    $('#nblocked').innerHTML = blocked ? `<div class="banner">${esc(blocked)}</div>` : '';
    renderBrief(); renderStreak(); renderDeals(); renderStocks();
    loadStreak().catch(() => {});
    loadBrief().catch(() => {});
    loadHealth().catch(() => {});
    loadDeals().catch(() => {}); loadStocks().catch(() => {});
    window.IqDaily.mount($('#niq'), show === 'iq');
    window.AppCalendar.note($('#ncal'));
    window.NewsNotes.mount();
    window.JobNotes.mount();
    window.TrackerNotes.mount();
    if (show === 'iq') $('#niq').scrollIntoView({ block: 'center' });
  }
  const close = () => { panel.hidden = true; document.body.style.overflow = ''; };

  $('#nclose').onclick = close;
  panel.addEventListener('click', (e) => { if (e.target === panel) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) close(); });
  $('#nquizhead').onclick = () => {
    const body = $('#nquiz'), show = body.hidden;
    body.hidden = !show;
    $('#nquizhead').setAttribute('aria-expanded', show);
    $('#nquizhead .nchev').textContent = show ? '▲' : '▼';
    if (show) window.Reminder.mount(body);
  };
  window.openNotiser = open;
})();
