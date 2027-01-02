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
    $('#igrp').onclick = (e) => { const b = e.target.closest('[data-g]'); if (b) { grp = b.dataset.g; renderHome(); } };
    $('#imode').onclick = (e) => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; renderHome(); } };
    $('#istart').onclick = start;
  }

  function start() {
    const qs = pick(pool(), ROUND);
    round = { qs, i: 0, results: {}, draft: '', revealed: false, rated: null };
    renderQuestion();
  }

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

  // Anropas av flikhanteraren (tabs.js) när Intervju-fliken öppnas
  window.onInterviewShow = async () => {
    if (loading) return;
    if (!Q.length && !(await load())) return;
    await sync();
    view();
  };
})();
