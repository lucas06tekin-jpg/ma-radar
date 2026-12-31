// Börssidan. {action:"sync"} (pg_cron, intern hemlighet) bygger listan över bolag på Stockholmsbörsen i små omgångar:
// namnen från Wikipedias listor, kortnamn och börsvärdesklass från Avanza. Övriga anrop ger sidans siffror
// (offentliga, inget lösenord), sparade i fem minuter så att källorna inte belastas i onödan.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const UA = "DinFinansApp/1.0";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, apikey, authorization", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const rest = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  if (!res.ok) throw new Error(`Supabase ${path.slice(0, 40)}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
};
const day = (offset = 0) => new Date(Date.now() + offset * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
const getJson = async (url: string, init: RequestInit = {}) => {
  const res = await fetch(url, { ...init, headers: { "user-agent": UA, "Content-Type": "application/json" }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res.json();
};

// ---------- bolagslistan ----------
const PAGES = ["stora företag", "medelstora företag", "mindre företag"];
async function names(): Promise<string[]> {
  const out = new Set<string>();
  for (const p of PAGES) {
    const page = encodeURIComponent(`Lista över företag på Stockholmsbörsen – ${p}`);
    const d = await getJson(`https://sv.wikipedia.org/w/api.php?action=parse&page=${page}&prop=wikitext&format=json&formatversion=2&redirects=1`);
    for (const m of String(d.parse.wikitext).matchAll(/^\*\s*\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/gm)) out.add(m[1].trim());
  }
  return [...out];
}
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\b(ab|publ|group|holding|ltd|abp|oyj|asa|plc)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
const SEGMENTS: Record<string, string> = { "Large Cap Stockholm": "large", "Mid Cap Stockholm": "mid", "Small Cap Stockholm": "small" };

async function resolve(name: string) {
  const found = await getJson("https://www.avanza.se/_api/search/filtered-search", { method: "POST", body: JSON.stringify({ query: name, pagination: { from: 0, size: 12 } }) });
  const want = norm(name);
  // deno-lint-ignore no-explicit-any
  const hits = ((found.hits || []) as any[]).filter((h) => {
    if (h.type !== "STOCK" || h.flagCode !== "SE" || h.marketPlaceName !== "Stockholmsbörsen") return false;
    const title = norm(String(h.title).replace(/\s*\([^)]*\)\s*$/, "").replace(/ (ser\.? )?[ABCD]$/, ""));
    return title === want || title.startsWith(want + " ") || want.startsWith(title + " ") || title.replace(/ /g, "") === want.replace(/ /g, "");
  }).slice(0, 3);
  let n = 0;
  for (const h of hits) {
    const listing = (await getJson(`https://www.avanza.se/_api/stock-guide/${h.orderBookId}`)).listing;
    const segment = SEGMENTS[listing?.marketListName];
    if (!segment || !listing.tickerSymbol) continue;
    await rest("ma_market_stocks?on_conflict=symbol", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ symbol: listing.tickerSymbol.trim().replace(/[ .]+/g, "-") + ".ST", name: String(h.title).replace(/\s*\([^)]*\)\s*$/, ""), segment }) });
    n++;
  }
  return n;
}

