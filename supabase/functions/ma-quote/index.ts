// Aktiekurser och aktiesökning för fliken Aktier. Anropas direkt av appen och kräver appens lösenord.
// Kurserna kommer från Yahoo Finance öppna (inofficiella) gränssnitt. Driftsatt som funktionen "ma-quote" (verify_jwt av).
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const UA = "Mozilla/5.0 (compatible; DinFinansApp/1.0)";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const rest = (path: string, init: RequestInit = {}) =>
  fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
const yahoo = async (path: string) => {
  const r = await fetch(`https://query1.finance.yahoo.com/${path}`, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`yahoo ${r.status}`);
  return r.json();
};

async function search(q: string) {
  // svenska bolag först: källans sökning missar ofta dem ("investor" ger bara amerikanska träffar)
  const own: { symbol: string; name: string }[] = await (await rest(`ma_market_stocks?select=symbol,name&name=ilike.${encodeURIComponent(q + "*")}&order=name&limit=6`)).json();
  const swedish = own.map((x) => ({ ...x, exchange: "Stockholm" }));
  const d = await yahoo(`v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0`);
  // deno-lint-ignore no-explicit-any
  const other = ((d.quotes || []) as any[]).filter((x) => x.symbol && ["EQUITY", "ETF"].includes(x.quoteType)).slice(0, 8)
    .map((x) => ({ symbol: x.symbol, name: x.longname || x.shortname || x.symbol, exchange: x.exchDisp || x.exchange || "" }));
  // småbolag på t.ex. Spotlight och First North saknas ofta i båda: fråga då Avanzas sökning
  if (![...swedish, ...other].some((x) => x.symbol.endsWith(".ST"))) swedish.push(...(await avanza(q)).slice(0, 5).map((x) => ({ symbol: x.symbol, name: x.name, exchange: x.market })));
  return [...swedish, ...other.filter((x) => !swedish.some((s) => s.symbol === x.symbol))].slice(0, 10);
}

