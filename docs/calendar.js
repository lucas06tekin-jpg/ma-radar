// Ansökningskalendern under Jobb: sista ansökningsdagar ur annonserna och egna datum, med påminnelser.
// Egna datum sparas på enheten. Slår man på påminnelser skickas titel och datum till servern.
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rpc = (fn, args) => window.Terms.rpc(fn, args);
  const KINDS = ['Sista ansökan', 'Ansökan öppnar', 'Test eller intervju', 'Event'];
  const STUDENT = ['praktik', 'trainee', 'junior'];
  const iso = (d) => new Date(d).toLocaleDateString('sv-SE');
  const daysTo = (date) => Math.round((Date.parse(date + 'T12:00') - Date.parse(iso(Date.now()) + 'T12:00')) / 864e5);
  const when = (date) => { const n = daysTo(date); return n === 0 ? 'i dag' : n === 1 ? 'i morgon' : `om ${n} dagar`; };
  const month = (date) => new Date(date + 'T12:00').toLocaleDateString('sv-SE', { month: 'long', year: 'numeric' });
  const day = (date) => new Date(date + 'T12:00').toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' });

  let el = null, jobs = () => [], on = false, msg = '', more = false;
  const read = () => { try { const v = JSON.parse(localStorage.getItem('ma.cal')); return Array.isArray(v) ? v : []; } catch { return []; } };
  const write = (list) => { try { localStorage.setItem('ma.cal', JSON.stringify(list)); } catch {} };
  const upcoming = () => read().filter((x) => daysTo(x.date) >= 0).sort((a, b) => a.date.localeCompare(b.date));

  // servern får en kopia av datumen så att den kan påminna
  async function push(turnOn) {
    const sub = (await window.PushUtil.ensure()).toJSON();
    const items = upcoming().slice(0, 100).map((x) => ({ title: `${x.kind}: ${x.title}`.slice(0, 120), date: x.date }));
    const r = await rpc('ma_cal_set', { p_endpoint: sub.endpoint, p_p256dh: sub.keys.p256dh, p_auth: sub.keys.auth, p_items: items, p_on: turnOn });
    if (!r.ok) throw new Error('Kunde inte spara.');
  }
  function save(list) {
    write(list);
    draw();
    if (on) push(true).catch(() => { msg = 'Ändringen sparades, men påminnelserna kunde inte uppdateras.'; draw(); });
  }

  function draw() {
    if (!el) return;
    if (el.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && el.querySelector('#kt')?.value) return;
    const own = upcoming(), have = new Set(own.map((x) => x.ref).filter(Boolean));
    const ads = jobs().filter((j) => j.deadline && STUDENT.includes(j.level) && new Date(j.deadline) > new Date())
      .map((j) => ({ ...j, date: iso(j.deadline) })).sort((a, b) => a.date.localeCompare(b.date));
    const shown = more ? ads : ads.slice(0, 20);
    let last = '';
    el.innerHTML = `
      <p class="qsub">Håll koll på när ansökningar stänger. Lägg in egna datum för program som inte ligger i annonserna.</p>
      <div class="card"><h3 class="kth">Mina datum</h3>
        ${own.length ? own.map((x) => `<div class="kt"><span><b>${esc(x.title)}</b><span class="smuted">${esc(x.kind)} · ${day(x.date)} · ${when(x.date)}</span></span><button class="qlink" data-del="${esc(x.id)}" aria-label="Ta bort ${esc(x.title)}">Ta bort</button></div>`).join('') : '<p class="smuted">Inga datum än.</p>'}
        <button class="qbtn ${on ? 'ghost' : 'primary'}" id="kremind">${on ? 'Stäng av påminnelser' : 'Påminn mig en vecka och en dag innan'}</button>
        <div class="iqnote" role="status">${esc(msg || (on ? 'Påminnelser är på. De kommer kl. 9.' : ''))}</div>
      </div>
      <form class="card" id="kform"><h3 class="kth">Lägg till datum</h3>
        <label class="pfield">Företag eller program<input id="kt" class="qinput" maxlength="80" required></label>
        <label class="pfield">Vad gäller det?<select id="kk" class="qinput">${KINDS.map((k) => `<option>${k}</option>`).join('')}</select></label>
        <label class="pfield">Datum<input id="kd" type="date" class="qinput" min="${iso(Date.now())}" required></label>
        <button class="qbtn primary">Lägg till</button>
      </form>
      <h3 class="kth">Sista ansökan i annonserna</h3>
      <p class="smuted">Praktik, trainee och juniorjobb.</p>
      ${shown.length ? shown.map((j) => {
        const head = month(j.date) !== last ? `<div class="qlabel">${(last = month(j.date))}</div>` : '';
        return `${head}<div class="kt"><span><a href="${esc(j.url)}" target="_blank" rel="noopener">${esc(j.headline)}</a><span class="smuted">${esc(j.employer || 'Okänd arbetsgivare')} · ${day(j.date)} · ${when(j.date)}</span></span>
          <button class="chip ${have.has(j.id) ? 'active' : ''}" data-add="${esc(j.id)}" ${have.has(j.id) ? 'disabled' : ''}>${have.has(j.id) ? 'Tillagd' : '+ Mina'}</button></div>`;
      }).join('') : '<p class="smuted">Inga annonser med sista ansökningsdag just nu.</p>'}
      ${ads.length > shown.length ? `<button class="qbtn ghost" id="kmore">Visa alla ${ads.length}</button>` : ''}`;

    el.querySelector('#kform').onsubmit = (e) => {
      e.preventDefault();
      const title = el.querySelector('#kt').value.trim(), date = el.querySelector('#kd').value;
      if (!title || !date || daysTo(date) < 0) return;
      const entry = { id: Date.now().toString(36), title, date, kind: el.querySelector('#kk').value };
      e.target.reset(); document.activeElement?.blur(); msg = '';
      save([...read(), entry]);
    };
    el.querySelectorAll('[data-del]').forEach((b) => { b.onclick = () => { msg = ''; save(read().filter((x) => x.id !== b.dataset.del)); }; });
    el.querySelectorAll('[data-add]').forEach((b) => { b.onclick = () => {
      const j = ads.find((x) => x.id === b.dataset.add);
      msg = ''; save([...read(), { id: Date.now().toString(36), ref: j.id, title: `${j.employer || ''}, ${j.headline}`.replace(/^, /, '').slice(0, 80), date: j.date, kind: KINDS[0] }]);
    }; });
    const m = el.querySelector('#kmore');
    if (m) m.onclick = () => { more = true; draw(); };
    el.querySelector('#kremind').onclick = async () => {
      try {
        const blocked = window.PushUtil.blockedReason();
        if (blocked) throw new Error(blocked);
        await push(!on);
        on = !on; msg = on ? '' : 'Påminnelserna är avstängda.';
      } catch (e) { msg = e.message === 'blocked' ? 'Notiser är blockerade. Tillåt dem för appen i telefonens inställningar.' : 'Det gick inte: ' + e.message; }
      draw();
    };
  }

  window.AppCalendar = {
    async mount(box, getJobs) {
      el = box; jobs = getJobs; msg = '';
      draw();
      const ep = await window.PushUtil.currentEndpoint().catch(() => null);
      if (ep) { on = (await rpc('ma_cal_on', { p_endpoint: ep })) === true; draw(); }
    },
    refresh: () => draw(),
  };
})();