// Nyckeltal, bransch och kommande utdelning per bolag, en omgång i taget så att alla uppdateras en gång om dagen
type Listed = { symbol: string; avanza_id: string | null };
async function facts() {
  const due: Listed[] = await rest(`ma_market_stocks?select=symbol,avanza_id&or=(facts_at.is.null,facts_at.lt.${day()})&order=facts_at.asc.nullsfirst,symbol&limit=30`);
  let done = 0;
  for (const s of due) {
    const patch: Record<string, unknown> = { facts_at: day() };
    try {
      let id = s.avanza_id;
      if (!id) {
        const ticker = s.symbol.replace(/\.ST$/, "").replace(/-/g, " ");
        const found = await getJson("https://www.avanza.se/_api/search/filtered-search", { method: "POST", body: JSON.stringify({ query: ticker, pagination: { from: 0, size: 20 } }) });
        // deno-lint-ignore no-explicit-any
        const hit = ((found.hits || []) as any[]).find((h) => h.type === "STOCK" && h.flagCode === "SE" && (String(h.title).toUpperCase() === ticker || String(h.title).toUpperCase().endsWith(`(${ticker})`)));
        id = hit?.orderBookId ?? null;
      }
      if (id) {
        const d = await getJson(`https://www.avanza.se/_api/stock-guide/${id}/details`);
        const k = d.keyIndicators || {};
        // deno-lint-ignore no-explicit-any
        const next = ((d.dividends?.events || []) as any[]).filter((e) => e.exDate >= day() && e.amount > 0).sort((a, b) => a.exDate.localeCompare(b.exDate))[0];
        Object.assign(patch, {
          avanza_id: id, mcap: k.marketCapital?.value ?? null, pe: k.priceEarningsRatio ?? null,
          dy: k.totalDirectYield ?? k.ordinaryDirectYield ?? null, sector: d.sectors?.at(-1)?.sectorName ?? null,
          div_date: next?.exDate ?? null, div_amount: next?.amount ?? null, div_currency: next?.currencyCode ?? null,
        });
      }
      done++;
    } catch (e) {
      console.warn("fakta", s.symbol, (e as Error).message);
      if (/ (403|429)$/.test((e as Error).message)) break;
    }
    await rest(`ma_market_stocks?symbol=eq.${encodeURIComponent(s.symbol)}`, { method: "PATCH", body: JSON.stringify(patch) });
  }
  return done;
}

async function sync() {
  const cfg = (await rest("ma_config?id=eq.1&select=market_list_date"))[0];
  let listed = 0;
  if (!cfg.market_list_date || cfg.market_list_date <= day(-30)) {
    const all = await names();
    if (all.length < 250) throw new Error(`listorna ser fel ut: ${all.length}`);
    await rest("ma_market_names?on_conflict=name", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify(all.map((name) => ({ name }))) });
    await rest("ma_config?id=eq.1", { method: "PATCH", body: JSON.stringify({ market_list_date: day() }) });
    listed = all.length;
  }
  const due: { name: string }[] = await rest(`ma_market_names?select=name&or=(checked.is.null,checked.lte.${day(-30)})&order=checked.asc.nullsfirst,name&limit=15`);
  let found = 0;
  for (const d of due) {
    try {
      const hits = await resolve(d.name);
      found += hits;
      await rest(`ma_market_names?name=eq.${encodeURIComponent(d.name)}`, { method: "PATCH", body: JSON.stringify({ checked: day(), hits }) });
    } catch (e) {
      console.warn("market", d.name, (e as Error).message);
      if (/ (403|429)$/.test((e as Error).message)) break; // säger källan ifrån så slutar vi för den här gången
    }
  }
  return { listed, checked: due.length, found, facts: await facts() };
}

// ---------- sidans siffror ----------
type Q = { price: number; prev: number | null; time: number };
async function spark(symbols: string[]) {
  const out: Record<string, Q> = {};
  const groups = Array.from({ length: Math.ceil(symbols.length / 20) }, (_, i) => symbols.slice(i * 20, i * 20 + 20));
  for (let i = 0; i < groups.length; i += 5) {
    await Promise.all(groups.slice(i, i + 5).map(async (g) => {
      try {
        const d = await getJson(`https://query1.finance.yahoo.com/v8/finance/spark?symbols=${g.map(encodeURIComponent).join(",")}&range=1d&interval=1d`);
        for (const [symbol, v] of Object.entries(d)) {
          // deno-lint-ignore no-explicit-any
          const s = v as any;
          const price = s?.fulldayPrice ?? s?.close?.filter((x: number | null) => x != null).at(-1);
          const at = s?.end ?? s?.timestamp?.at(-1);
          if (price != null) out[symbol] = { price, prev: s.chartPreviousClose ?? s.previousClose ?? null, time: (at || 0) * 1000 };
        }
      } catch (e) { console.warn("spark", (e as Error).message); }
    }));
  }
  return out;
}