// Småbolag via Avanzas öppna sökning. Yahoos kurser för Spotlight-aktier står stilla eller saknas, så de hämtas härifrån.
type Listing = { id: string; symbol: string; name: string; market: string; last: number; change: number | null; currency: string };
const swedishNumber = (v: unknown) => Number(String(v ?? "").replace(/[\s\u00a0]/g, "").replace("\u2212", "-").replace(",", "."));
async function avanza(q: string): Promise<Listing[]> {
  try {
    const r = await fetch("https://www.avanza.se/_api/search/filtered-search", {
      method: "POST",
      headers: { "user-agent": UA, "Content-Type": "application/json" },
      body: JSON.stringify({ query: q.replace(/\.ST$/i, "").replace(/-/g, " "), searchFilter: { types: [] }, pagination: { from: 0, size: 10 } }),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) throw new Error(`avanza ${r.status}`);
    // deno-lint-ignore no-explicit-any
    return (((await r.json()).hits || []) as any[]).flatMap((x) => {
      const m = String(x.title).match(/^(.*)\(([^()]+)\)\s*$/);
      // svenska aktier, och danska och norska som handlas på Spotlight
      const listed = x.type === "STOCK" && (x.flagCode === "SE" || /spotlight/i.test(String(x.marketPlaceName)));
      const last = swedishNumber(x.price?.last), change = swedishNumber(x.price?.todayChangePercent);
      if (!m || !listed || !(last > 0)) return [];
      return [{ id: String(x.orderBookId), symbol: `${m[2].trim().toUpperCase().replace(/\s+/g, "-")}.ST`, name: m[1].trim(), market: String(x.marketPlaceName || "Stockholm"), last, change: Number.isFinite(change) ? change : null, currency: String(x.price?.currency || "SEK") }];
    });
  } catch (e) {
    console.warn("sök avanza", (e as Error).message);
    return [];
  }
}
const listing = async (symbol: string) => (symbol.endsWith(".ST") ? (await avanza(symbol)).find((x) => x.symbol === symbol) : undefined);
const isStale = (time: number | undefined) => !time || Date.now() / 1000 - time > 5 * 86400;

async function quote(symbol: string) {
  let m;
  try { m = (await yahoo(`v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`)).chart.result[0].meta; }
  catch (e) { console.warn("kurs", symbol, (e as Error).message); }
  if (!m || isStale(m.regularMarketTime)) {
    const a = await listing(symbol);
    if (a) return { price: a.last, change: a.change, currency: a.currency, time: new Date().toISOString() };
  }
  if (!m) return null;
  const price = m.regularMarketPrice, prev = m.chartPreviousClose ?? m.previousClose;
  return { price, change: prev ? ((price - prev) / prev) * 100 : null, currency: m.currency || "", time: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : null };
}

// Kurshistorik till grafen: [tidpunkt i ms, stängningskurs]
const RANGES: Record<string, string> = { "1d": "5m", "5d": "30m", "1mo": "1d", "3mo": "1d", "1y": "1d", "5y": "1wk" };
const PERIODS: Record<string, string> = { "1d": "today", "5d": "one_week", "1mo": "one_month", "3mo": "three_months", "1y": "one_year", "5y": "five_years" };
async function avanzaHistory(a: Listing, range: string) {
  const r = await fetch(`https://www.avanza.se/_api/price-chart/stock/${encodeURIComponent(a.id)}?timePeriod=${PERIODS[range]}`, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`avanza ${r.status}`);
  const d = await r.json();
  const points = ((d.ohlc || []) as { timestamp: number; close: number | null }[]).filter((p) => p.close != null).map((p) => [p.timestamp, p.close]);
  return { points, prevClose: d.previousClosingPrice ?? null, currency: a.currency, high52: null, low52: null, zone: "Europe/Stockholm" };
}
async function history(symbol: string, range: string) {
  let r;
  try { r = (await yahoo(`v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${RANGES[range]}`)).chart.result[0]; }
  catch (e) { console.warn("graf", symbol, (e as Error).message); }
  if (!r || isStale(r.meta.regularMarketTime)) {
    const a = await listing(symbol);
    if (a) return avanzaHistory(a, range);
  }
  if (!r) throw new Error("ingen historik");
  const close: (number | null)[] = r.indicators?.quote?.[0]?.close || [];
  const points = ((r.timestamp || []) as number[]).map((t, i) => [t * 1000, close[i]]).filter((p) => p[1] != null);
  const m = r.meta;
  return { points, prevClose: m.chartPreviousClose ?? null, currency: m.currency || "", high52: m.fiftyTwoWeekHigh ?? null, low52: m.fiftyTwoWeekLow ?? null, zone: m.exchangeTimezoneName || "Europe/Stockholm" };
}

// Nyckeltal: värderingsmått, resultat- och balansposter (senaste rapporterade värdet) och utdelning senaste året
const KEYS = ["quarterlyPeRatio", "quarterlyPsRatio", "quarterlyPbRatio", "trailingEnterprisesValueEBITDARatio",
  "trailingOperatingRevenue", "trailingOperatingIncome", "trailingNetIncome",
  "quarterlyOrdinarySharesNumber", "quarterlyStockholdersEquity", "quarterlyTotalDebt", "quarterlyCashCashEquivalentsAndShortTermInvestments"];
async function keyFigures(symbol: string) {
  const now = Math.floor(Date.now() / 1000);
  const [series, chart] = await Promise.all([
    yahoo(`ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}?symbol=${encodeURIComponent(symbol)}&type=${KEYS.join(",")}&period1=${now - 500 * 86400}&period2=${now}`),
    yahoo(`v8/finance/chart/${encodeURIComponent(symbol)}?range=1y&interval=1d&events=div`),
  ]);
  const values: Record<string, { value: number; date: string; currency: string }> = {};
  // deno-lint-ignore no-explicit-any
  for (const row of (series.timeseries?.result || []) as any[]) {
    const type = row.meta?.type?.[0];
    const last = (row[type] || []).filter(Boolean).at(-1);
    if (last?.reportedValue?.raw != null) values[type] = { value: last.reportedValue.raw, date: last.asOfDate, currency: last.currencyCode || "" };
  }
  const r = chart.chart.result[0];
  const dividend = Object.values((r.events?.dividends || {}) as Record<string, { amount: number }>).reduce((sum, d) => sum + d.amount, 0);
  return { values, dividend, price: r.meta.regularMarketPrice, currency: r.meta.currency || "" };
}

// Konkurrenter: Gemini föreslår, varje ticker kontrolleras mot Yahoo (rätt bolagsnamn) och listan sparas på aktien
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") || "gemini-3.5-flash-lite";
type Peer = { symbol: string; name: string };
const nameWord = (n: string) => newsName(n).toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, "").split(" ")[0] || "";

