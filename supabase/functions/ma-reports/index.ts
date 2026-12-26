// Rapportkalender: hämtar kommande rapportdatum för amerikanska aktier från Finnhub (om nyckel finns)
// och skickar en notis dagen före rapporten, för både hämtade och ifyllda datum.
// Startas av pg_cron (ma_reports_tick) kl. 17. Driftsatt som "ma-reports" (verify_jwt av).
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

type Stock = { id: number; name: string; symbol: string | null; report_date: string | null; report_source: string | null; report_notified: string | null };
const day = (offset: number) => new Date(Date.now() + offset * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });

// Nästa rapportdatum enligt Finnhub. Gratisnivån täcker amerikanska aktier (förkortningar utan börsändelse).
async function nextReport(symbol: string, key: string): Promise<string | null> {
  const res = await fetch(`https://finnhub.io/api/v1/calendar/earnings?from=${day(0)}&to=${day(120)}&symbol=${encodeURIComponent(symbol)}`, { headers: { "X-Finnhub-Token": key }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Finnhub ${res.status}`);
  const rows: { date: string; symbol: string }[] = (await res.json()).earningsCalendar || [];
  return rows.filter((r) => r.symbol === symbol && r.date >= day(0)).map((r) => r.date).sort()[0] || null;
}

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,vapid_public,vapid_private,finnhub_key"))[0];
    if (!cfg?.reminder_secret || req.headers.get("x-reminder-secret") !== cfg.reminder_secret) return new Response("forbidden", { status: 403 });

    const stocks: Stock[] = await rest("ma_stocks?select=id,name,symbol,report_date,report_source,report_notified");
    let updated = 0, failed = 0;
    if (cfg.finnhub_key) {
      for (const s of stocks) {
        // ett datum du själv fyllt i gäller tills det har passerat
        if (!s.symbol || s.symbol.includes(".") || (s.report_source === "manual" && s.report_date! >= day(0))) continue;
        try {
          const date = await nextReport(s.symbol, cfg.finnhub_key);
          if (date && date !== s.report_date) {
            await rest(`ma_stocks?id=eq.${s.id}`, { method: "PATCH", body: JSON.stringify({ report_date: date, report_source: "auto" }) });
            s.report_date = date; updated++;
          }
        } catch (e) { failed++; console.warn("rapport", s.symbol, (e as Error).message); }
      }
    }

    const due = stocks.filter((s) => s.report_date === day(1) && s.report_notified !== s.report_date);
    let sent = 0;
    if (due.length && cfg.vapid_public && cfg.vapid_private) {
      webpush.setVapidDetails(PUSH_SUBJECT, cfg.vapid_public, cfg.vapid_private);
      const subs = await rest("ma_stock_push?select=endpoint,p256dh,auth");
      for (const s of due) {
        let ok = false;
        for (const sub of subs) {
          try {
            await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              JSON.stringify({ title: `${s.name} rapporterar i morgon`, body: `Rapportdatum ${s.report_date}.`, url: "./#aktier" }));
            ok = true; sent++;
          } catch (e) { console.warn("push-fel", (e as { statusCode?: number }).statusCode || (e as Error).message); }
        }
        if (ok) await rest(`ma_stocks?id=eq.${s.id}`, { method: "PATCH", body: JSON.stringify({ report_notified: s.report_date }) });
      }
    }
    return Response.json({ ok: true, auto: !!cfg.finnhub_key, updated, failed, due: due.length, sent });
  } catch (e) {
    console.error("ma-reports", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
