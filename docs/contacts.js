// Kontakter under Jobb: arbetsgivare med mejladress eller karriärsida, en egen mejlmall och egna kontakter.
// Appen skickar inget själv. "Skriv mejl" öppnar telefonens mejlapp med mallen ifylld.
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Bara gemensamma adresser som företaget självt har publicerat. Kontrollerade 1 januari 2027.
  const CHECKED = '1 januari 2027';
  const FIRMS = [
    ['Banker', [
      { name: 'DNB Carnegie', mail: 'hr@carnegie.se', note: 'För frågor om tjänster och bolaget.', src: 'https://www.carnegie.se/internship-pa-investment-banking/' },
      { name: 'SEB', url: 'https://sebgroup.com/sv/karriar/karriar-kontakt', note: 'Kontaktformulär för karriärfrågor, ingen publicerad adress.' },
      { name: 'Swedbank', url: 'https://www.swedbank.com/sv/work-with-us/students-and-graduates.html' },
      { name: 'Nordea', url: 'https://www.nordea.com/en/careers/how-we-recruit', note: 'Tar inte emot spontanansökningar. Sök utlysta tjänster.' },
      { name: 'Handelsbanken', url: 'https://www.handelsbanken.se/sv/om-oss/jobba-hos-oss' },
      { name: 'Danske Bank', url: 'https://www.danskebank.se/privat/links/karriar' },
      { name: 'SBAB', url: 'https://sbab.teamtailor.com' },
      { name: 'ABG Sundal Collier', url: 'https://www.abgsc.com/working-at-abgsc/' },
      { name: 'Pareto Securities', url: 'https://paretosec.com/our-firm/career' },
    ]],
    ['Riskkapital och investmentbolag', [
      { name: 'Altor', mail: 'info@altor.com', note: 'Allmänna förfrågningar.', src: 'https://altor.com/contact' },
      { name: 'Investor', mail: 'info@investorab.com', note: 'Allmän kontaktadress.', src: 'https://www.investorab.com/' },
      { name: 'EQT', url: 'https://eqtgroup.com/about/careers' },
      { name: 'Nordic Capital', url: 'https://career.nordiccapital.com/' },
    ]],
    ['Revision', [
      { name: 'KPMG', mail: 'info@kpmg.se', note: 'Huvudkontorets allmänna adress.', src: 'https://kpmg.com/se/en/about/contact-us.html' },
      { name: 'PwC', url: 'https://www.pwc.se/sv/karriar.html' },
      { name: 'Deloitte', url: 'https://www.deloitte.com/se/sv/careers.html' },
      { name: 'EY', url: 'https://www.ey.com/sv_se/careers' },
      { name: 'Grant Thornton', url: 'https://www.grantthornton.se/karriar/student/' },
      { name: 'BDO', url: 'https://www.bdo.se/sv-se/karriar' },
      { name: 'Forvis Mazars', url: 'https://www.mazarscareers.com/se' },
    ]],
    ['Konsult', [
      { name: 'McKinsey', url: 'https://www.mckinsey.com/careers' },
      { name: 'BCG', url: 'https://careers.bcg.com/' },
      { name: 'Bain', url: 'https://www.bain.com/careers' },
      { name: 'Kearney', url: 'https://www.kearney.com/careers' },
    ]],
    ['Myndigheter', [
      { name: 'Riksgälden', mail: 'riksgalden@riksgalden.se', note: 'Myndighetens allmänna adress.', src: 'https://www.riksgalden.se/' },
      { name: 'Finansinspektionen', mail: 'finansinspektionen@fi.se', note: 'Myndighetens allmänna adress.', src: 'https://www.fi.se/' },
      { name: 'Riksbanken', mail: 'registratorn@riksbank.se', note: 'Registrator, alltså den allmänna inkorgen.', src: 'https://www.riksbank.se/sv/' },
    ]],
  ];
  const DEFAULT = {
    subject: 'Förfrågan om praktik eller juniortjänst',
    body: 'Hej,\n\nJag heter [namn] och läser [program] vid [skola]. Jag är intresserad av att arbeta hos {företag} och undrar om ni har möjlighet till praktik, sommarjobb eller en juniortjänst, och vem jag i så fall ska vända mig till.\n\nJag bifogar gärna CV och betyg.\n\nVänliga hälsningar\n[namn]\n[telefon]',
  };

  let el = null, query = '';
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; } };
  const write = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch {} };
  const template = () => read('ma.mail', DEFAULT);
  const own = () => read('ma.contacts', []);

  const mailto = (address, firm) => {
    const t = template(), fill = (s) => s.split('{företag}').join(firm);
    return `mailto:${encodeURIComponent(address).replace('%40', '@')}?subject=${encodeURIComponent(fill(t.subject))}&body=${encodeURIComponent(fill(t.body).split('\n').join('\r\n'))}`;
  };

  const row = (f) => `<div class="kt"><span><b>${esc(f.name)}</b>
      ${f.mail ? `<span class="smuted">${esc(f.mail)}</span>` : ''}${f.note ? `<span class="smuted">${esc(f.note)}</span>` : ''}
      ${f.src ? `<a href="${f.src}" target="_blank" rel="noopener">Källa ↗</a>` : ''}
      ${f.id ? `<button class="qlink" data-del="${esc(f.id)}">Ta bort</button>` : ''}</span>
    ${f.mail ? `<a class="chip" href="${esc(mailto(f.mail, f.name))}">Skriv mejl</a>` : `<a class="chip" href="${f.url}" target="_blank" rel="noopener">Karriärsida ↗</a>`}</div>`;

  function renderList() {
    const q = query.trim().toLowerCase();
    const groups = [['Mina kontakter', own()], ...FIRMS].map(([title, list]) => [title, list.filter((f) => !q || f.name.toLowerCase().includes(q))]).filter(([, list]) => list.length);
    const box = el.querySelector('#cblist');
    box.innerHTML = groups.map(([title, list]) => `<h3 class="kth">${title}</h3>${list.map(row).join('')}`).join('') || '<p class="smuted">Inget företag matchar.</p>';
    box.querySelectorAll('[data-del]').forEach((b) => { b.onclick = () => { write('ma.contacts', own().filter((x) => x.id !== b.dataset.del)); renderList(); }; });
  }

  function draw() {
    const t = template();
    el.innerHTML = `
      <p class="qsub">Kontakta arbetsplatser du vill jobba på. Kontrollera först karriärsidan: många större företag tar bara emot ansökningar där.</p>
      <details class="card" id="cbmall"><summary><b>Min mejlmall</b></summary>
        <label class="pfield">Ämne<input id="cbsub" class="qinput" maxlength="120" value="${esc(t.subject)}"></label>
        <label class="pfield">Text<textarea id="cbbody" class="qinput" rows="11" maxlength="1500">${esc(t.body)}</textarea></label>
        <p class="smuted">{företag} byts mot företagets namn. Fyll i det som står inom hakparentes.</p>
        <button type="button" class="qlink" id="cbreset">Återställ förslaget</button>
      </details>
      <input id="cbq" class="qinput" placeholder="Sök företag" aria-label="Sök företag" value="${esc(query)}">
      <div id="cblist"></div>
      <form class="card" id="cbnew"><h3 class="kth">Lägg till egen kontakt</h3>
        <label class="pfield">Företag<input id="cbn" class="qinput" maxlength="60" required></label>
        <label class="pfield">Mejladress<input id="cbm" type="email" class="qinput" maxlength="120" required></label>
        <label class="pfield">Anteckning<input id="cbo" class="qinput" maxlength="120" placeholder="t.ex. träffades på arbetsmarknadsdagen"></label>
        <button class="qbtn primary">Spara kontakten</button></form>
      <p class="iqnote">Appen skickar inget åt dig. Mejlet öppnas i din mejlapp, där du läser igenom och skickar det själv. Egna kontakter och mallen sparas bara på den här enheten. Adresserna kontrollerades ${CHECKED}.</p>`;
    const saveTemplate = () => { write('ma.mail', { subject: el.querySelector('#cbsub').value, body: el.querySelector('#cbbody').value }); renderList(); };
    el.querySelector('#cbsub').oninput = saveTemplate;
    el.querySelector('#cbbody').oninput = saveTemplate;
    el.querySelector('#cbreset').onclick = () => { try { localStorage.removeItem('ma.mail'); } catch {} draw(); el.querySelector('#cbmall').open = true; };
    el.querySelector('#cbq').oninput = (e) => { query = e.target.value; renderList(); };
    el.querySelector('#cbnew').onsubmit = (e) => {
      e.preventDefault();
      const name = el.querySelector('#cbn').value.trim(), mail = el.querySelector('#cbm').value.trim(), note = el.querySelector('#cbo').value.trim();
      if (!name || !mail) return;
      write('ma.contacts', [...own(), { id: Date.now().toString(36), name, mail, note }]);
      e.target.reset(); document.activeElement?.blur(); renderList();
    };
    renderList();
  }

  window.Contacts = { mount(box) { el = box; draw(); } };
})();
