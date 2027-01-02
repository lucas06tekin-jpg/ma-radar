// Intervjuträning: svara på frågor i egna ord, jämför med facit och betygsätt dig själv.
// Frågorna ligger i iq.json och byggs av textfilerna i content/iq. Framstegen sparas på enheten,
// och på kontot när man är inloggad.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const root = () => $('#view-interview');
  const ROUND = 10;
  const GROUPS = { fit: 'Personliga frågor', deal: 'Affärer & rekonstruktion', tech: 'Tekniska frågor', brain: 'Hjärngympa' };
  const RATE = { missed: 'Missade', partial: 'Delvis', nailed: 'Klarade' };
  const LANGS = { en: 'English', sv: 'Svenska' };

  const get = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

  let Q = [];            // alla frågor
  let prog = new Map();  // qid -> { answer, rating, attempts }
  let synced = null;     // kontot vars framsteg har hämtats
  let loading = false;
  let grp = 'all';
  let lang = get('ma.iqlang') === 'sv' ? 'sv' : 'en';
  let mode = 'mix';      // mix | new | hard
  let round = null;      // { qs, i, results: {qid: rating}, draft, revealed, rated }
  let view = renderHome;

  // ---------- data ----------
  const save = () => set('ma.iqprog', Object.fromEntries(prog));
  async function load() {
    loading = true;
    root().innerHTML = '<div class="empty">Hämtar frågor…</div>';
    try {
      const r = await fetch('iq.json');
      if (r.ok) Q = await r.json();
    } catch {}
    loading = false;
    if (!Q.length) {
      root().innerHTML = '<div class="empty">Kunde inte hämta frågorna. Öppna fliken igen för att försöka på nytt.</div>';
      return false;
    }
    prog = new Map(Object.entries(get('ma.iqprog') || {}).map(([id, p]) => [Number(id), p]));
    return true;
  }
  // framsteg från kontot går före enhetens
  async function sync() {
    const who = window.account?.email;
    if (!who || synced === who) return;
    const r = await window.account.rpc('ma_iq_mine_load');
    if (!r.ok) return;
    synced = who;
    r.progress.forEach((p) => prog.set(Number(p.qid), { answer: p.answer, rating: p.rating, attempts: p.attempts }));
    save();
  }

  // ---------- hjälpare ----------
  const text = (q) => q[lang];
  const section = (q) => q.section[lang];
  const langChips = () => `<div class="qchips" id="ilang">${Object.entries(LANGS).map(([id, name]) => `<button class="chip ${lang === id ? 'active' : ''}" data-l="${id}">${name}</button>`).join('')}</div>`;
  const onLang = (redraw) => { $('#ilang').onclick = (e) => { const b = e.target.closest('[data-l]'); if (b) { lang = b.dataset.l; set('ma.iqlang', lang); redraw(); } }; };
  const rand = (n) => Math.floor(Math.random() * n);
  const weight = (q) => {
    const p = prog.get(q.id);
    if (!p || !p.rating) return 3;
    return { missed: 4, partial: 2.5, nailed: 0.5 }[p.rating] ?? 3;
  };
  function pool() {
    let p = grp === 'all' ? Q : Q.filter((q) => q.grp === grp);
    if (mode === 'new') p = p.filter((q) => !prog.get(q.id)?.rating);
    if (mode === 'hard') p = p.filter((q) => ['missed', 'partial'].includes(prog.get(q.id)?.rating));
    return p;
  }
  function pick(p, n) {
    const left = [...p], out = [];
    while (out.length < n && left.length) {
      const total = left.reduce((t, q) => t + weight(q), 0);
      let r = Math.random() * total, i = 0;
      for (; i < left.length - 1; i++) { r -= weight(left[i]); if (r <= 0) break; }
      out.push(left.splice(i, 1)[0]);
    }
    return out;
  }
  const paras = (t) => String(t).split(/\n{2,}/).map((x) => `<p>${esc(x.trim())}</p>`).join('');

  // ---------- dagens fråga ----------
  const missed = () => [...prog].filter(([, p]) => ['missed', 'partial'].includes(p.rating)).map(([id]) => id);
  function today() {
    const day = new Date().toLocaleDateString('sv-SE');
    const saved = get('ma.iqtoday');
    let q = saved?.day === day && Q.find((x) => x.id === saved.id);
    if (!q) {
      const hard = new Set(missed());
      const from = hard.size ? Q.filter((x) => hard.has(x.id)) : Q;
      q = from[rand(from.length)] || Q[rand(Q.length)];
      set('ma.iqtoday', { day, id: q.id });
    }
    return q;
  }
  function ask(qs) {
    round = { qs, i: 0, results: {}, draft: '', revealed: false, rated: null };
    renderQuestion();
  }

  // ---------- startsida ----------
  function renderHome() {
    view = renderHome;
    const answered = [...prog.values()].filter((p) => p.rating).length;
    const nailed = [...prog.values()].filter((p) => p.rating === 'nailed').length;
    const hard = [...prog.values()].filter((p) => ['missed', 'partial'].includes(p.rating)).length;
    const n = pool().length;
    root().innerHTML = `
      <div class="card">
        <h2 class="qh">Intervjuträning</h2>
        <p class="qsub">Skriv ditt svar, titta på facit och betygsätt dig själv. Det du missar kommer tillbaka oftare.</p>
        <div class="qstats">
          <div><b>${answered}</b><span>besvarade av ${Q.length}</span></div>
          <div><b>${nailed}</b><span>klarade</span></div>
          <div><b>${hard}</b><span>att öva mer på</span></div>
        </div>
        <div class="iqblock book"><h4>Dagens fråga</h4><p>${esc(text(today()).q)}</p></div>
        <button class="qbtn primary" id="itoday">Svara på dagens fråga</button>
        <button class="qbtn ghost" id="inotis">Få dagens fråga som notis</button>
        <div class="qlabel">Språk</div>
        ${langChips()}
        <div class="qlabel">Område</div>
        <div class="qchips" id="igrp">
          <button class="chip ${grp === 'all' ? 'active' : ''}" data-g="all">Alla</button>
          ${Object.entries(GROUPS).map(([id, name]) => `<button class="chip ${grp === id ? 'active' : ''}" data-g="${id}">${esc(name)}</button>`).join('')}
        </div>
        <div class="qlabel">Urval</div>
        <div class="qchips" id="imode">
          <button class="chip ${mode === 'mix' ? 'active' : ''}" data-m="mix">Blandat</button>
          <button class="chip ${mode === 'new' ? 'active' : ''}" data-m="new">Nya frågor</button>
          <button class="chip ${mode === 'hard' ? 'active' : ''}" data-m="hard">Det jag missat</button>
        </div>
        <button class="qbtn primary" id="istart" ${n < 1 ? 'disabled' : ''}>${n < 1 ? 'Inga frågor i det här urvalet' : `Starta (${Math.min(ROUND, n)} frågor)`}</button>
        <p class="iqnote">Svaren i facit är förslag. Kontrollera siffror och regler innan en intervju. Dina framsteg sparas på den här enheten, och på ditt konto när du är inloggad.</p>
      </div>`;
    onLang(renderHome);
    $('#itoday').onclick = () => ask([today()]);
    $('#inotis').onclick = () => window.openNotiser('iq');
    $('#igrp').onclick = (e) => { const b = e.target.closest('[data-g]'); if (b) { grp = b.dataset.g; renderHome(); } };
    $('#imode').onclick = (e) => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; renderHome(); } };
    $('#istart').onclick = start;
  }

  function start() { ask(pick(pool(), ROUND)); }

  // ---------- fråga ----------
  function renderQuestion() {
    view = renderQuestion;
    const q = round.qs[round.i];
    const prev = prog.get(q.id);
    const last = round.i + 1 >= round.qs.length;
    root().innerHTML = `
      <div class="qprog"><span>Fråga ${round.i + 1} av ${round.qs.length}</span><span>${Object.keys(round.results).length} betygsatta</span></div>
      <div class="qbar"><i style="width:${(round.i / round.qs.length) * 100}%"></i></div>
      <div class="card qcard" style="padding:14px">
        <div class="iqsec">${esc(GROUPS[q.grp])} · ${esc(section(q))}</div>
        ${langChips()}
        <div class="iqq">${esc(text(q).q)}</div>
        ${prev && prev.rating ? `<p class="iqprev">Förra gången: ${esc(RATE[prev.rating])}${prev.answer ? ' · du svarade: ' + esc(prev.answer.length > 160 ? prev.answer.slice(0, 160) + '…' : prev.answer) : ''}</p>` : ''}
        <textarea id="ians" class="qinput iqarea" placeholder="Skriv ditt svar här, som om du svarade i intervjun…" maxlength="8000"
          autocapitalize="sentences" spellcheck="false" ${round.revealed ? 'readonly' : ''}>${esc(round.draft)}</textarea>
        <div id="iactions"></div>
      </div>`;
    onLang(renderQuestion);
    $('#ians').addEventListener('input', (e) => { round.draft = e.target.value; });
    renderActions(q, last);
    if (!round.revealed) $('#ians').focus();
  }

  function renderActions(q, last) {
    const el = $('#iactions');
    if (!round.revealed) {
      el.innerHTML = `<button class="qbtn primary" id="ireveal">Visa facit</button><button class="qbtn ghost" id="iskip">Hoppa över</button>`;
      $('#ireveal').onclick = () => { round.revealed = true; renderQuestion(); $('#ibook')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
      $('#iskip').onclick = () => advance(last);
      return;
    }
    el.innerHTML = `
      <div class="iqblock book" id="ibook"><h4>Förslag på svar</h4>${paras(text(q).a)}</div>
      <div class="qlabel">Hur gick det?</div>
      <div class="iqrate">${Object.entries(RATE).map(([k, v]) => `<button data-r="${k}" class="${round.rated === k ? 'picked' : ''}" ${round.rated ? 'disabled' : ''}>${esc(v)}</button>`).join('')}</div>
      <div id="isaveMsg" class="iqnote"></div>
      ${round.rated ? `<button class="qbtn primary" id="inext">${last ? 'Se resultat' : 'Nästa →'}</button>` : ''}`;
    $('#ibook').scrollIntoView({ block: 'nearest' });
    el.querySelector('.iqrate').onclick = async (e) => {
      const b = e.target.closest('[data-r]');
      if (!b || round.rated) return;
      const rating = b.dataset.r;
      el.querySelectorAll('.iqrate button').forEach((x) => { x.disabled = true; });
      const old = prog.get(q.id);
      const answer = round.draft.trim();
      prog.set(q.id, { answer, rating, attempts: (old?.attempts || 0) + 1 });
      save();
      window.IqDaily.update(); // notisen ska känna till vad man har missat
      if (window.account?.email) {
        const r = await window.account.rpc('ma_iq_mine_save', { p_qid: q.id, p_answer: answer, p_rating: rating });
        if (!r.ok) $('#isaveMsg').textContent = 'Sparat på enheten, men inte på kontot.';
      }
      round.results[q.id] = rating;
      round.rated = rating;
      const msg = $('#isaveMsg')?.textContent || '';
      renderActions(q, last);
      $('#isaveMsg').textContent = msg;
    };
    const next = $('#inext');
    if (next) next.onclick = () => advance(last);
  }

  function advance(last) {
    round.i++;
    round.draft = ''; round.revealed = false; round.rated = null;
    last ? renderResult() : renderQuestion();
  }

  // ---------- resultat ----------
  function renderResult() {
    view = renderResult;
    const vals = Object.values(round.results);
    const c = (k) => vals.filter((v) => v === k).length;
    const skipped = round.qs.length - vals.length;
    const hard = round.qs.filter((q) => ['missed', 'partial'].includes(round.results[q.id]));
    root().innerHTML = `
      <div class="card">
        <h2 class="qh">Klart!</h2>
        <div class="qstats">
          <div><b>${c('nailed')}</b><span>klarade</span></div>
          <div><b>${c('partial')}</b><span>delvis</span></div>
          <div><b>${c('missed')}</b><span>missade</span></div>
        </div>
        ${skipped ? `<p class="qsub">${skipped} hoppades över.</p>` : ''}
        ${hard.length ? `<div class="qlabel">Öva mer på dessa</div>${hard.map((q) => `<div class="qmiss"><b>${esc(RATE[round.results[q.id]])}</b>${esc(text(q).q)}</div>`).join('')}` : ''}
        <button class="qbtn primary" id="iagain">Spela igen</button>
        <button class="qbtn ghost" id="ihome">Till startsidan</button>
      </div>`;
    $('#iagain').onclick = start;
    $('#ihome').onclick = () => { round = null; renderHome(); };
  }

  // ---------- notisen ----------
  const rpc = (fn, args) => window.Terms.rpc(fn, args);
  const note = { box: null, open: false, on: false, hour: 12, msg: '' };
  const missedSaved = () => Object.entries(get('ma.iqprog') || {}).filter(([, p]) => ['missed', 'partial'].includes(p.rating)).map(([id]) => Number(id)).slice(-500);
  async function send(on, hour) {
    const j = (await window.PushUtil.ensure()).toJSON();
    const r = await rpc('ma_iq_push_set', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_on: on, p_hour: hour, p_lang: lang, p_missed: missedSaved() });
    if (!r.ok) throw new Error('Kunde inte spara.');
    note.on = on; note.hour = hour;
    return j.endpoint;
  }
  function drawNote() {
    const el = note.box;
    if (!el) return;
    el.innerHTML = `<button class="nnotehead" id="iqhead" aria-expanded="${note.open}"><span>Dagens intervjufråga: <b>${note.on ? 'På' : 'Av'}</b></span><span class="nchev">${note.open ? '▲' : '▼'}</span></button>` + (note.open ? `<div class="nnotebody">
      <p class="iqnote">En fråga om dagen, oftast en du har missat. Språket följer valet på intervjusidan.</p>
      <label class="shour">Klockslag <select id="iqhour" class="qinput">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === note.hour ? 'selected' : ''}>${String(h).padStart(2, '0')}.00</option>`).join('')}</select></label>
      <button class="qbtn ${note.on ? 'ghost' : 'primary'}" id="iqtoggle">${note.on ? 'Stäng av dagens fråga' : 'Slå på dagens fråga'}</button>
      ${note.on ? '<button class="qbtn ghost" id="iqtest">Skicka en testfråga nu</button>' : ''}
      <div class="iqnote" role="status">${esc(note.msg)}</div></div>` : '');
    el.querySelector('#iqhead').onclick = () => { note.open = !note.open; drawNote(); };
    const act = (fn) => async () => {
      try {
        const blocked = window.PushUtil.blockedReason();
        if (blocked) throw new Error(blocked);
        await fn();
      } catch (e) { note.msg = e.message === 'blocked' ? 'Notiser är blockerade. Tillåt dem för appen i telefonens inställningar.' : 'Det gick inte: ' + e.message; }
      drawNote();
    };
    const hour = el.querySelector('#iqhour');
    if (!hour) return;
    hour.onchange = act(async () => {
      note.hour = Number(hour.value);
      if (note.on) { await send(true, note.hour); note.msg = 'Klockslaget är sparat.'; }
    });
    el.querySelector('#iqtoggle').onclick = act(async () => { await send(!note.on, note.hour); note.msg = note.on ? 'Dagens fråga är på.' : 'Dagens fråga är av.'; });
    const test = el.querySelector('#iqtest');
    if (test) test.onclick = act(async () => {
      const r = await rpc('ma_iq_push_test', { p_endpoint: await window.PushUtil.currentEndpoint() });
      note.msg = r.ok ? 'Testfrågan är skickad. Den dyker upp om några sekunder.' : r.error === 'wait' ? 'Vänta en halv minut mellan testerna.' : 'Det gick inte att skicka.';
    });
  }
  window.IqDaily = {
    async mount(box, open) {
      note.box = box; note.msg = '';
      if (open) note.open = true;
      drawNote();
      const ep = await window.PushUtil.currentEndpoint().catch(() => null);
      if (!ep) return;
      const r = await rpc('ma_iq_push_get', { p_endpoint: ep });
      note.on = !!r.on;
      if (r.on) note.hour = r.hour;
      drawNote();
    },
    // håller serverns lista över missade frågor aktuell
    async update() {
      const ep = await window.PushUtil.currentEndpoint().catch(() => null);
      if (!ep) return;
      const r = await rpc('ma_iq_push_get', { p_endpoint: ep });
      if (r.on) await send(true, r.hour).catch(() => {});
    },
  };

  // Anropas av flikhanteraren (tabs.js) när Intervju-fliken öppnas
  window.onInterviewShow = async () => {
    if (loading) return;
    if (!Q.length && !(await load())) return;
    await sync();
    // en notis öppnar sin egen fråga
    const url = new URL(location.href), id = Number(url.searchParams.get('iq'));
    if (id) {
      url.searchParams.delete('iq');
      history.replaceState(null, '', url.pathname + url.search + url.hash);
      const q = Q.find((x) => x.id === id);
      if (q) return ask([q]);
    }
    view();
  };
})();