async function findPeers(name: string, symbol: string, key: string): Promise<Peer[]> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: `Ange de 7 viktigaste börsnoterade direkta konkurrenterna till ${name} (ticker ${symbol}), viktigast först. För varje: bolagets namn och dess ticker på Yahoo Finance (t.ex. INTC, VOLV-B.ST, SIE.DE, 005930.KS). Ta bara bolag du är säker på är noterade.` }] }],
      generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: { type: "ARRAY", items: { type: "OBJECT", properties: { name: { type: "STRING" }, symbol: { type: "STRING" } }, required: ["name", "symbol"] } } },
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}`);
  const list: Peer[] = JSON.parse((await res.json()).candidates[0].content.parts[0].text);
  const checked = await Promise.all(list.map(async (p) => {
    const s = String(p.symbol || "").trim().toUpperCase();
    if (!/^[A-Z0-9.\-]{1,20}$/.test(s) || s === symbol) return null;
    try {
      const m = (await yahoo(`v8/finance/chart/${encodeURIComponent(s)}?range=1d&interval=1d`)).chart.result[0].meta;
      const real = String(m.longName || m.shortName || "");
      const word = nameWord(p.name);
      return word && real.toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, "").includes(word) ? { symbol: s, name: newsName(real) } : null;
    } catch { return null; }
  }));
  return (checked.filter(Boolean) as Peer[]).slice(0, 5);
}

// Bevakade aktier har listan sparad på aktien, övriga i ma_peer_cache, så att Gemini bara frågas en gång per bolag.
async function peers(symbol: string, cachedOnly = false) {
  const enc = encodeURIComponent(symbol);
  const row = (await (await rest(`ma_stocks?symbol=eq.${enc}&select=id,name,peers`)).json())[0];
  const saved: Peer[] | undefined = row?.peers ?? (await (await rest(`ma_peer_cache?symbol=eq.${enc}&select=peers`)).json())[0]?.peers;
  let list: Peer[] | null = saved?.length ? saved : null; // en tom lista från förhämtningen prövas igen
  if (!list && cachedOnly) return [];
  if (!list) {
    const key = (await (await rest("ma_config?id=eq.1&select=gemini_key")).json())[0]?.gemini_key || Deno.env.get("GEMINI_API_KEY");
    if (!key) throw new Error("gemini-nyckel saknas");
    let name: string = row?.name;
    if (!name) {
      const m = (await yahoo(`v8/finance/chart/${enc}?range=1d&interval=1d`)).chart.result[0].meta;
      name = newsName(String(m.longName || m.shortName || symbol)); // namnet hämtas från källan, inte från anroparen
    }
    list = await findPeers(name, symbol, key);
    if (list.length) {
      if (row) await rest(`ma_stocks?id=eq.${row.id}`, { method: "PATCH", body: JSON.stringify({ peers: list }) });
      else await rest("ma_peer_cache", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ symbol, peers: list }) });
    }
  }
  return Promise.all(list.map(async (p) => ({ ...p, ...(await quote(p.symbol)) })));
}

// Förhämtning i bakgrunden (pg_cron, ma_peer_tick): ett bolag i OMXS30 eller S&P 500 per körning, inom gratiskvoten.
async function prefetchPeers() {
  const next = (await (await rest("rpc/ma_peer_next", { method: "POST", body: "{}" })).json())[0];
  if (!next) return { done: true };
  const key = (await (await rest("ma_config?id=eq.1&select=gemini_key")).json())[0]?.gemini_key || Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("gemini-nyckel saknas");
  const list = await findPeers(next.name, next.symbol, key);
  await rest("ma_peer_cache", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ symbol: next.symbol, peers: list }) });
  return { symbol: next.symbol, count: list.length };
}

// Börsrutorna: offentliga indexvärden, sparade en minut så att Yahoo inte anropas i onödan
const INDICES = [["^OMX", "OMXS30"], ["^GSPC", "S&P 500"], ["^IXIC", "Nasdaq"]];
const CHARTABLE = [...INDICES.map((i) => i[0]), "^OMXSPI", "^GDAXI", "^FTSE"]; // även börssidans index
let indexCache: { at: number; rows: unknown[] } | null = null;
async function indices() {
  if (indexCache && Date.now() - indexCache.at < 60000) return indexCache.rows;
  const rows = await Promise.all(INDICES.map(async ([symbol, name]) => {
    const q = await quote(symbol);
    return { symbol, name, price: q?.price, change: q?.change, points: q?.change == null ? null : q.price - q.price / (1 + q.change / 100), time: q?.time };
  }));
  indexCache = { at: Date.now(), rows };
  return rows;
}

// Sökordet för nyheter: bolagsnamnet utan bolagsform och aktieslag ("AB Volvo (publ)" blir "Volvo")
const newsName = (n: string) =>
  n.replace(/\(publ\.?\)|\bser(ies|\.)? ?[A-D]\b|\bclass [A-C]\b|\b(AB|Inc|Incorporated|Corporation|Corp|plc|N\.V|SE|ASA|Oyj|Ltd|Limited|Company|Holdings?|Group)\b\.?/gi, " ")
    .replace(/[,&]\s*$|,/g, " ").replace(/\s+/g, " ").trim() || n;

// Portföljen: kurser i kronor för högst 40 aktier
async function prices(symbols: string[]) {
  const rates: Record<string, number | null> = { SEK: 1 };
  const rate = async (currency: string) => (currency in rates ? rates[currency] : (rates[currency] = (await quote(`${currency}SEK=X`))?.price ?? null));
  const out: Record<string, unknown> = {};
  for (let i = 0; i < symbols.length; i += 10) {
    await Promise.all(symbols.slice(i, i + 10).map(async (s) => {
      const q = await quote(s);
      if (q?.price == null) return;
      const pence = q.currency === "GBp"; // London anger kursen i pence
      const fx = await rate(pence ? "GBP" : q.currency);
      if (fx != null) out[s] = { sek: (pence ? q.price / 100 : q.price) * fx, change: q.change };
    }));
  }
  return out;
}

// Ett inloggat konto får söka och hämta kurser till sin portfölj, men inget som rör den privata listan
async function signedIn(token: unknown): Promise<string | null> {
  if (typeof token !== "string" || !token) return null;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
  return r.ok ? (await r.json()).id || null : null;
}

// Lägger till en aktie i kontots lista. Bolaget finns en gång i ma_stocks och delas, så nyheterna hämtas bara en gång.
async function addForUser(user: string, symbol: string) {
  const mine: { stock_id: number }[] = await (await rest(`ma_user_stocks?user_id=eq.${user}&select=stock_id`)).json();
  let row = (await (await rest(`ma_stocks?symbol=eq.${encodeURIComponent(symbol)}&select=id`)).json())[0];
  if (row && mine.some((m) => m.stock_id === row.id)) return { ok: true };
  if (mine.length >= 15) return { ok: false, error: "full" };
  if (!row) {
    const hit = (await search(symbol)).find((x) => x.symbol.toUpperCase() === symbol);
    if (!hit) return { ok: false, error: "invalid" };
    const all: { id: number }[] = await (await rest("ma_stocks?select=id")).json();
    if (all.length >= 150) return { ok: false, error: "capacity" }; // gratiskvoterna räcker inte till fler
    let name = newsName(hit.name).slice(0, 55);
    const create = () => rest("ma_stocks", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ name, symbol }) });
    let res = await create();
    if (res.status === 409) { name = `${name} (${symbol})`; res = await create(); }
    if (!res.ok) return { ok: false, error: "server" };
    row = (await res.json())[0];
    await rest("rpc/ma_stocks_tick", { method: "POST", body: "{}" }); // hämta nyheter direkt
  }
  const link = await rest("ma_user_stocks", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify({ user_id: user, stock_id: row.id }) });
  return link.ok ? { ok: true } : { ok: false, error: "server" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    const body = await req.json();
    if (body.action === "indices") return json({ ok: true, indices: await indices() }); // offentliga siffror, inget lösenord
    if (body.action === "indexchart") {
      const symbol = String(body.symbol || ""), range = String(body.range || "");
      if (!CHARTABLE.includes(symbol) || !(range in RANGES)) return json({ ok: false, error: "invalid" }, 400);
      return json({ ok: true, ...(await history(symbol, range)) });
    }
    // Lösenordet kontrolleras av databasen (med spärr mot gissning). Servern själv kan i stället ange den interna hemligheten (för felsökning).
    const given = req.headers.get("x-reminder-secret");
    const internal = !!given && given === (await (await rest("ma_config?id=eq.1&select=reminder_secret")).json())[0]?.reminder_secret;
    // Kurser, sökning och grafer är öppna uppgifter. Konkurrenter hämtas på begäran bara för inloggade.
    const user = await signedIn(body.token);
    const OPEN = ["search", "prices", "chart", "keys", "peers"];
    let legacy = false; // det gamla lösenordet
    if (!internal && !user && body.pass) {
      const login = await (await rest("rpc/ma_admin_login", { method: "POST", body: JSON.stringify({ p_pass: body.pass }) })).json();
      if (!login.ok) return json({ ok: false, error: login.error || "forbidden" }, 403);
      legacy = true;
    }
    if (!internal && !user && !legacy && !OPEN.includes(body.action)) return json({ ok: false, error: "forbidden" }, 403);

    if (body.action === "prefetch") return internal ? json({ ok: true, ...(await prefetchPeers()) }) : json({ ok: false, error: "forbidden" }, 403);

    if (body.action === "search") {
      const q = String(body.q || "").trim().slice(0, 60);
      return q.length < 1 ? json({ ok: false, error: "invalid" }, 400) : json({ ok: true, results: await search(q) });
    }

    if (body.action === "prices") {
      const symbols = (Array.isArray(body.symbols) ? body.symbols : []).map(String).filter((s: string) => /^[A-Z0-9.\-=^]{1,20}$/.test(s)).slice(0, 40);
      return json({ ok: true, prices: await prices(symbols) });
    }

    if (body.action === "add") {
      const symbol = String(body.symbol || "").trim().toUpperCase();
      if (!/^[A-Z0-9.\-=^]{1,20}$/.test(symbol)) return json({ ok: false, error: "invalid" }, 400);
      if (user) { const r = await addForUser(user, symbol); return json(r, r.ok ? 200 : 400); }
      const hit = (await search(symbol)).find((x) => x.symbol.toUpperCase() === symbol);
      if (!hit) return json({ ok: false, error: "invalid" }, 400);
      const have: { id: number; symbol: string | null; legacy: boolean }[] = await (await rest("ma_stocks?select=id,symbol,legacy")).json();
      const old = have.find((s) => s.symbol === symbol);
      if (old) { await rest(`ma_stocks?id=eq.${old.id}`, { method: "PATCH", body: JSON.stringify({ legacy: true }) }); return json({ ok: true }); }
      if (have.filter((s) => s.legacy).length >= 15) return json({ ok: false, error: "full" }, 400);
      let name = newsName(hit.name).slice(0, 55);
      let res = await rest("ma_stocks", { method: "POST", body: JSON.stringify({ name, symbol, legacy: true }) });
      if (res.status === 409) { name = `${name} (${symbol})`; res = await rest("ma_stocks", { method: "POST", body: JSON.stringify({ name, symbol, legacy: true }) }); }
      if (!res.ok) return json({ ok: false, error: "server" }, 500);
      await rest("rpc/ma_stocks_tick", { method: "POST", body: "{}" }); // hämta nyheter direkt
      return json({ ok: true });
    }

    if (body.action === "chart") {
      const symbol = String(body.symbol || ""), range = String(body.range || "");
      if (!/^[A-Z0-9.\-=^]{1,20}$/.test(symbol) || !(range in RANGES)) return json({ ok: false, error: "invalid" }, 400);
      return json({ ok: true, ...(await history(symbol, range)) });
    }

    if (body.action === "keys") {
      const symbol = String(body.symbol || "");
      if (!/^[A-Z0-9.\-=^]{1,20}$/.test(symbol)) return json({ ok: false, error: "invalid" }, 400);
      return json({ ok: true, ...(await keyFigures(symbol)) });
    }

    if (body.action === "peers") {
      const symbol = String(body.symbol || "");
      if (!/^[A-Z0-9.\-=^]{1,20}$/.test(symbol)) return json({ ok: false, error: "invalid" }, 400);
      return json({ ok: true, peers: await peers(symbol, !user && !legacy && !internal) });
    }

    // standard: aktuella kurser för de bevakade aktierna
    let stocks: { id: number; symbol: string | null }[];
    if (user) {
      const links: { stock: { id: number; symbol: string | null } }[] = await (await rest(`ma_user_stocks?user_id=eq.${user}&select=stock:ma_stocks(id,symbol)`)).json();
      stocks = links.map((l) => l.stock);
    } else stocks = await (await rest("ma_stocks?legacy=is.true&select=id,symbol")).json();
    const quotes: Record<number, unknown> = {};
    await Promise.all(stocks.filter((s) => s.symbol).map(async (s) => { quotes[s.id] = { symbol: s.symbol, ...(await quote(s.symbol!)) }; }));
    return json({ ok: true, quotes });
  } catch (e) {
    console.error("ma-quote", (e as Error).message);
    return json({ ok: false, error: "server" }, 500);
  }
});
