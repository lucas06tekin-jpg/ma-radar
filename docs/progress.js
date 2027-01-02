// Sviten och quizframstegen följer med kontot, så att de finns kvar vid byte av enhet.
(() => {
  const json = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } catch {} };
  const drop = (k) => { try { localStorage.removeItem(k); } catch {} };
  const answers = (x) => (x ? (x.right || 0) + (x.wrong || 0) : -1);
  let timer = 0, running = null;

  async function run() {
    const who = window.account?.email;
    if (!who) return;
    // siffror som hör till ett annat konto ska inte blandas in
    const owner = json('ma.progowner');
    if (owner && owner !== who) { ['ma.streak', 'ma.daily', 'quizStats.v1', 'quizEpoch'].forEach(drop); window.quizReload(); }
    set('ma.progowner', who);
    const epoch = Number(json('quizEpoch')) || 0;
    const s = window.streak.read();
    const r = await window.account.rpc('ma_progress_sync', { p_last: s.last || null, p_n: s.n || 0, p_quiz: json('quizStats.v1') || {}, p_epoch: epoch });
    if (!r.ok || window.account.email !== who) return;
    // det som svarats medan anropet pågick ska inte skrivas över
    const now = window.streak.read();
    if (r.last && r.last >= (now.last || '')) set('ma.streak', { last: r.last, n: r.last === now.last ? Math.max(r.n, now.n) : r.n });
    if ((Number(json('quizEpoch')) || 0) === epoch) {
      const local = r.epoch > epoch ? {} : json('quizStats.v1') || {};
      for (const [k, v] of Object.entries(r.quiz)) if (answers(v) >= answers(local[k])) local[k] = v;
      set('quizStats.v1', local);
      set('quizEpoch', String(r.epoch));
    }
    window.quizReload();
    window.refreshDaily?.();
  }

  const sync = () => (running ??= run().catch(() => {}).finally(() => { running = null; }));
  window.progress = { sync, later() { clearTimeout(timer); timer = setTimeout(sync, 2000); } };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); else if (timer) { clearTimeout(timer); sync(); } });
  sync();
})();