const TILES: [string, [string, string, string][]][] = [
  ["Index", [["^OMXSPI", "OMXSPI", ""], ["^OMX", "OMXS30", ""], ["^GSPC", "S&P 500", ""], ["^IXIC", "Nasdaq", ""], ["^GDAXI", "DAX", ""], ["^FTSE", "FTSE 100", ""]]],
  ["Valutor, räntor och råvaror", [["USDSEK=X", "USD/SEK", "fx"], ["EURSEK=X", "EUR/SEK", "fx"], ["^TNX", "Ränta USA 10 år", "rate"], ["SE10Y", "Ränta Sverige 10 år", "rate"], ["BZ=F", "Brentolja (USD)", ""], ["GC=F", "Guld (USD)", ""]]],
];
const SECTORS = [["10", "Teknik"], ["15", "Telekom"], ["20", "Hälsovård"], ["30", "Finans"], ["35", "Fastigheter"], ["40", "Sällanköpsvaror"], ["45", "Dagligvaror"], ["50", "Industri"], ["55", "Material"], ["60", "Energi"], ["65", "Kraftförsörjning"]];

// Svenska tioårsräntan kommer från Riksbankens öppna gränssnitt
async function seRate(): Promise<Q | null> {
  try {
    const rows = await getJson(`https://api.riksbank.se/swea/v1/Observations/SEGVB10YC/${day(-20)}/${day()}`);
    const last = rows.at(-1), before = rows.at(-2);
    return last ? { price: last.value, prev: before?.value ?? null, time: Date.parse(last.date) } : null;
  } catch (e) { console.warn("riksbanken", (e as Error).message); return null; }
}

// Valutor till omvandlaren, i kronor per enhet
const FX = ["USD", "EUR", "GBP", "NOK", "DKK", "CHF", "JPY", "CNY", "CAD", "AUD", "PLN"];

// First North och Spotlight hämtas färdiga från Avanzas aktielista, ett anrop per marknad
const SMALL: [string, string][] = [["firstnorth", "se.fnse"], ["spotlight", "se.xsat"]];
type Row = { name: string; symbol: string; segment: string; price: number | null; change: number | null; time: number; mcap: number | null; pe: number | null; dy: number | null; sector: null };
async function growth(): Promise<Row[]> {
  const lists = await Promise.all(SMALL.map(async ([segment, place]) => {
    try {
      const d = await getJson("https://www.avanza.se/_api/market-stock-filter/stocks", { method: "POST", body: JSON.stringify({ filter: { marketPlaces: [place] }, offset: 0, limit: 600, sortBy: { field: "name", order: "asc" } }) });
      // deno-lint-ignore no-explicit-any
      return ((d.stocks || []) as any[]).map((s) => ({
        name: s.name, symbol: String(s.shortName).trim().replace(/[ .]+/g, "-") + ".ST", segment, price: s.lastPrice ?? null,
        change: s.oneDayChangePercent == null ? null : s.oneDayChangePercent * 100, time: s.lastPriceUpdated || 0,
        mcap: s.marketCap ?? null, pe: s.priceEarningsRatio ?? null, dy: s.directYield ?? null, sector: null,
      }));
    } catch (e) { console.warn("tillväxtlistan", place, (e as Error).message); return []; }
  }));
  return lists.flat();
}

