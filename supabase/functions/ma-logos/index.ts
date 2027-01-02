// Sparar egna kopior av bolagsloggorna, de viktigaste först. Körs utan indata: varje anrop betar av kön i tabellen ma_logos.
// Logo.dev:s gratiskonto har 500 krediter i månaden (2 per logga). Tar de slut fortsätter jobbet nästa månad.
// ?seed=1 lägger till nya bolag i kön.
const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const LOGO_KEY = (Deno.env.get("LOGO_DEV_SECRET") ?? Deno.env.get("loggor") ?? "").trim();
const H = { apikey: SERVICE, Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" };

// de största amerikanska bolagen, efter OMXS30 och före resten
const US = "AAPL MSFT NVDA AMZN GOOGL META TSLA AVGO BRK-B LLY JPM V MA UNH XOM WMT JNJ PG HD COST ORCL ABBV BAC KO CVX MRK PEP AMD NFLX CRM ADBE TMO LIN MCD CSCO ABT WFC ACN IBM GE QCOM INTC TXN DIS VZ CMCSA PFE NKE PM CAT GS MS AXP BA HON UPS LOW SBUX INTU AMGN BLK PLTR UBER MU T PYPL BKNG C SCHW MMM F GM".split(" ");

const rest = (path: string, init: RequestInit = {}) => fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers ?? {}) } });

async function seed() {
  const market = await (await fetch(`${URL_}/functions/v1/ma-market`, { method: "POST", headers: H, body: "{}" })).json();
  const cal = await (await rest("rpc/ma_index_reports_open", { method: "POST", body: "{}" })).json();
  const prio = new Map<string, number>();
  const add = (s: string, p: number) => { if (s && !/[\^=]/.test(s) && p < (prio.get(s) ?? 999)) prio.set(s, p); };
  const index = (name: string, p: number) => (cal.rows ?? []).filter((r: string[]) => r[0] === name).forEach((r: string[]) => add(r[4], p));
  const segment = (name: string, p: number) => (market.list ?? []).filter((r: { segment: string }) => r.segment === name).forEach((r: { symbol: string }) => add(r.symbol, p));
  index("OMXS30", 1);
  US.forEach((s) => add(s, 2));
  segment("large", 3);
  segment("mid", 4);
  index("S&P 500", 5);
  segment("small", 6);
  segment("firstnorth", 7);
  segment("spotlight", 8);
  const rows = [...prio].map(([symbol, p]) => ({ symbol, prio: p }));
  const r = await rest("ma_logos?on_conflict=symbol", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify(rows) });
  return { queued: rows.length, ok: r.ok };
}

const save = (symbol: string, fields: Record<string, unknown>) =>
  rest(`ma_logos?symbol=eq.${encodeURIComponent(symbol)}`, { method: "PATCH", body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() }) });

async function fill(max: number) {
  const todo: { symbol: string; tries: number }[] = await (await rest(`ma_logos?select=symbol,tries&status=eq.pending&tries=lt.5&order=tries,prio,symbol&limit=${max}`)).json();
  const done = { saved: 0, none: 0, later: 0, stopped: "" };
  const started = Date.now();
  for (const { symbol, tries } of todo) {
    if (Date.now() - started > 100000) break;
    try {
      const r = await fetch(`https://api.logo.dev/v2/brands/logo?ticker=${encodeURIComponent(symbol)}`, { headers: { Authorization: "Bearer " + LOGO_KEY }, signal: AbortSignal.timeout(20000) });
      if (r.status === 402 || r.status === 429 || r.status === 401) { done.stopped = String(r.status); break; } // slut på krediter, spärr eller fel nyckel
      if (r.status === 404) { await save(symbol, { status: "none" }); done.none++; continue; }
      const d = r.status === 200 ? (await r.json())?.data : null;
      if (!d?.url) { await save(symbol, { tries: tries + 1 }); done.later++; continue; }
      const url = new URL(d.url);
      url.searchParams.set("size", "128");
      url.searchParams.set("format", "webp");
      const img = await fetch(url, { signal: AbortSignal.timeout(20000) });
      const type = img.headers.get("content-type") ?? "";
      if (!img.ok || !type.startsWith("image/")) throw new Error("bild");
      const file = symbol.replace(/[^A-Za-z0-9.-]/g, "_") + ".webp";
      const up = await fetch(`${URL_}/storage/v1/object/ma-logos/${file}`, { method: "POST", headers: { apikey: SERVICE, Authorization: "Bearer " + SERVICE, "Content-Type": type, "x-upsert": "true", "cache-control": "max-age=604800" }, body: await img.arrayBuffer() });
      if (!up.ok) throw new Error("spara");
      await save(symbol, { status: "ok", file, etag: d.etag ?? null });
      done.saved++;
    } catch {
      await save(symbol, { tries: tries + 1 });
      done.later++;
    }
    await new Promise((res) => setTimeout(res, 700)); // högst 100 anrop i minuten
  }
  return done;
}

Deno.serve(async (req: Request) => {
  if (!LOGO_KEY) return Response.json({ ok: false, error: "nyckel saknas" });
  const seeded = new URL(req.url).searchParams.has("seed") ? await seed() : undefined;
  return Response.json({ ok: true, seeded, ...(await fill(40)) });
});
