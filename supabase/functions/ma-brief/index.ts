// Morgonbrief: en kort notis vardagar kl. 8 med senaste börsläget, dagens rapporter och dagens X-dagar.
// Startas av pg_cron (ma_brief_tick). Driftsatt som "ma-brief" (verify_jwt av).
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const rest = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  if (!res.ok) throw new Error(`Supabase ${path.slice(0, 40)}: ${res.status}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
};
const num = (v: number, d = 2) => v.toLocaleString("sv-SE", { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (v: number) => `${v > 0 ? "+" : ""}${num(v)} %`;
const list = (names: string[]) => names.slice(0, 6).join(", ") + (names.length > 6 ? ` och ${names.length - 6} till` : "");

async function compose(today: string) {
  const market = await (await fetch(`${SUPABASE_URL}/functions/v1/ma-market`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", signal: AbortSignal.timeout(40000) })).json();
  if (!market.ok) throw new Error("börsen svarar inte");
  // deno-lint-ignore no-explicit-any
  const items = (market.tiles as any[]).flatMap((g) => g.items);
  const get = (name: string) => items.find((i) => i.name === name);
  const move = (name: string) => { const i = get(name); return i?.change == null ? null : `${name} ${signed(i.change)}`; };
  const usd = get("USD/SEK");
  const reports: { name: string }[] = await rest(`ma_index_stocks?select=name&report_date=eq.${today}&order=name&limit=100`);
  // deno-lint-ignore no-explicit-any
  const divs = ((market.dividends || []) as any[]).filter((d) => d.date === today);
  const lines = [
    [move("OMXS30"), move("S&P 500"), move("Nasdaq"), usd ? `USD/SEK ${num(usd.price)}` : null].filter(Boolean).join(" · "),
    reports.length ? `Rapporter i dag: ${list([...new Set(reports.map((r) => r.name))])}` : null,
    divs.length ? `X-dag i dag: ${list(divs.map((d) => d.name))}` : null,
  ].filter(Boolean);
  return { title: "Morgonbrief", body: lines.join("\n"), url: "./#bors" };
}

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,vapid_public,vapid_private"))[0];
    if (!cfg?.reminder_secret || req.headers.get("x-reminder-secret") !== cfg.reminder_secret) return new Response("forbidden", { status: 403 });
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
    const note = await compose(today);
    // provkörning: visa texten utan att skicka något
    if ((await req.json().catch(() => ({}))).dry) return Response.json({ ok: true, note });

    const subs = await rest(`ma_brief_push?select=endpoint,p256dh,auth&or=(sent.is.null,sent.lt.${today})&limit=200`);
    webpush.setVapidDetails("https://lucas06tekin-jpg.github.io/ma-radar/", cfg.vapid_public, cfg.vapid_private);
    let sent = 0;
    for (const s of subs) {
      const row = `ma_brief_push?endpoint=eq.${encodeURIComponent(s.endpoint)}`;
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
    console.error("ma-brief", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