async function build() {
  const stocks: { symbol: string; name: string; segment: string; mcap: number | null; pe: number | null; dy: number | null; sector: string | null; div_date: string | null; div_amount: number | null; div_currency: string | null }[] =
    await rest("ma_market_stocks?select=symbol,name,segment,mcap,pe,dy,sector,div_date,div_amount,div_currency&order=symbol&limit=1000");
  const sectorSymbols = SECTORS.map(([n]) => `^SX${n}PI`);
  const [fixed, shares, se, small] = await Promise.all([
    spark([...TILES.flatMap(([, t]) => t.map((x) => x[0])).filter((s) => s !== "SE10Y"), ...sectorSymbols, ...FX.map((c) => `${c}SEK=X`)]),
    spark(stocks.map((s) => s.symbol)),
    seRate(),
    growth(),
  ]);
  if (se) fixed.SE10Y = se;
  const pct = (q?: Q) => (q?.prev ? ((q.price - q.prev) / q.prev) * 100 : null);

  // bara aktier som handlats samma dag som den senaste handelsdagen
  const dayOf = (t: number) => new Date(t).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
  const latest = Math.max(0, ...stocks.map((s) => shares[s.symbol]?.time || 0));
  const rows = stocks.flatMap((s) => {
    const q = shares[s.symbol], change = pct(q);
    return q && change != null && dayOf(q.time) === dayOf(latest) ? [{ name: s.name, symbol: s.symbol, segment: s.segment, price: q.price, change }] : [];
  });
  const segments = Object.fromEntries(["large", "mid", "small", "all"].map((seg) => {
    const list = rows.filter((r) => seg === "all" || r.segment === seg).sort((a, b) => b.change - a.change);
    return [seg, {
      winners: list.filter((r) => r.change > 0).slice(0, 10),
      losers: list.filter((r) => r.change < 0).slice(-10).reverse(),
      up: list.filter((r) => r.change > 0).length, down: list.filter((r) => r.change < 0).length, flat: list.filter((r) => r.change === 0).length,
    }];
  }));

  return {
    tiles: TILES.map(([title, t]) => ({ title, items: t.flatMap(([symbol, name, kind]) => {
      const q = fixed[symbol];
      // för räntor visas förändringen i procentenheter
      return q ? [{ name, kind, price: q.price, change: kind === "rate" ? (q.prev == null ? null : q.price - q.prev) : pct(q), time: q.time }] : [];
    }) })),
    sectors: SECTORS.flatMap(([, name], i) => { const q = fixed[sectorSymbols[i]]; return q ? [{ name, price: q.price, change: pct(q) }] : []; }).sort((a, b) => (b.change ?? 0) - (a.change ?? 0)),
    segments, time: latest || null, stocks: rows.length,
    dividends: stocks.filter((s) => s.div_date && s.div_date >= day()).sort((a, b) => a.div_date!.localeCompare(b.div_date!)).map((s) => ({ name: s.name, symbol: s.symbol, date: s.div_date, amount: s.div_amount, currency: s.div_currency, price: shares[s.symbol]?.price ?? null })),
    fx: Object.fromEntries(FX.flatMap((c) => { const q = fixed[`${c}SEK=X`]; return q ? [[c, q.price]] : []; })),
    // hela listan; aktier som inte handlats senaste handelsdagen visas utan förändring
    list: [...stocks.map((s) => {
      const q = shares[s.symbol];
      return { name: s.name, symbol: s.symbol, segment: s.segment, price: q?.price ?? null, change: q && dayOf(q.time) === dayOf(latest) ? pct(q) : null, mcap: s.mcap, pe: s.pe, dy: s.dy, sector: s.sector };
    }), ...small.map(({ time, ...r }) => ({ ...r, change: dayOf(time) === dayOf(latest) ? r.change : null }))],
  };
}

async function market() {
  const old = (await rest("ma_market_cache?id=eq.1&select=at,data"))[0];
  if (old && Date.now() - Date.parse(old.at) < 5 * 60000) return old.data;
  const data = await build();
  // ett tomt svar från källan ska inte skriva över de senaste siffrorna
  if (old && data.stocks < old.data.stocks / 2) return old.data;
  await rest("ma_market_cache?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ id: 1, at: new Date().toISOString(), data }) });
  return data;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    if (body.action === "sync") {
      const secret = (await rest("ma_config?id=eq.1&select=reminder_secret"))[0]?.reminder_secret;
      if (!secret || req.headers.get("x-reminder-secret") !== secret) return json({ ok: false }, 403);
      return json({ ok: true, ...(await sync()) });
    }
    return json({ ok: true, ...(await market()) });
  } catch (e) {
    console.error("ma-market", (e as Error).message);
    return json({ ok: false, error: "server" }, 500);
  }
});
