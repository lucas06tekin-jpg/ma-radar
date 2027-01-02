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

  // Kontrollerat mot bolagens egna sidor. Datum anges bara där sidan skriver ett exakt datum.
  const CHECKED = '1 januari 2027';
  const SEB = 'https://sebgroup.com/sv/karriar/nyexaminerade-och-studenter/';
  const PROGRAMS = [
    { id: 'seb-tech', firm: 'SEB', name: 'Tech Trainee 2027–28 (tech-roller)', closes: '2027-01-10', text: 'Sista ansökan 10 januari 2027 kl. 23.59.', url: SEB + 'tech-trainee-programme' },
    { id: 'nordea-grad', firm: 'Nordea', name: 'Graduate Programme (hela koncernen)', opens: '2027-02-01', closes: '2027-02-14', text: 'Ansökan 1–14 februari 2027. Start i början av september.', url: 'https://www.nordea.com/en/careers/nordea-graduate-programme' },
    { id: 'seb-ib', firm: 'SEB', name: 'Investment Banking Internship', text: 'Två gånger om året, med deadline i slutet av september och i slutet av februari.', url: SEB + 'praktik/investment-banking-internship' },
    { id: 'seb-wealth', firm: 'SEB', name: 'Wealth & Asset Management Internship', text: 'En gång per år, deadline i slutet av oktober. Lanseras våren 2027.', url: SEB + 'praktik/wealth--asset-management-internship' },
    { id: 'seb-cib', firm: 'SEB', name: 'Summer Internship, Corporate & Investment Banking', text: 'En gång per år, från slutet av september till mitten av oktober.', url: SEB + 'praktik/summer-internship' },
    { id: 'seb-int', firm: 'SEB', name: 'International Trainee Programme 2028–29', text: 'Ansökan öppnar hösten 2027.', url: SEB + 'trainee-program-pa-seb/internationellt-traineeprogram' },
    { id: 'shb-summer', firm: 'Handelsbanken', name: 'Sommarjobb', text: 'Annonseras under vårterminen bland lediga jobb.', url: 'https://www.handelsbanken.se/sv/om-oss/jobba-hos-oss/student' },
    { id: 'dnbc-ib', firm: 'DNB Carnegie', name: 'Internship Investment Banking', text: 'Fem perioder fördelade över året, inga ansökningsdatum angivna. Sidan är från 2022, så kontrollera att uppgiften gäller.', url: 'https://www.carnegie.se/internship-pa-investment-banking/' },
    { id: 'ey', firm: 'EY', name: 'Student- och graduateroller', text: 'De flesta graduateroller öppnar under hösten, många studentprogram under vintern.', url: 'https://www.ey.com/sv_se/careers/early-careers' },
  ];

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
    const added = list.length > read().length;
    write(list);
    if (added && !on) msg = 'Datumet är sparat. Tryck på knappen ovan om du vill få en påminnelse.';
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
      <h3 class="kth">Stora program</h3>
      <p class="smuted">Kontrollerat ${CHECKED} på bolagens egna sidor. Datum kan ändras, så öppna källan innan du planerar.</p>
      ${PROGRAMS.map((p) => {
        const open = p.closes && daysTo(p.closes) >= 0;
        return `<div class="kt"><span><b>${esc(p.firm)}: ${esc(p.name)}</b><span class="smuted">${p.closes && !open ? 'Ansökan har stängt. ' : ''}${esc(p.text)}${open ? ` Stänger ${when(p.closes)}.` : ''}</span><a href="${p.url}" target="_blank" rel="noopener">Källa ↗</a></span>
          ${open ? `<button class="chip ${have.has(p.id) ? 'active' : ''}" data-prog="${p.id}" ${have.has(p.id) ? 'disabled' : ''}>${have.has(p.id) ? 'Tillagd' : '+ Mina'}</button>` : ''}</div>`;
      }).join('')}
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
    el.querySelectorAll('[data-prog]').forEach((b) => { b.onclick = () => {
      const p = PROGRAMS.find((x) => x.id === b.dataset.prog), title = `${p.firm}, ${p.name}`.slice(0, 80), id = Date.now().toString(36);
      const add = [{ id, ref: p.id, title, date: p.closes, kind: KINDS[0] }];
      if (p.opens && daysTo(p.opens) >= 0) add.push({ id: id + 'o', ref: p.id, title, date: p.opens, kind: KINDS[1] });
      msg = ''; save([...read(), ...add]);
    }; });
    const m = el.querySelector('#kmore');
    if (m) m.onclick = () => { more = true; draw(); };
    el.querySelector('#kremind').onclick = async () => { await toggle(); draw(); };
  }

  // slår påminnelserna av eller på, och ger felet i klartext
  async function toggle() {
    try {
      const blocked = window.PushUtil.blockedReason();
      if (blocked) throw new Error(blocked);
      await push(!on);
      on = !on; msg = on ? '' : 'Påminnelserna är avstängda.';
    } catch (e) { msg = e.message === 'blocked' ? 'Notiser är blockerade. Tillåt dem för appen i telefonens inställningar.' : 'Det gick inte: ' + e.message; }
  }
  const load = async () => {
    const ep = await window.PushUtil.currentEndpoint().catch(() => null);
    if (ep) on = (await rpc('ma_cal_on', { p_endpoint: ep })) === true;
  };

  // samma reglage i notispanelen
  let noteBox = null, noteOpen = false;
  function drawNote() {
    const n = upcoming().length;
    noteBox.innerHTML = `<button class="nnotehead" id="khead" aria-expanded="${noteOpen}"><span>Ansökningspåminnelser: <b>${on ? 'På' : 'Av'}</b></span><span class="nchev">${noteOpen ? '▲' : '▼'}</span></button>` + (noteOpen ? `<div class="nnotebody">
      <p class="iqnote">Kl. 9, en vecka och en dag före dina datum. Du har ${n} kommande. Datum lägger du till under Jobb.</p>
      <button class="qbtn ${on ? 'ghost' : 'primary'}" id="ktoggle">${on ? 'Stäng av påminnelser' : 'Slå på påminnelser'}</button>
      <div class="iqnote" role="status">${esc(msg)}</div></div>` : '');
    noteBox.querySelector('#khead').onclick = () => { noteOpen = !noteOpen; drawNote(); };
    const b = noteBox.querySelector('#ktoggle');
    if (b) b.onclick = async () => { await toggle(); drawNote(); draw(); };
  }

  window.AppCalendar = {
    async note(box) {
      noteBox = box; msg = '';
      drawNote();
      await load();
      drawNote();
    },
    async mount(box, getJobs) {
      el = box; jobs = getJobs; msg = '';
      draw();
      await load();
      draw();
    },
    refresh: () => draw(),
    // till startsidan: egna datum och stora program som stänger inom två veckor
    soon() {
      const own = upcoming(), have = new Set(own.map((x) => x.ref));
      const programs = PROGRAMS.filter((p) => p.closes && !have.has(p.id)).map((p) => ({ title: `${p.firm}: ${p.name}`, date: p.closes, url: p.url }));
      return [...own, ...programs].filter((x) => daysTo(x.date) >= 0 && daysTo(x.date) <= 14).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
    },
  };
})();
