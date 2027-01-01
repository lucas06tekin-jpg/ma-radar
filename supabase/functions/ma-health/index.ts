// Driftkontroll: kollar att hämtningarna fortfarande fungerar och skickar en notis till appens ägare om något har slutat.
// Startas av pg_cron (ma_health_tick) kl. 8. Driftsatt som "ma-health" (verify_jwt av).
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const rest = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  if (!res.ok) throw new Error(`Supabase ${path.slice(0, 40)}: ${res.status}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
};
const fn = async (name: string, body: unknown) => {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  return { status: res.status, data: await res.json().catch(() => null) };
};

// Anrop mot de funktioner som appen använder direkt. Ett ja betyder att både funktionen och källan svarar.
const LIVE: [string, () => Promise<boolean>][] = [
  ["Aktiekurserna (Yahoo) svarar inte", async () => { const r = await fn("ma-quote", { action: "prices", symbols: ["VOLV-B.ST", "AMD"] }); return !!r.data?.prices?.["VOLV-B.ST"] && !!r.data?.prices?.AMD; }],
  ["Kursgraferna svarar inte", async () => { const r = await fn("ma-quote", { action: "chart", symbol: "VOLV-B.ST", range: "1mo" }); return r.data?.points?.length > 0; }],
  ["Portföljligan svarar inte", async () => (await fn("ma-league", { action: "mine" })).status === 403],
];

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,vapid_public,vapid_private"))[0];
    if (!cfg?.reminder_secret || req.headers.get("x-reminder-secret") !== cfg.reminder_secret) return new Response("forbidden", { status: 403 });
    const body = await req.json().catch(() => ({}));
    webpush.setVapidDetails("https://lucas06tekin-jpg.github.io/ma-radar/", cfg.vapid_public, cfg.vapid_private);
    const send = async (subs: { endpoint: string; p256dh: string; auth: string }[], title: string, text: string) => {
      let sent = 0;
      for (const s of subs) {
        try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title, body: text.slice(0, 180), url: "./" })); sent++; }
        catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) await rest(`ma_health_push?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: "DELETE" });
          else console.warn("push-fel", code || (e as Error).message);
        }
      }
      return sent;
    };
    if (typeof body.test === "string") {
      const subs = await rest(`ma_health_push?endpoint=eq.${encodeURIComponent(body.test)}&select=*`);
      return Response.json({ ok: true, sent: await send(subs, "Driftvarningar är på", "Du får en notis kl. 8 om något i appen har slutat fungera.") });
    }

    const problems: string[] = await rest("rpc/ma_health_checks", { method: "POST", body: "{}" });
    for (const [message, check] of LIVE) {
      let ok = await check().catch(() => false);
      if (!ok) { await new Promise((r) => setTimeout(r, 5000)); ok = await check().catch(() => false); } // ett tillfälligt fel räknas inte
      if (!ok) problems.push(message);
    }
    if (body.dry) return Response.json({ ok: true, problems });
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
    await rest("ma_health?id=eq.1", { method: "PATCH", body: JSON.stringify({ at: new Date().toISOString(), problems }) });
    const sent = problems.length
      ? await send(await rest("ma_health_push?select=*"), problems.length === 1 ? "Något har slutat fungera" : `${problems.length} fel i appen`, problems.join(". "))
      : 0;
    if (sent) await rest("ma_health?id=eq.1", { method: "PATCH", body: JSON.stringify({ sent: today }) });
    return Response.json({ ok: true, problems, sent });
  } catch (e) {
    console.error("ma-health", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
