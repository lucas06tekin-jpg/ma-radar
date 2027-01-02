// Svitpåminnelse: en notis kl. 19 till den som har minst två dagar i rad och inte har övat i dag.
// Startas av pg_cron (ma_streak_tick). Driftsatt som "ma-streak" (verify_jwt av).
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const rest = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  if (!res.ok) throw new Error(`Supabase ${path.slice(0, 40)}: ${res.status}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
};
const day = (ms: number) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,vapid_public,vapid_private"))[0];
    if (!cfg?.reminder_secret || req.headers.get("x-reminder-secret") !== cfg.reminder_secret) return new Response("forbidden", { status: 403 });
    const today = day(Date.now()), yesterday = day(Date.now() - 864e5);
    const streaks: { user_id: string; streak_n: number }[] = await rest(`ma_progress?select=user_id,streak_n&streak_last=eq.${yesterday}&streak_n=gte.2&limit=1000`);
    const days = new Map(streaks.map((s) => [s.user_id, s.streak_n]));
    const subs = await rest(`ma_streak_push?select=endpoint,user_id,p256dh,auth&or=(sent.is.null,sent.lt.${today})&limit=1000`);
    // provkörning: räkna mottagare utan att skicka något
    // deno-lint-ignore no-explicit-any
    const due = (subs as any[]).filter((s) => days.has(s.user_id));
    if ((await req.json().catch(() => ({}))).dry) return Response.json({ ok: true, due: due.length });

    webpush.setVapidDetails("https://lucas06tekin-jpg.github.io/ma-radar/", cfg.vapid_public, cfg.vapid_private);
    let sent = 0;
    for (const s of due) {
      const row = `ma_streak_push?endpoint=eq.${encodeURIComponent(s.endpoint)}`;
      const note = { title: "🔥 Rädda din svit", body: `Du tappar din svit på ${days.get(s.user_id)} dagar om du inte svarar i dag.`, url: "./" };
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(note));
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) { await rest(row, { method: "DELETE" }); continue; }
        console.warn("push-fel", code || (e as Error).message);
      }
      await rest(row, { method: "PATCH", body: JSON.stringify({ sent: today }) });
    }
    return Response.json({ ok: true, sent });
  } catch (e) {
    console.error("ma-streak", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
