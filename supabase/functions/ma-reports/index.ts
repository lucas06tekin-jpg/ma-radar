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
// Avanza skriver "Volvo B (VOLV B)" men bara "SAAB B" när namn och förkortning är samma
const isTicker = (title: string, ticker: string) => title === ticker || title.endsWith(`(${ticker})`);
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
  const hit = ((found.hits || []) as any[]).find((h) => h.type === "STOCK" && h.flagCode === country && isTicker(String(h.title).toUpperCase(), ticker));
  if (!hit) return null;
  const next = (await avanza(`stock-guide/${hit.orderBookId}/details`)).keyIndicators?.nextReport;
  return next?.date && next.date >= day(0) ? { date: next.date, confirmed: !!next.isConfirmed } : null;
}

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,vapid_public,vapid_private"))[0];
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

    // Notis dagen före rapporten, till dem som bevakar aktien
    let sent = 0, due = 0;
    if (hourNow() === 17 && cfg.vapid_public && cfg.vapid_private) {
      const soon = stocks.filter((s) => s.report_date === day(1));
      const links: { user_id: string; stock_id: number; report_notified: string | null }[] = await rest("ma_user_stocks?select=user_id,stock_id,report_notified&limit=10000");
      const legacy = new Set((await rest("ma_stocks?legacy=is.true&select=id")).map((r: { id: number }) => r.id));
      const subs = await rest("ma_stock_push?select=endpoint,p256dh,auth,user_id");
      webpush.setVapidDetails(PUSH_SUBJECT, cfg.vapid_public, cfg.vapid_private);
      // deno-lint-ignore no-explicit-any
      const send = async (to: any[], s: Stock) => {
        for (const sub of to) {
          try {
            await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              JSON.stringify({ title: `${s.name} rapporterar i morgon`, body: `Rapportdatum ${s.report_date}${s.report_confirmed === false ? " (preliminärt)" : ""}.`, url: "./#aktier" }));
            sent++;
          } catch (e) { console.warn("push-fel", (e as { statusCode?: number }).statusCode || (e as Error).message); }
        }
      };
      for (const s of soon) {
        if (legacy.has(s.id) && s.report_notified !== s.report_date) {
          due++;
          await send(subs.filter((x: { user_id: string | null }) => !x.user_id), s);
          await rest(`ma_stocks?id=eq.${s.id}`, { method: "PATCH", body: JSON.stringify({ report_notified: s.report_date }) });
        }
        for (const l of links.filter((x) => x.stock_id === s.id && x.report_notified !== s.report_date)) {
          due++;
          await send(subs.filter((x: { user_id: string | null }) => x.user_id === l.user_id), s);
          await rest(`ma_user_stocks?user_id=eq.${l.user_id}&stock_id=eq.${s.id}`, { method: "PATCH", body: JSON.stringify({ report_notified: s.report_date }) });
        }
      }
    }
    return Response.json({ ok: true, updated, failed, due, sent });
  } catch (e) {
    console.error("ma-reports", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
