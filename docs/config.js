// Publika värden (ingen hemlighet): Supabase anon-nyckel kan bara läsa affärer och anropa ma_subscribe/ma_unsubscribe.
window.CONFIG = {
  SUPABASE_URL: 'https://pqxgeewsrckjmgdawuog.supabase.co',
  SUPABASE_KEY: 'sb_publishable_6wow53ZpnYyCSVjF3w7v7g_rAoA21Zs',
  VAPID_PUBLIC_KEY: 'BC9K_1l8HbXJ2nNFgXLxddPob5qCtk8p8uYTJYkV2vARTAAK2JPCtfplYkswtdf5ZDwy_kS7zU4gfxyCGWsCMjg',
};
// "Dölj belopp" under Profil: summor i kronor visas som punkter på den här enheten.
window.amounts = {
  hidden() { try { return localStorage.getItem('ma.hideamounts') === '1'; } catch { return false; } },
  set(on) { try { localStorage.setItem('ma.hideamounts', on ? '1' : '0'); } catch {} },
  show(text) { return this.hidden() ? '•••• kr' : text; },
};
// Dagar i rad: räknas när man svarat på dagens fråga eller gjort klart en quizomgång.
window.streak = (() => {
  const LEVELS = [[100, '👑'], [30, '🏆'], [14, '🚀'], [7, '🔥🔥'], [2, '🔥'], [1, '✨']];
  const day = (back = 0) => { const d = new Date(); d.setDate(d.getDate() - back); return d.toLocaleDateString('sv-SE'); };
  const json = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  function read() {
    const s = json('ma.streak');
    if (s) return s;
    const d = json('ma.daily'); // sviten som byggts upp före den här versionen
    return d ? { last: d.last, n: d.streak || 0 } : { last: '', n: 0 };
  }
  const count = () => { const s = read(); return s.last === day() || s.last === day(1) ? s.n : 0; };
  return {
    read,
    count,
    mark() { if (read().last !== day()) { try { localStorage.setItem('ma.streak', JSON.stringify({ last: day(), n: count() + 1 })); } catch {} window.progress?.later(); } },
    label() { const n = count(); return n ? `${LEVELS.find(([min]) => n >= min)[1]} ${n} ${n === 1 ? 'dag' : 'dagar'} i rad` : ''; },
  };
})();
