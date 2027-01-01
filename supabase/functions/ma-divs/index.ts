// Utdelningar till övningsportföljerna: X-dagar, belopp per aktie och stängningskurs den dagen, i kronor.
// Offentlig, ingen inloggning. Driftsatt som "ma-divs" (verify_jwt av).
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, apikey, authorization", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const chart = async (symbol: string, query: string) => {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`, { headers: { "user-agent": "DinFinansApp/1.0" }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Yahoo ${res.status}`);
  return (await res.json()).chart.result[0];
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    const symbols = (Array.isArray(body.symbols) ? body.symbols : []).map(String).filter((s: string) => /^[A-Z0-9.\-=^]{1,20}$/.test(s)).slice(0, 40);
    const since = String(body.since || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) return json({ ok: false, error: "invalid" }, 400);
    const range = Date.now() - Date.parse(since) < 360 * 864e5 ? "1y" : "5y";

    // kronor per enhet, dagens kurs
    const rates: Record<string, Promise<number>> = {};
    const rate = (currency: string) => {
      if (currency === "SEK") return Promise.resolve(1);
      const pence = currency === "GBp", code = pence ? "GBP" : currency;
      rates[code] ||= chart(`${code}SEK=X`, "range=1d&interval=1d").then((r) => r.meta.regularMarketPrice);
      return rates[code].then((v) => (pence ? v / 100 : v));
    };

    const events: Record<string, { date: string; amount: number; price: number }[]> = {};
    for (let i = 0; i < symbols.length; i += 8) {
      await Promise.all(symbols.slice(i, i + 8).map(async (symbol: string) => {
        try {
          const r = await chart(symbol, `range=${range}&interval=1d&events=div`);
          // deno-lint-ignore no-explicit-any
          const divs = Object.values(r.events?.dividends || {}) as any[];
          const day = (t: number) => new Date((t + r.meta.gmtoffset) * 1000).toISOString().slice(0, 10);
          const wanted = divs.filter((d) => day(d.date) >= since && d.amount > 0);
          if (!wanted.length) return;
          const sek = await rate(r.meta.currency);
          const closes: [string, number][] = (r.timestamp || []).map((t: number, n: number) => [day(t), r.indicators.quote[0].close[n]]).filter((x: [string, number]) => x[1] != null);
          events[symbol] = wanted.flatMap((d) => {
            const close = closes.find((c) => c[0] >= day(d.date));
            return close ? [{ date: day(d.date), amount: d.amount * sek, price: close[1] * sek }] : [];
          });
        } catch (e) { console.warn("utdelning", symbol, (e as Error).message); }
      }));
    }
    return json({ ok: true, events });
  } catch (e) {
    console.error("ma-divs", (e as Error).message);
    return json({ ok: false, error: "server" }, 500);
  }
});
