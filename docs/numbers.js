// Sifferträning under Quiz: slumpade uppgifter på tid, som i testerna hos banker och konsultfirmor.
(() => {
  const ROUND = 10, SECONDS = 45;
  const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const pick = (list) => list[rand(0, list.length - 1)];
  const num = (v) => v.toLocaleString('sv-SE', { maximumFractionDigits: 2 });
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = rand(0, i); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  // varje uppgift: fråga, rätt svar, enhet, uträkning och rimliga felsvar
  const TYPES = {
    procent: {
      name: 'Procent',
      make: () => pick([
        () => { const from = rand(4, 40) * 10, p = pick([5, 10, 15, 20, 25, 30, 40, 50]), down = Math.random() < 0.4, to = from * (1 + (down ? -p : p) / 100);
          return { q: `Omsättningen går från ${num(from)} till ${num(to)} mkr. Hur stor är förändringen?`, a: down ? -p : p, unit: '%', how: `(${num(to)} − ${num(from)}) / ${num(from)}`, wrong: [down ? p : -p, Math.round(((to - from) / to) * 1000) / 10] }; },
        () => { const p = pick([5, 12, 15, 35, 45, 65]), y = rand(3, 30) * 20;
          return { q: `Vad är ${p} % av ${num(y)}?`, a: (p * y) / 100, unit: '', how: `${num(y)} × ${num(p / 100)}`, wrong: [(p * y) / 100 + y / 10, y - (p * y) / 100] }; },
        () => { const p = pick([20, 25, 50]), base = rand(4, 40) * 20, now = base * (1 + p / 100);
          return { q: `Efter en höjning på ${p} % kostar aktien ${num(now)} kr. Vad kostade den före?`, a: base, unit: 'kr', how: `${num(now)} / ${num(1 + p / 100)}`, wrong: [now * (1 - p / 100), now - p] }; },
        () => { const start = rand(2, 20) * 100, p = pick([10, 20]);
          return { q: `${num(start)} kr växer med ${p} % om året i två år. Hur mycket blir det?`, a: start * (1 + p / 100) ** 2, unit: 'kr', how: `${num(start)} × ${num(1 + p / 100)} × ${num(1 + p / 100)}`, wrong: [start * (1 + (2 * p) / 100), start * (1 + p / 100)] }; },
      ])(),
    },
    huvud: {
      name: 'Huvudräkning',
      make: () => pick([
        () => { const a = rand(12, 49), b = rand(11, 29); return { q: `${a} × ${b}`, a: a * b, unit: '', how: `${a} × ${b - (b % 10)} + ${a} × ${b % 10}`, wrong: [a * b + 10, a * b - a, a * b + b] }; },
        () => { const d = pick([4, 5, 8, 20, 25]), r = rand(12, 90); return { q: `${num(d * r)} / ${d}`, a: r, unit: '', how: `${d} × ${r} = ${num(d * r)}`, wrong: [r + 2, r - 5, r + 10] }; },
        () => { const a = rand(120, 900), b = rand(120, 900), c = rand(20, 99); return { q: `${a} + ${b} − ${c}`, a: a + b - c, unit: '', how: `${a} + ${b} = ${a + b}, sedan − ${c}`, wrong: [a + b - c + 10, a + b - c - 100, a + b + c] }; },
      ])(),
    },
    nyckeltal: {
      name: 'Finansräkning',
      make: () => pick([
        () => { const eps = rand(3, 25), pe = rand(8, 30); return { q: `Aktien kostar ${num(eps * pe)} kr och vinsten per aktie är ${eps} kr. Vad är P/E-talet?`, a: pe, unit: '', how: `${num(eps * pe)} / ${eps}`, wrong: [pe + 3, pe - 2, pe * 2] }; },
        () => { const rev = rand(2, 30) * 100, m = pick([5, 8, 12, 15, 18, 24]); return { q: `Omsättningen är ${num(rev)} mkr och EBIT ${num((rev * m) / 100)} mkr. Vad är rörelsemarginalen?`, a: m, unit: '%', how: `${num((rev * m) / 100)} / ${num(rev)}`, wrong: [m + 2, m - 3, m * 2] }; },
        () => { const ebitda = rand(5, 60) * 10, x = rand(6, 14), debt = rand(1, 20) * 50; return { q: `EBITDA ${num(ebitda)} mkr, EV/EBITDA ${x}, nettoskuld ${num(debt)} mkr. Vad är aktiernas värde i mkr?`, a: ebitda * x - debt, unit: 'mkr', how: `${num(ebitda)} × ${x} − ${num(debt)}`, wrong: [ebitda * x + debt, ebitda * x, ebitda * (x - 1) - debt] }; },
        () => { const cf = rand(2, 40) * 10, r = pick([8, 10, 12]), g = pick([2, 3]); return { q: `Kassaflödet nästa år är ${num(cf)} mkr, avkastningskravet ${r} % och tillväxten ${g} % för alltid. Vad är värdet i mkr (avrunda till heltal)?`, a: Math.round(cf / ((r - g) / 100)), unit: 'mkr', how: `${num(cf)} / (${num(r / 100)} − ${num(g / 100)})`, wrong: [Math.round(cf / (r / 100)), Math.round(cf / ((r + g) / 100)), Math.round(cf / (g / 100))] }; },
      ])(),
    },
    serier: {
      name: 'Sifferserier',
      make: () => pick([
        () => { const s = rand(2, 20), d = rand(3, 13), l = [0, 1, 2, 3, 4].map((i) => s + i * d); return { q: `${l.join(', ')}, ?`, a: s + 5 * d, unit: '', how: `+${d} varje gång`, wrong: [s + 5 * d + 1, s + 5 * d - d + 1, s + 6 * d] }; },
        () => { const s = rand(2, 6), k = pick([2, 3]), l = [0, 1, 2, 3].map((i) => s * k ** i); return { q: `${l.join(', ')}, ?`, a: s * k ** 4, unit: '', how: `× ${k} varje gång`, wrong: [s * k ** 4 + s, l[3] + l[2], s * k ** 5] }; },
        () => { const l = [rand(1, 6), rand(3, 9)]; while (l.length < 5) l.push(l.at(-1) + l.at(-2)); const a = l[4] + l[3]; return { q: `${l.join(', ')}, ?`, a, unit: '', how: 'summan av de två föregående', wrong: [a + 2, l[4] * 2, a - l[0]] }; },
        () => { const s = rand(1, 15), d = rand(1, 4), l = [s]; for (let i = 0; i < 4; i++) l.push(l[i] + d + i * 2); const a = l[4] + d + 8; return { q: `${l.join(', ')}, ?`, a, unit: '', how: `ökningen växer med 2: nästa är +${d + 8}`, wrong: [a - 2, a + 2, l[4] + d + 6] }; },
      ])(),
    },
  };

  function question(cat) {
    const t = TYPES[cat === 'all' ? pick(Object.keys(TYPES)) : cat];
    const x = t.make();
    const clean = (v) => Math.round(v * 100) / 100;
    const answer = clean(x.a);
    const wrong = [...new Set(x.wrong.map(clean).filter((v) => v !== answer))].slice(0, 3);
    for (let i = 1; wrong.length < 3; i++) { const v = clean(answer + i * Math.max(1, Math.round(Math.abs(answer) / 10))); if (!wrong.includes(v)) wrong.push(v); }
    return { ...x, type: t.name, a: answer, options: shuffle([answer, ...wrong]) };
  }

  let box = null, back = null, cat = 'all', round = null, timer = 0;
  const best = () => { try { return JSON.parse(localStorage.getItem('ma.numbers')) || {}; } catch { return {}; } };
  const label = (v, unit) => `${num(v)}${unit ? ' ' + unit : ''}`;

  function home() {
    clearInterval(timer); round = null;
    const b = best()[cat];
    box.innerHTML = `<div class="card"><h2 class="qh">Sifferträning</h2>
      <p class="qsub">${ROUND} uppgifter, ${SECONDS} sekunder per uppgift. Räkna i huvudet eller på papper, inte med miniräknare.</p>
      <div class="qlabel">Typ</div><div class="qchips">${[['all', 'Blandat'], ...Object.entries(TYPES).map(([k, t]) => [k, t.name])].map(([k, v]) => `<button class="chip ${cat === k ? 'active' : ''}" data-cat="${k}">${v}</button>`).join('')}</div>
      ${b ? `<p class="smuted">Bästa resultat: ${b.score} av ${ROUND} på ${b.time} sekunder.</p>` : ''}
      <button class="qbtn primary" id="nstart">Starta</button><button class="qbtn ghost" id="nback">Tillbaka till quizet</button></div>`;
    box.querySelectorAll('[data-cat]').forEach((el) => { el.onclick = () => { cat = el.dataset.cat; home(); }; });
    box.querySelector('#nstart').onclick = () => { round = { i: 0, score: 0, time: 0 }; ask(); };
    box.querySelector('#nback').onclick = () => { clearInterval(timer); back(); };
  }

  function ask() {
    const q = question(cat), started = Date.now();
    box.innerHTML = `<div class="qprog"><span>Uppgift ${round.i + 1} av ${ROUND}</span><span id="nclock">${SECONDS} s</span></div>
      <div class="qbar"><i style="width:${(round.i / ROUND) * 100}%"></i></div>
      <div class="card qcard"><div class="qcat">${q.type}</div><div class="qask nq">${q.q}</div>
      <div class="qopts">${q.options.map((o) => `<button class="qopt" data-v="${o}">${label(o, q.unit)}</button>`).join('')}</div><div id="nfb"></div></div>
      <button class="qlink" id="nquit">Avbryt</button>`;
    box.querySelector('#nquit').onclick = home;
    const done = (chosen) => {
      clearInterval(timer);
      const ok = chosen === q.a;
      round.time += Math.min(SECONDS, Math.round((Date.now() - started) / 1000));
      if (ok) round.score++;
      box.querySelectorAll('.qopt').forEach((el) => { el.disabled = true; const v = Number(el.dataset.v); if (v === q.a) el.classList.add('right'); else if (v === chosen) el.classList.add('wrong'); });
      const last = round.i + 1 >= ROUND;
      box.querySelector('#nfb').innerHTML = `<div class="qfb ${ok ? 'ok' : 'no'}"><b>${ok ? 'Rätt!' : chosen == null ? 'Tiden är slut' : 'Fel'}</b><div class="qfull">${label(q.a, q.unit)}</div><p>${q.how}</p></div>
        <button class="qbtn primary" id="nnext">${last ? 'Se resultat' : 'Nästa →'}</button>`;
      box.querySelector('#nnext').onclick = () => { round.i++; last ? result() : ask(); };
      box.querySelector('#nnext').scrollIntoView({ block: 'nearest' });
    };
    box.querySelectorAll('.qopt').forEach((el) => { el.onclick = () => done(Number(el.dataset.v)); });
    clearInterval(timer);
    timer = setInterval(() => {
      const clock = box.querySelector('#nclock');
      if (!clock) return clearInterval(timer); // vyn har bytts
      const left = SECONDS - Math.floor((Date.now() - started) / 1000);
      clock.textContent = Math.max(0, left) + ' s';
      if (left <= 0) done(null);
    }, 250);
  }

  function result() {
    const all = best(), old = all[cat];
    const record = !old || round.score > old.score || (round.score === old.score && round.time < old.time);
    if (record) { all[cat] = { score: round.score, time: round.time }; try { localStorage.setItem('ma.numbers', JSON.stringify(all)); } catch {} }
    box.innerHTML = `<div class="card"><h2 class="qh">${round.score} av ${ROUND} rätt</h2>
      <p class="qsub">Totalt ${round.time} sekunder.${record && old ? ' Nytt rekord!' : ''}</p>
      <button class="qbtn primary" id="nagain">Spela igen</button><button class="qbtn ghost" id="nhome">Till sifferträningen</button></div>`;
    box.querySelector('#nagain').onclick = () => { round = { i: 0, score: 0, time: 0 }; ask(); };
    box.querySelector('#nhome').onclick = home;
  }

  window.Numbers = { start(el, onBack) { box = el; back = onBack; home(); }, question };
})();
