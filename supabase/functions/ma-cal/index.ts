// Påminnelser för ansökningskalendern: en vecka och en dag före varje datum.
// Startas av pg_cron (ma_cal_tick) kl. 9. Driftsatt som "ma-cal" (verify_jwt av).
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const rest = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  if (!res.ok) throw new Error(`Supabase ${path.slice(0, 40)}: ${res.status}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
};
const day = (offset: number) => new Date(Date.now() + offset * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,vapid_public,vapid_private"))[0];
    if (!cfg?.reminder_secret || req.headers.get("x-reminder-secret") !== cfg.reminder_secret) return new Response("forbidden", { status: 403 });
    const today = day(0), tomorrow = day(1), week = day(7);
    const subs = await rest(`ma_cal_push?select=endpoint,p256dh,auth,items&or=(sent.is.null,sent.lt.${today})&limit=500`);
    webpush.setVapidDetails("https://lucas06tekin-jpg.github.io/ma-radar/", cfg.vapid_public, cfg.vapid_private);
    let sent = 0;
    for (const s of subs) {
      const row = `ma_cal_push?endpoint=eq.${encodeURIComponent(s.endpoint)}`;
      const due = (s.items as { title?: string; date?: string }[]).filter((i) => i.date === tomorrow || i.date === week);
      try {
        for (const i of due.slice(0, 5)) {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify({ title: i.date === tomorrow ? "I morgon" : "Om en vecka", body: String(i.title || "").slice(0, 120), url: "./#jobb" }));
          sent++;
        }
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) { await rest(row, { method: "DELETE" }); continue; }
        console.warn("push-fel", code || (e as Error).message);
      }
      await rest(row, { method: "PATCH", body: JSON.stringify({ sent: today }) });
    }
    return Response.json({ ok: true, checked: subs.length, sent });
  } catch (e) {
    console.error("ma-cal", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
