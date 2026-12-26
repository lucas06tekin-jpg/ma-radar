// Daglig uppdatering per aktie: kurs, dagens förändring och vad som hänt senaste dygnet, sparad i ma_stock_digest och skickad som notis.
// Startas av pg_cron (ma_digest_tick) när det valda klockslaget har passerat. Driftsatt som "ma-digest" (verify_jwt av).
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") || "gemini-3.5-flash-lite";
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

type Stock = { id: number; name: string; symbol: string | null; daily: boolean };

async function quote(symbol: string) {
  try {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`, { headers: { "user-agent": "Mozilla/5.0 (compatible; DinFinansApp/1.0)" }, signal: AbortSignal.timeout(8000) });
    const m = (await r.json()).chart.result[0].meta;
    const price: number = m.regularMarketPrice, prev = m.chartPreviousClose ?? m.previousClose;
    const date = new Date(m.regularMarketTime * 1000).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
    return { price, change: prev ? ((price - prev) / prev) * 100 : null, currency: String(m.currency || ""), date };
  } catch (e) { console.warn("kurs", symbol, (e as Error).message); return null; }
}

async function write(name: string, priceLine: string, heads: string[], key: string): Promise<string> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: `Du skriver en kort daglig uppdatering på svenska till en person som äger aktier i bolaget. 2-4 meningar (högst 450 tecken) om det viktigaste i rubrikerna. Utgå ENDAST från rubrikerna och kursraden. Hitta aldrig på siffror eller orsaker: påstå inte att en nyhet förklarar kursrörelsen om det inte står. Ge inga köp- eller säljråd. Hoppa över rubriker som inte spelar roll för en aktieägare.` }] },
      contents: [{ role: "user", parts: [{ text: `Bolag: ${name}\nKurs: ${priceLine}\nRubriker senaste dygnet:\n${heads.map((h) => "- " + h).join("\n")}` }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 1024 },
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  const text = j.candidates?.[0]?.content?.parts?.map((p: { text: string }) => p.text).join("").trim();
  if (!text) throw new Error("Gemini: tomt svar");
  return text.slice(0, 700);
}

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,vapid_public,vapid_private,gemini_key"))[0];
    if (!cfg?.reminder_secret || req.headers.get("x-reminder-secret") !== cfg.reminder_secret) return new Response("forbidden", { status: 403 });
    const dry = !!((await req.json().catch(() => ({}))) as { dry?: boolean }).dry; // provkörning: inget sparas eller skickas
    const geminiKey = cfg.gemini_key || Deno.env.get("GEMINI_API_KEY");
    if (!geminiKey) return Response.json({ ok: false, error: "no_key" });

    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
    const stocks: Stock[] = await rest(`ma_stocks?select=id,name,symbol,daily${dry ? "" : "&daily=is.true"}`);
    const have = new Set((await rest(`ma_stock_digest?day=eq.${today}&select=stock_id`)).map((r: { stock_id: number }) => r.stock_id));
    const made: { stock: Stock; priceLine: string; text: string }[] = [];
    for (const s of stocks.filter((x) => dry || !have.has(x.id))) {
      try {
        const q = s.symbol ? await quote(s.symbol) : null;
        const num = (v: number) => v.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const priceLine = !q ? "" : `${num(q.price)} ${q.currency}${q.change == null ? "" : ` (${q.change > 0 ? "+" : ""}${num(q.change)} %)`}${q.date === today ? "" : `, senaste handelsdag ${q.date}`}`;
        const since = new Date(Date.now() - 24 * 3600e3).toISOString();
        const heads = (await rest(`ma_stock_news?stock_id=eq.${s.id}&relevant=is.true&published=gte.${since}&select=title&order=published.desc&limit=20`)).map((r: { title: string }) => r.title);
        const text = heads.length ? await write(s.name, priceLine || "okänd", heads, geminiKey) : "Inga nya nyheter det senaste dygnet.";
        made.push({ stock: s, priceLine, text });
        if (!dry) await rest("ma_stock_digest?on_conflict=stock_id,day", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify({ stock_id: s.id, day: today, price_line: priceLine, summary: text }) });
      } catch (e) { console.warn("digest-fel", s.name, (e as Error).message); } // prövas igen vid nästa körning
    }
    if (dry) return Response.json({ ok: true, dry: true, digest: made.map((m) => ({ name: m.stock.name, price: m.priceLine, text: m.text })) });

    let sent = 0;
    if (made.length && cfg.vapid_public && cfg.vapid_private) {
      webpush.setVapidDetails(PUSH_SUBJECT, cfg.vapid_public, cfg.vapid_private);
      for (const sub of await rest("ma_stock_push?select=endpoint,p256dh,auth")) {
        for (const m of made) {
          try {
            await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              JSON.stringify({ title: `${m.stock.name}${m.priceLine ? " · " + m.priceLine.split(", senaste")[0] : ""}`, body: m.text, url: "./#aktier" }));
            sent++;
          } catch (e) { console.warn("push-fel", (e as { statusCode?: number }).statusCode || (e as Error).message); }
        }
      }
    }
    return Response.json({ ok: true, made: made.length, sent });
  } catch (e) {
    console.error("ma-digest", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
