// Börsrutorna under headern: OMXS30, S&P 500 och Nasdaq. Tryck på en ruta för att se indexets graf.
(() => {
  const el = document.querySelector('#indices');
  const C = window.CONFIG;
  const num = (v) => v.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = (v) => (v > 0 ? '+' : '') + num(v);
  const RANGES = [['1d', '1 dag'], ['5d', '1 v'], ['1mo', '1 mån'], ['3mo', '3 mån'], ['1y', '1 år'], ['5y', '5 år']];
  let rows = [], open = null, range = '1mo';
  const charts = {};

  const api = async (body) => {
    try {
      const r = await fetch(C.SUPABASE_URL + '/functions/v1/ma-quote', { method: 'POST', headers: { apikey: C.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return await r.json();
    } catch { return { ok: false }; }
  };

  const stamp = (t, zone, range) => {
    const o = range === '1d' ? { hour: '2-digit', minute: '2-digit' } : range === '5d' ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
      : range === '1y' || range === '5y' ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' };
    try { return new Date(t).toLocaleString('sv-SE', { ...o, timeZone: zone }); } catch { return new Date(t).toLocaleString('sv-SE', o); }
  };

  function render() {
    el.innerHTML = '<div class="iboxes">' + rows.map((i) => `
      <button class="ibox ${i.points < 0 ? 'down' : ''} ${open === i.symbol ? 'open' : ''}" data-symbol="${i.symbol}" aria-expanded="${open === i.symbol}" aria-label="Visa graf för ${i.name}">
        <span class="iname">${i.name}</span>
        <b>${num(i.price)}</b>
        <span>${i.points < 0 ? '▼' : '▲'} ${sign(i.change)} %</span>
        <span class="ismall">${sign(i.points)} · ${new Date(i.time).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' })}</span>
      </button>`).join('') + '</div>' + (open ? panel() : '');
    el.hidden = !rows.length;
    el.querySelectorAll('[data-symbol]').forEach((b) => { b.onclick = () => { open = open === b.dataset.symbol ? null : b.dataset.symbol; render(); load1(); }; });
    el.querySelectorAll('[data-irange]').forEach((b) => { b.onclick = () => { range = b.dataset.irange; render(); load1(); }; });
    const close = el.querySelector('#iclose');
    if (close) close.onclick = () => { open = null; render(); };
    if (open) draw();
  }

  function panel() {
    const data = charts[open + range], has = data?.ok && data.points.length > 1;
    let change = null;
    if (has) { const base = range === '1d' && data.prevClose ? data.prevClose : data.points[0][1]; change = ((data.points[data.points.length - 1][1] - base) / base) * 100; }
    const label = RANGES.find((r) => r[0] === range)[1];
    return `<div class="ipanel">
      <div class="ihead"><h3 class="qh">${rows.find((r) => r.symbol === open)?.name || ''}</h3><button class="qlink" id="iclose">Stäng</button></div>
      <div class="qchips sranges">${RANGES.map(([k, v]) => `<button class="chip ${k === range ? 'active' : ''}" data-irange="${k}" aria-pressed="${k === range}">${v}</button>`).join('')}</div>
      <div id="iread" class="cread">${change == null ? '' : `${label}: <span class="${change > 0 ? 'sup' : change < 0 ? 'sdown' : ''}">${sign(change)} %</span>`}</div>
      <div id="ichart">${has ? '' : `<div class="empty">${!data ? 'Hämtar grafen…' : data.ok ? 'Ingen historik för perioden.' : 'Kunde inte hämta grafen.'}</div>`}</div>
    </div>`;
  }

  function draw() {
    plot(el.querySelector('#ichart'), el.querySelector('#iread'), charts[open + range], range);
  }

  function plot(box, read, data, range) {
    if (!box || !data?.ok || data.points.length < 2) return;
    const pts = data.points, W = Math.max(280, box.clientWidth), H = 220, L = 2, R = 56, T = 10, B = 24;
    const vals = pts.map((p) => p[1]);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const prev = range === '1d' ? data.prevClose : null;
    if (prev != null) { lo = Math.min(lo, prev); hi = Math.max(hi, prev); }
    const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
    const x = (i) => L + (i / (pts.length - 1)) * (W - L - R);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join('');
    const grid = [0.1, 0.5, 0.9].map((f) => { const v = lo + (hi - lo) * f; return `<line class="cgrid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="ctick" x="${W - R + 6}" y="${y(v) + 4}">${v.toLocaleString('sv-SE', { maximumFractionDigits: 0 })}</text>`; }).join('');
    const last = pts.length - 1;
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Indexgraf">
      ${grid}${prev != null ? `<line class="cprev" x1="${L}" x2="${W - R}" y1="${y(prev)}" y2="${y(prev)}"/>` : ''}
      <path class="carea" d="${line}L${x(last)} ${H - B}L${L} ${H - B}Z"/><path class="cline" d="${line}"/>
      <line class="ccross" y1="${T}" y2="${H - B}" visibility="hidden"/>
      <circle class="cdot" r="4.5" cx="${x(last)}" cy="${y(vals[last])}"/>
      <text class="ctick" x="${L}" y="${H - 6}">${stamp(pts[0][0], data.zone, range)}</text>
      <text class="ctick" x="${W - R}" y="${H - 6}" text-anchor="end">${stamp(pts[last][0], data.zone, range)}</text></svg>`;
    const svg = box.querySelector('svg'), cross = svg.querySelector('.ccross'), dot = svg.querySelector('.cdot'), rest = read.innerHTML;
    const show = (i) => {
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(vals[i]));
      read.textContent = `${stamp(pts[i][0], data.zone, range)}: ${num(vals[i])}`;
    };
    svg.onpointermove = svg.onpointerdown = (e) => show(Math.round(Math.min(1, Math.max(0, (e.clientX - svg.getBoundingClientRect().left - L) / (W - L - R))) * last));
    svg.onpointerleave = (e) => { if (e.pointerType === 'touch') return; cross.setAttribute('visibility', 'hidden'); dot.setAttribute('cx', x(last)); dot.setAttribute('cy', y(vals[last])); read.innerHTML = rest; };
  }

  // historiken för det öppna indexet, högst en gång i minuten
  async function load1() {
    if (!open) return;
    const symbol = open, key = symbol + range, old = charts[key];
    if (old?.ok && Date.now() - old.at < 60000) return;
    const r = await api({ action: 'indexchart', symbol, range });
    if (r.ok || !old?.ok) charts[key] = { ...r, at: Date.now() };
    render();
  }

  async function load() {
    const r = await api({ action: 'indices' });
    if (!r.ok) return; // vid fel står senaste värdena kvar
    rows = r.indices.filter((i) => i.price != null && i.change != null);
    render();
    load1();
  }

  window.onIndicesShow = () => { if (rows.length) render(); }; // grafen ritas i rätt bredd när fliken visas
  window.indexChart = { RANGES, plot, api };

  let width = window.innerWidth;
  window.addEventListener('resize', () => { if (window.innerWidth !== width) { width = window.innerWidth; if (open) render(); } });
  load();
  setInterval(() => { if (!document.hidden) load(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
})();
