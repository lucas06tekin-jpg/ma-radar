// Profilsidan: konto (Supabase Auth) och val av vilka funktioner appen visar.
// Kontot har egna aktiebevakningar och en egen portfölj. Jobbspåraren är också per konto.
(() => {
  const el = document.querySelector('#view-profile');
  const C = window.CONFIG;
  const FEATURES = [
    ['stocks', 'Aktier', 'Bevaka bolag, se grafer, rapporter och konkurrenter.'],
    ['market', 'Börs', 'Index, vinnare och förlorare och alla aktier på Stockholmsbörsen.'],
    ['news', 'Nyheter', 'Finansnyheter med svenska sammanfattningar.'],
    ['deals', 'Affärer', 'Företagsaffärer i världen med bedömning.'],
    ['portfolio', 'Portfölj', 'Lägg in dina innehav och se värde och utveckling.'],
    ['jobs', 'Jobb', 'Lediga tjänster och jobbspårare.'],
    ['quiz', 'Quiz', 'Öva på finansbegrepp.'],
    ['interview', 'Intervju', 'Öva på intervjufrågor.'],
    ['glossary', 'Ordlista', 'Slå upp finansiella begrepp.'],
  ];
  const ALL = FEATURES.map((f) => f[0]);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const set = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} };

  let session = get('ma.session'); // { access, refresh, expires, email, name }
  let mode = 'login', msg = '', busy = false, recovering = false;

  // ---------- funktionsval ----------
  const hidden = () => { const h = get('ma.hidden'); return Array.isArray(h) ? h : []; };
  const enabled = () => { const list = ALL.filter((k) => !hidden().includes(k)); return list.length ? list : ALL; };
  function applyTabs() {
    const on = enabled();
    document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.dataset.view !== 'home' && !on.includes(t.dataset.view); }); // Idag finns alltid
    if (window.updateNav) window.updateNav();
  }
  window.features = { enabled, has: (k) => enabled().includes(k) };

  async function rpc(fn, args = {}) {
    const t = await token();
    if (!t) return { ok: false, error: 'network' };
    try {
      const res = await fetch(C.SUPABASE_URL + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: C.SUPABASE_KEY, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
      return res.ok ? await res.json() : { ok: false, error: 'network' };
    } catch { return { ok: false, error: 'network' }; }
  }
  // bevakningar som lagts in med det gamla lösenordet flyttas till kontot, om enheten kommer ihåg lösenordet
  let claimed = null;
  async function claim() {
    const email = session?.email;
    if (!email || claimed === email) return;
    let pass = null;
    try { pass = sessionStorage.getItem('ma.admin') || localStorage.getItem('ma.admin'); } catch {}
    if (!pass) return;
    const r = await rpc('ma_me_claim', { p_pass: pass });
    if (r.ok || r.error === 'forbidden') claimed = email;
  }
  window.account = { token: () => token(), rpc, claim, get email() { return session?.email || null; } };

  // ---------- servern ----------
  async function auth(path, { method = 'POST', body, token } = {}) {
    try {
      const res = await fetch(C.SUPABASE_URL + '/auth/v1/' + path, { method, headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const data = await res.json().catch(() => ({}));
      return res.ok ? { ok: true, data } : { ok: false, status: res.status, code: data.error_code || data.error || '' };
    } catch { return { ok: false, code: 'network' }; }
  }
  const ERRORS = {
    invalid_credentials: 'Fel e-post eller lösenord.',
    email_not_confirmed: 'Bekräfta först din e-post via länken i mejlet.',
    user_already_exists: 'Det finns redan ett konto med den e-posten.',
    weak_password: 'Lösenordet är för svagt. Använd minst 8 tecken.',
    same_password: 'Välj ett annat lösenord än det gamla.',
    email_address_invalid: 'E-postadressen godtas inte.',
    email_address_not_authorized: 'Det går ännu inte att skicka mejl till den adressen.',
    over_email_send_rate_limit: 'För många mejl har skickats. Försök igen om en stund.',
    over_request_rate_limit: 'För många försök. Vänta en stund.',
    network: 'Kunde inte nå servern.',
  };
  const errorText = (r) => ERRORS[r.code] || 'Något gick fel. Försök igen.';
  const appUrl = () => location.origin + location.pathname;

  function keep(d) {
    const meta = d.user?.user_metadata || {};
    session = { access: d.access_token, refresh: d.refresh_token, expires: Date.now() + (d.expires_in || 3600) * 1000, email: d.user?.email || session?.email || '', name: meta.name || '' };
    set('ma.session', session);
    if (Array.isArray(meta.hidden)) { set('ma.hidden', meta.hidden); applyTabs(); }
  }
  const forget = () => { session = null; set('ma.session', null); };

  // giltig nyckel; förnyas när den är på väg att gå ut
  let renewing = null;
  async function token() {
    if (!session) return null;
    if (Date.now() < session.expires - 60000) return session.access;
    renewing ||= renew().finally(() => { renewing = null; });
    return renewing;
  }
  async function renew() {
    const r = await auth('token?grant_type=refresh_token', { body: { refresh_token: session.refresh } });
    if (r.ok) { keep(r.data); return session.access; }
    if (r.status === 400 || r.status === 401 || r.status === 403) forget(); // inloggningen gäller inte längre
    return null;
  }
  async function saveProfile(data) {
    const t = await token();
    if (!t) return { ok: false, code: 'network' };
    return auth('user', { method: 'PUT', token: t, body: { data } });
  }
  // hämtar valen som sparats på kontot, t.ex. från en annan enhet
  async function sync() {
    const t = await token();
    if (!t) return;
    const r = await auth('user', { method: 'GET', token: t });
    if (!r.ok) return;
    const meta = r.data.user_metadata || {};
    session.name = meta.name || ''; session.email = r.data.email || session.email; set('ma.session', session);
    if (Array.isArray(meta.hidden)) { set('ma.hidden', meta.hidden); applyTabs(); }
    if (!el.hidden && !el.contains(document.activeElement)) render();
  }

  // ---------- sidan ----------
  const field = (id, label, type, complete, value = '') => `<label class="pfield">${label}<input id="${id}" class="qinput" type="${type}" autocomplete="${complete}" value="${esc(value)}" required ${type === 'password' && complete === 'new-password' ? 'minlength="8"' : ''}></label>`;

  function account() {
    if (recovering) return `<form id="pnew" class="card"><h3 class="kth">Välj nytt lösenord</h3>${field('ppass', 'Nytt lösenord (minst 8 tecken)', 'password', 'new-password')}<button class="qbtn primary">Spara lösenordet</button></form>`;
    if (session) return `<div class="card"><h3 class="kth">Ditt konto</h3><p class="smuted">Inloggad som ${esc(session.email)}</p>
      <form id="pname">${field('pnamein', 'Namn', 'text', 'name', session.name)}<button class="qbtn primary">Spara namnet</button></form>
      <button class="qbtn ghost" id="pout">Logga ut</button></div>`;
    const signup = mode === 'signup';
    return `<div class="card"><div class="qchips">${[['login', 'Logga in'], ['signup', 'Skapa konto']].map(([k, v]) => `<button class="chip ${mode === k ? 'active' : ''}" data-mode="${k}" aria-pressed="${mode === k}">${v}</button>`).join('')}</div>
      <form id="pform">
        ${signup ? field('pnamein', 'Namn', 'text', 'name') : ''}
        ${field('pmail', 'E-post', 'email', 'email')}
        ${field('ppass', signup ? 'Lösenord (minst 8 tecken)' : 'Lösenord', 'password', signup ? 'new-password' : 'current-password')}
        <button class="qbtn primary" ${busy ? 'disabled' : ''}>${signup ? 'Skapa konto' : 'Logga in'}</button>
      </form>
      ${signup ? '' : '<button class="qlink" id="pforgot">Glömt lösenordet?</button>'}</div>`;
  }

  function render() {
    const on = enabled();
    el.innerHTML = `
      <h2 class="qh">${session?.name ? `Hej ${esc(session.name)}` : 'Profil'}</h2>
      <p class="qsub">Ditt konto och vad din Din Finans ska innehålla.</p>
      <div class="iqnote" role="status">${esc(msg)}</div>
      ${account()}
      <div class="card pnotis"><div><b>Notiser</b><p class="smuted">Välj vad du vill få notiser om.</p></div><button class="chip" id="pnotisbtn" aria-haspopup="dialog">Öppna</button></div>
      <h3 class="kth">Anpassa Din Finans</h3>
      <p class="smuted">Lägg till och ta bort funktioner i menyn. ${session ? 'Valet sparas på ditt konto.' : 'Valet sparas på den här enheten. Logga in för att få med det till andra enheter.'}</p>
      <div class="pfeatures">${FEATURES.map(([k, name, text]) => { const has = on.includes(k); return `<div class="card pfeature ${has ? 'on' : ''}">
        <div><b>${name}</b><p class="smuted">${text}</p></div>
        <button class="chip ${has ? '' : 'active'}" data-feature="${k}" aria-pressed="${has}" aria-label="${has ? 'Ta bort' : 'Lägg till'} ${name}" ${has && on.length === 1 ? 'disabled' : ''}>${has ? 'Ta bort' : 'Lägg till'}</button></div>`; }).join('')}</div>`;
    bind();
  }

  async function run(work) {
    if (busy) return;
    busy = true;
    try { msg = await work(); } finally { busy = false; render(); }
  }

  function bind() {
    const val = (id) => el.querySelector('#' + id)?.value.trim() || '';
    const raw = (id) => el.querySelector('#' + id)?.value || '';
    el.querySelector('#pnotisbtn').onclick = () => window.openNotiser();
    el.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { mode = b.dataset.mode; msg = ''; render(); }; });
    el.querySelectorAll('[data-feature]').forEach((b) => { b.onclick = async () => {
      const on = enabled(), k = b.dataset.feature;
      const next = on.includes(k) ? on.filter((x) => x !== k) : ALL.filter((x) => x === k || on.includes(x));
      if (!next.length) return;
      const off = ALL.filter((x) => !next.includes(x));
      set('ma.hidden', off); applyTabs(); msg = ''; render();
      if (session && !(await saveProfile({ hidden: off })).ok) { msg = 'Valet sparades här men inte på kontot.'; render(); }
    }; });

    const form = el.querySelector('#pform');
    if (form) form.onsubmit = (e) => {
      e.preventDefault();
      const email = val('pmail'), password = raw('ppass'), name = val('pnamein'), signup = mode === 'signup';
      run(async () => {
        if (!signup) {
          const r = await auth('token?grant_type=password', { body: { email, password } });
          if (!r.ok) return errorText(r);
          keep(r.data);
          if (!Array.isArray(r.data.user?.user_metadata?.hidden)) await saveProfile({ hidden: hidden() });
          return 'Du är inloggad.';
        }
        const r = await auth('signup?redirect_to=' + encodeURIComponent(appUrl()), { body: { email, password, data: { name, hidden: hidden() } } });
        if (!r.ok) return errorText(r);
        if (r.data.access_token) { keep(r.data); return 'Kontot är skapat.'; }
        mode = 'login';
        return `Vi har skickat ett mejl till ${email}. Tryck på länken där och logga sedan in här.`;
      });
    };
    const forgot = el.querySelector('#pforgot');
    if (forgot) forgot.onclick = () => {
      const email = val('pmail');
      if (!email) { msg = 'Skriv din e-post först.'; return render(); }
      run(async () => {
        const r = await auth('recover?redirect_to=' + encodeURIComponent(appUrl()), { body: { email } });
        return r.ok ? 'Finns kontot har vi skickat en länk för att byta lösenord.' : errorText(r);
      });
    };
    const name = el.querySelector('#pname');
    if (name) name.onsubmit = (e) => {
      e.preventDefault();
      const value = val('pnamein');
      run(async () => {
        const r = await saveProfile({ name: value });
        if (!r.ok) return errorText(r);
        session.name = value; set('ma.session', session);
        return 'Namnet är sparat.';
      });
    };
    const fresh = el.querySelector('#pnew');
    if (fresh) fresh.onsubmit = (e) => {
      e.preventDefault();
      const password = raw('ppass');
      run(async () => {
        const r = await auth('user', { method: 'PUT', token: await token(), body: { password } });
        if (!r.ok) return errorText(r);
        recovering = false;
        return 'Lösenordet är bytt.';
      });
    };
    const out = el.querySelector('#pout');
    if (out) out.onclick = () => run(async () => {
      const endpoint = await window.PushUtil.currentEndpoint().catch(() => null);
      if (endpoint) {
        await rpc('ma_me_push', { p_endpoint: endpoint, p_p256dh: '', p_auth: '', p_on: false });
        await window.Terms.rpc('ma_tracker_push_delete', { p_endpoint: endpoint }); // inga jobbpåminnelser efter utloggning
      }
      const t = await token();
      if (t) await auth('logout?scope=local', { token: t });
      forget();
      return 'Du är utloggad.';
    });
  }

  // länken i bekräftelse- och återställningsmejlet leder hit med nycklarna i adressen
  const link = new URLSearchParams(location.hash.slice(1));
  if (link.get('access_token') || link.get('error_code')) {
    if (link.get('access_token')) {
      keep({ access_token: link.get('access_token'), refresh_token: link.get('refresh_token'), expires_in: Number(link.get('expires_in')) });
      recovering = link.get('type') === 'recovery';
      msg = recovering ? '' : 'Din e-post är bekräftad och du är inloggad.';
    } else msg = 'Länken är ogiltig eller har gått ut.';
    try { history.replaceState(null, '', location.pathname + location.search + '#profil'); } catch {}
  }

  applyTabs();
  document.querySelector('#profilebtn').addEventListener('click', () => window.showView('profile'));
  window.onProfileShow = () => { render(); sync(); };
  if (session) sync();
})();
