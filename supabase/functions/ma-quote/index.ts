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
  const d = await yahoo(`v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0`);
  // deno-lint-ignore no-explicit-any
  return ((d.quotes || []) as any[]).filter((x) => x.symbol && ["EQUITY", "ETF"].includes(x.quoteType)).slice(0, 8)
    .map((x) => ({ symbol: x.symbol, name: x.longname || x.shortname || x.symbol, exchange: x.exchDisp || x.exchange || "" }));
}

async function quote(symbol: string) {
  try {
    const m = (await yahoo(`v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`)).chart.result[0].meta;
    const price = m.regularMarketPrice, prev = m.chartPreviousClose ?? m.previousClose;
    return { price, change: prev ? ((price - prev) / prev) * 100 : null, currency: m.currency || "", time: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : null };
  } catch (e) { console.warn("kurs", symbol, (e as Error).message); return null; }
}

// Sökordet för nyheter: bolagsnamnet utan bolagsform och aktieslag ("AB Volvo (publ)" blir "Volvo")
const newsName = (n: string) =>
  n.replace(/\(publ\.?\)|\bser(ies|\.)? ?[A-D]\b|\bclass [A-C]\b|\b(AB|Inc|Incorporated|Corporation|Corp|plc|N\.V|SE|ASA|Oyj|Ltd|Limited|Company|Holdings?|Group)\b\.?/gi, " ")
    .replace(/[,&]\s*$|,/g, " ").replace(/\s+/g, " ").trim() || n;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    const body = await req.json();
    // Lösenordet kontrolleras av databasen (med spärr mot gissning). Servern själv kan i stället ange den interna hemligheten (för felsökning).
    const given = req.headers.get("x-reminder-secret");
    const internal = !!given && given === (await (await rest("ma_config?id=eq.1&select=reminder_secret")).json())[0]?.reminder_secret;
    if (!internal) {
      const login = await (await rest("rpc/ma_admin_login", { method: "POST", body: JSON.stringify({ p_pass: body.pass }) })).json();
      if (!login.ok) return json({ ok: false, error: login.error || "forbidden" }, 403);
    }

    if (body.action === "search") {
      const q = String(body.q || "").trim().slice(0, 60);
      return q.length < 1 ? json({ ok: false, error: "invalid" }, 400) : json({ ok: true, results: await search(q) });
    }

    if (body.action === "add") {
      const symbol = String(body.symbol || "").trim().toUpperCase();
      if (!/^[A-Z0-9.\-=^]{1,20}$/.test(symbol)) return json({ ok: false, error: "invalid" }, 400);
      const hit = (await search(symbol)).find((x) => x.symbol.toUpperCase() === symbol);
      if (!hit) return json({ ok: false, error: "invalid" }, 400);
      const have: { symbol: string | null }[] = await (await rest("ma_stocks?select=symbol")).json();
      if (have.some((s) => s.symbol === symbol)) return json({ ok: true });
      if (have.length >= 15) return json({ ok: false, error: "full" }, 400);
      let name = newsName(hit.name).slice(0, 55);
      let res = await rest("ma_stocks", { method: "POST", body: JSON.stringify({ name, symbol }) });
      if (res.status === 409) { name = `${name} (${symbol})`; res = await rest("ma_stocks", { method: "POST", body: JSON.stringify({ name, symbol }) }); }
      if (!res.ok) return json({ ok: false, error: "server" }, 500);
      await rest("rpc/ma_stocks_tick", { method: "POST", body: "{}" }); // hämta nyheter direkt
      return json({ ok: true });
    }

    // standard: aktuella kurser för de bevakade aktierna
    const stocks: { id: number; symbol: string | null }[] = await (await rest("ma_stocks?select=id,symbol")).json();
    const quotes: Record<number, unknown> = {};
    await Promise.all(stocks.filter((s) => s.symbol).map(async (s) => { quotes[s.id] = { symbol: s.symbol, ...(await quote(s.symbol!)) }; }));
    return json({ ok: true, quotes });
  } catch (e) {
    console.error("ma-quote", (e as Error).message);
    return json({ ok: false, error: "server" }, 500);
  }
});
