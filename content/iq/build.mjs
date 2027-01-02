// Bygger docs/iq.json av textfilerna här. "# Svenska | English" = område, ?/= engelska, ??/== svenska.
import fs from 'fs';
const dir = new URL('.', import.meta.url);
const FILES = { fit: 'fit', accounting: 'tech', value: 'tech', multiples: 'tech', dcf: 'tech', mergers: 'tech', lbo: 'tech', markets: 'tech', deal: 'deal', brain: 'brain' };
const out = [];
for (const [file, grp] of Object.entries(FILES)) {
  let section;
  for (const line of fs.readFileSync(new URL(file + '.txt', dir), 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = line.match(/^(#|\?\?|\?|==|=) (.+)$/);
    if (!m) throw new Error(file + ': ' + line.slice(0, 60));
    const [, tag, text] = m;
    if (tag === '#') { const [sv, en] = text.split(' | '); section = { sv, en }; continue; }
    if (tag === '?') { out.push({ grp, section, en: { q: text } }); continue; }
    const q = out[out.length - 1];
    if (tag === '=') q.en.a = text; else if (tag === '??') q.sv = { q: text }; else q.sv.a = text;
  }
}
// id följer av den engelska frågan, så att sparade framsteg överlever att listan ändras
const id = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);
const seen = new Set();
for (const q of out) {
  q.id = id(q.en.q);
  if (!q.en.a || !q.sv?.q || !q.sv.a || seen.has(q.id)) throw new Error('ofullständig eller dubblett: ' + q.en.q);
  seen.add(q.id);
}
fs.writeFileSync(new URL('../../docs/iq.json', dir), JSON.stringify(out));
console.log(out.length, Object.entries(out.reduce((c, q) => ({ ...c, [q.grp]: (c[q.grp] || 0) + 1 }), {})).join(' | '));
