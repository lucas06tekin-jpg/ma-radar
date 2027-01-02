// Dagens intervjufråga som webbpush. Startas av databasen (ma_iq_tick eller testknappen) med en hemlig header.
// Driftsatt som "ma-iq" (verify_jwt av, hemligheten kontrolleras nedan).
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const APP = "https://lucas06tekin-jpg.github.io/ma-radar/";
const rest = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  if (!res.ok) throw new Error(`Supabase ${path.slice(0, 40)}: ${res.status}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
};

type Q = { id: number; en: { q: string }; sv: { q: string } };
type Sub = { endpoint: string; p256dh: string; auth: string; lang: "en" | "sv"; missed: number[]; last_qid: number | null };

// oftast en fråga man har missat, annars en valfri; aldrig samma två gånger i rad
function pick(all: Q[], s: Sub) {
  const missed = new Set((s.missed || []).map(Number));
  const hard = all.filter((q) => missed.has(q.id) && q.id !== Number(s.last_qid));
  const from = hard.length && Math.random() < 0.7 ? hard : all.filter((q) => q.id !== Number(s.last_qid));
  return from[Math.floor(Math.random() * from.length)];
}

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,vapid_public,vapid_private"))[0];
    if (!cfg?.reminder_secret || req.headers.get("x-reminder-secret") !== cfg.reminder_secret) return new Response("forbidden", { status: 403 });
    const { endpoint } = await req.json().catch(() => ({}));
    const now = new Date();
    const today = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
    const hour = Number(now.toLocaleString("sv-SE", { timeZone: "Europe/Stockholm", hour: "2-digit", hourCycle: "h23" }));
    const filter = endpoint ? `endpoint=eq.${encodeURIComponent(endpoint)}` : `hour=eq.${hour}&or=(sent.is.null,sent.lt.${today})`;
    const subs: Sub[] = await rest(`ma_iq_push?select=endpoint,p256dh,auth,lang,missed,last_qid&${filter}&limit=500`);
    if (!subs.length) return Response.json({ ok: true, sent: 0 });

    const res = await fetch(APP + "iq.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`frågorna: ${res.status}`);
    const all: Q[] = await res.json();

    webpush.setVapidDetails(APP, cfg.vapid_public, cfg.vapid_private);
    let sent = 0;
    for (const s of subs) {
      const row = `ma_iq_push?endpoint=eq.${encodeURIComponent(s.endpoint)}`;
      const q = pick(all, s);
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: s.lang === "sv" ? "Dagens intervjufråga" : "Today's interview question", body: q[s.lang].q.slice(0, 160), url: `./?iq=${q.id}#intervju` }));
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) { await rest(row, { method: "DELETE" }); continue; }
        console.warn("push-fel", code || (e as Error).message);
      }
      // en testfråga räknas inte som dagens
      await rest(row, { method: "PATCH", body: JSON.stringify(endpoint ? { last_qid: q.id } : { last_qid: q.id, sent: today }) });
    }
    return Response.json({ ok: true, checked: subs.length, sent });
  } catch (e) {
    console.error("ma-iq", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
