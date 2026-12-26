// Rapportkalender: hämtar kommande rapportdatum från Avanza, svenska och utländska aktier,
// och skickar en notis dagen före rapporten, för både hämtade och ifyllda datum.
// Startas av pg_cron (ma_reports_tick): kl. 17 och för nya aktier. Driftsatt som "ma-reports" (verify_jwt av).
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PUSH_SUBJECT = "https://lucas06tekin-jpg.github.io/ma-radar/";

const rest = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`Supabase ${path.slice(0, 40)}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
};

type Stock = { id: number; name: string; symbol: string | null; report_date: string | null; report_source: string | null; report_confirmed: boolean | null; report_notified: string | null };
const day = (offset: number) => new Date(Date.now() + offset * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
const hourNow = () => Number(new Date().toLocaleString("sv-SE", { timeZone: "Europe/Stockholm", hour: "2-digit" }));

// Yahoos börsändelse -> landskod hos Avanza (utan ändelse = USA)
const COUNTRY: Record<string, string> = { "": "US", ST: "SE", HE: "FI", CO: "DK", OL: "NO", DE: "DE", TO: "CA", PA: "FR", AS: "NL", BR: "BE", L: "GB", MI: "IT", SW: "CH" };
const avanza = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`https://www.avanza.se/_api/${path}`, { ...init, headers: { "user-agent": "DinFinansApp/1.0", "Content-Type": "application/json" }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Avanza ${res.status}`);
  return res.json();
};

// Nästa rapportdatum enligt Avanzas öppna (inofficiella) aktiedata, svenska och utländska aktier.
async function nextReport(symbol: string): Promise<{ date: string; confirmed: boolean } | null> {
  const [base, suffix = ""] = symbol.split(".");
  const country = COUNTRY[suffix];
  if (!country) return null;
  const ticker = base.replace(/-/g, " ");
  const found = await avanza("search/filtered-search", { method: "POST", body: JSON.stringify({ query: ticker, pagination: { from: 0, size: 20 } }) });
  // deno-lint-ignore no-explicit-any
  const hit = ((found.hits || []) as any[]).find((h) => h.type === "STOCK" && h.flagCode === country && String(h.title).toUpperCase().endsWith(`(${ticker})`));
  if (!hit) return null;
  const next = (await avanza(`stock-guide/${hit.orderBookId}/details`)).keyIndicators?.nextReport;
  return next?.date && next.date >= day(0) ? { date: next.date, confirmed: !!next.isConfirmed } : null;
}

// Urval av de största bolagen på Stockholmsbörsen och i USA till tabellen på Aktier-sidan
const BIG: [string, string, string][] = [
  ...([["ATCO-A.ST", "Atlas Copco"], ["INVE-B.ST", "Investor"], ["VOLV-B.ST", "Volvo"], ["ASSA-B.ST", "Assa Abloy"], ["SEB-A.ST", "SEB"], ["SWED-A.ST", "Swedbank"], ["SHB-A.ST", "Handelsbanken"], ["ERIC-B.ST", "Ericsson"], ["SAND.ST", "Sandvik"], ["HM-B.ST", "H&M"], ["HEXA-B.ST", "Hexagon"], ["EQT.ST", "EQT"]] as [string, string][]).map(([s, n]) => ["SE", s, n] as [string, string, string]),
  ...([["NVDA", "Nvidia"], ["AAPL", "Apple"], ["MSFT", "Microsoft"], ["GOOGL", "Alphabet"], ["AMZN", "Amazon"], ["META", "Meta"], ["AVGO", "Broadcom"], ["TSLA", "Tesla"], ["JPM", "JPMorgan"], ["LLY", "Eli Lilly"], ["V", "Visa"], ["WMT", "Walmart"]] as [string, string][]).map(([s, n]) => ["US", s, n] as [string, string, string]),
];

// en gång per dag: hämta deras rapportdatum och spara listan
async function updateBig(saved: { date: string } | null) {
  if (saved?.date === day(0)) return 0;
  const rows: unknown[] = [];
  for (let i = 0; i < BIG.length; i += 4) {
    await Promise.all(BIG.slice(i, i + 4).map(async ([market, symbol, name]) => {
      try {
        const next = await nextReport(symbol);
        if (next) rows.push({ market, symbol, name, ...next });
      } catch (e) { console.warn("storbolag", symbol, (e as Error).message); }
    }));
  }
  if (rows.length) await rest("ma_config?id=eq.1", { method: "PATCH", body: JSON.stringify({ big_reports: { date: day(0), rows } }) });
  return rows.length;
}

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,vapid_public,vapid_private,big_reports"))[0];
    if (!cfg?.reminder_secret || req.headers.get("x-reminder-secret") !== cfg.reminder_secret) return new Response("forbidden", { status: 403 });

    const stocks: Stock[] = await rest("ma_stocks?select=id,name,symbol,report_date,report_source,report_confirmed,report_notified");
    let updated = 0, failed = 0;
    for (const s of stocks) {
      // ett datum du själv fyllt i gäller tills det har passerat
      if (!s.symbol) continue;
      const manual = s.report_source === "manual" && s.report_date! >= day(0);
      try {
        const next = manual ? null : await nextReport(s.symbol);
        const patch: Record<string, unknown> = { report_checked: day(0) };
        if (next) {
          Object.assign(patch, { report_date: next.date, report_source: "avanza", report_confirmed: next.confirmed });
          if (next.date !== s.report_date) updated++;
          s.report_date = next.date; s.report_confirmed = next.confirmed;
        }
        await rest(`ma_stocks?id=eq.${s.id}`, { method: "PATCH", body: JSON.stringify(patch) });
      } catch (e) { failed++; console.warn("rapport", s.symbol, (e as Error).message); }
    }

    const big = await updateBig(cfg.big_reports);

    const due = hourNow() !== 17 ? [] : stocks.filter((s) => s.report_date === day(1) && s.report_notified !== s.report_date);
    let sent = 0;
    if (due.length && cfg.vapid_public && cfg.vapid_private) {
      webpush.setVapidDetails(PUSH_SUBJECT, cfg.vapid_public, cfg.vapid_private);
      const subs = await rest("ma_stock_push?select=endpoint,p256dh,auth");
      for (const s of due) {
        let ok = false;
        for (const sub of subs) {
          try {
            await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              JSON.stringify({ title: `${s.name} rapporterar i morgon`, body: `Rapportdatum ${s.report_date}${s.report_confirmed === false ? " (preliminärt)" : ""}.`, url: "./#aktier" }));
            ok = true; sent++;
          } catch (e) { console.warn("push-fel", (e as { statusCode?: number }).statusCode || (e as Error).message); }
        }
        if (ok) await rest(`ma_stocks?id=eq.${s.id}`, { method: "PATCH", body: JSON.stringify({ report_notified: s.report_date }) });
      }
    }
    return Response.json({ ok: true, big, updated, failed, due: due.length, sent });
  } catch (e) {
    console.error("ma-reports", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
