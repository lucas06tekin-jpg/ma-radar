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
