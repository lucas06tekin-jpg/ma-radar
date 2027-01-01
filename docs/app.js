const $ = (s) => document.querySelector(s);
const LABEL = { good: 'Bra', neutral: 'Neutralt', bad: 'Dåligt' };
const STATUS = { announced: 'Tillkännagiven', rumor: 'Rykte', completed: 'Slutförd', rejected: 'Avvisad', other: '' };
let deals = [];
let minImp = 1;
let onlySe = false;
const focusId = new URLSearchParams(location.search).get('deal');

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ago = (d) => {
  const m = Math.max(1, Math.round((Date.now() - new Date(d)) / 60000));
  return m < 60 ? `${m} min sedan` : m < 1440 ? `${Math.round(m / 60)} h sedan` : `${Math.round(m / 1440)} d sedan`;
};

// vissa affärer saknar känd köpare; då visas bara målbolaget
const known = (n) => !/^(okänd|okänt|unknown|null|n\/a)?$/i.test(String(n || '').trim());
let shown = 20; // hur många affärer som visas, resten bakom "Visa fler"

function render() {
  const list = deals.filter((d) => (d.importance || 1) >= minImp && (!onlySe || d.swedish));
  const focus = list.findIndex((d) => d.id === focusId);
  const count = Math.max(shown, focus + 1); // en affär man kommit till via notisen ska alltid vara med
  $('#list').innerHTML = list.length ? list.slice(0, count).map((d) => `
    <article class="card ${d.id === focusId ? 'hl' : ''}">
      <div class="top">
        <div class="names">${known(d.acquirer) ? esc(d.acquirer) + ' → ' : ''}${esc(d.target)}</div>
        ${d.value_text || d.value_usd_bn ? `<div class="val">${d.value_text ? esc(d.value_text) : '$' + esc(d.value_usd_bn) + ' mdr'}</div>` : ''}
      </div>
      <div class="meta">${[STATUS[d.status], d.sector, ago(d.date), d.source].filter(Boolean).map(esc).join(' · ')}</div>
      <p class="sum">${esc(d.summary)}</p>
      <div class="verdicts">
        ${known(d.acquirer) ? `<div class="v ${esc(d.acquirer_verdict)}"><b>Köpare: ${esc(d.acquirer)}</b><span class="t">${LABEL[d.acquirer_verdict] || ''}</span> – ${esc(d.acquirer_reason)}</div>` : ''}
        <div class="v ${esc(d.target_verdict)}"><b>Mål: ${esc(d.target)}</b><span class="t">${LABEL[d.target_verdict] || ''}</span> – ${esc(d.target_reason)}</div>
      </div>
      ${d.analysis ? `<details class="deep"><summary>Fördjupad analys <span class="src">${d.full_text ? '· hela artikeln' : '· rubrik och ingress'}</span></summary><p>${esc(d.analysis)}</p></details>` : ''}
      ${d.link ? `<p style="margin:10px 0 0"><a href="${esc(d.link)}" target="_blank" rel="noopener">Läs artikeln →</a></p>` : ''}
    </article>`).join('') + (list.length > count ? '<button class="qbtn ghost" id="dmore">Visa fler</button>' : '') : '<div class="empty">Inga affärer ännu – nya dyker upp automatiskt.</div>';
  const more = $('#dmore');
  if (more) more.onclick = () => { shown = count + 20; render(); };
}

const C = window.CONFIG;
const sbHeaders = { apikey: C.SUPABASE_KEY, Authorization: 'Bearer ' + C.SUPABASE_KEY, 'Content-Type': 'application/json' };
const rpc = (fn, args) => fetch(C.SUPABASE_URL + '/rest/v1/rpc/' + fn, { method: 'POST', headers: sbHeaders, body: JSON.stringify(args) });

async function load() {
  try {
    const r = await fetch(C.SUPABASE_URL + '/rest/v1/ma_deals?select=data&order=created_at.desc&limit=100', { headers: sbHeaders });
    deals = (await r.json()).map((x) => x.data);
  } catch {}
  render();
}

document.querySelectorAll('.chip[data-min]').forEach((c) => c.addEventListener('click', () => {
  document.querySelectorAll('.chip[data-min]').forEach((x) => x.classList.remove('active'));
  c.classList.add('active');
  minImp = Number(c.dataset.min);
  shown = 20;
  render();
}));
$('#se').addEventListener('click', (e) => {
  onlySe = !onlySe;
  shown = 20;
  e.currentTarget.classList.toggle('active', onlySe);
  render();
});

// ---------- push ----------
const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
let reg;

(async () => {
  if (/iPhone|iPad/.test(navigator.userAgent) && !standalone) {
    $('#banner').innerHTML = '<div class="banner">För notiser: tryck <b>Dela</b> i Safari → <b>Lägg till på hemskärmen</b>, öppna sedan appen därifrån och tryck på Notiser.</div>';
  }
  load(); // affärerna ska laddas även om service workern inte går att registrera
  setInterval(load, 60000);
  if ('serviceWorker' in navigator) {
    try {
      reg = await navigator.serviceWorker.register('sw.js');
    } catch (e) { console.warn('Service worker kunde inte registreras:', e.message); }
  }
})();
