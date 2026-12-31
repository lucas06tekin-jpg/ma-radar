// Aktiebevakning: hämtar nyheter om bolagen i ma_stocks, låter Gemini sålla och sammanfatta på svenska och skickar push.
// Körs var 15:e minut av pg_cron (ma_stocks_tick), och direkt när en aktie läggs till.
// Driftsatt i Supabase som funktionen "ma-stocks" (verify_jwt av, hemligheten kontrolleras nedan).
import webpush from "npm:web-push@3.6.7";
import { XMLParser } from "npm:fast-xml-parser@4.5.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") || "gemini-3.5-flash-lite";
const PUSH_SUBJECT = "https://lucas06tekin-jpg.github.io/ma-radar/";
const UA = "Mozilla/5.0 (compatible; DinFinansApp/1.0)";
const PER_STOCK = 10;  // högst så många nya rubriker per aktie och körning
const BATCH = 40;      // högst så många till Gemini per körning

const rest = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`Supabase ${path.slice(0, 40)}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
};

type Stock = { id: number; name: string; fetched_at: string | null };
type Item = { stock_id: number; key: string; url: string; title: string; source: string; published: string; summary_sv: string | null; relevant: boolean };

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text", processEntities: true });
const arr = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const decode = (s: string) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
const strip = (s: unknown) => decode(String(s ?? "")).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const keyOf = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").slice(0, 70);

async function fetchFeed(url: string, stock: Stock): Promise<Item[]> {
  const google = url.startsWith("https://news.google.com/");
  try {
    const res = await fetch(url, { headers: { "user-agent": UA, cookie: "CONSENT=YES+cb; SOCS=CAI" }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) { console.warn("feed", res.status); return []; }
    const doc = xml.parse(await res.text());
    // deno-lint-ignore no-explicit-any
    return arr<any>(doc?.rss?.channel?.item).slice(0, 20).flatMap((it) => {
      let title = strip(it.title);
      let source = strip(it["News:Source"]);
      if (google) { const m = title.match(/^(.*)\s-\s([^-]{2,40})$/); if (m) { title = m[1].trim(); source = m[2].trim(); } }
      let link = String(it.link || "");
      try { const u = new URL(link); if (u.hostname.endsWith("bing.com")) link = u.searchParams.get("url") || link; } catch { return []; }
      const d = new Date(it.pubDate || Date.now());
      if (!title || !/^https?:\/\//.test(link) || isNaN(+d) || Date.now() - +d > 7 * 864e5) return [];
      return [{ stock_id: stock.id, key: keyOf(title), url: link, title: title.slice(0, 300), source: source.slice(0, 60), published: d.toISOString(), summary_sv: null, relevant: true }];
    });
  } catch (e) { console.warn("feed-fel", (e as Error).message); return []; }
}

const feedsFor = (name: string) => {
  const q = encodeURIComponent(`"${name.replace(/"/g, "")}"`);
  return [
    `https://news.google.com/rss/search?q=${q}+when:7d&hl=sv&gl=SE&ceid=SE:sv`,
    `https://news.google.com/rss/search?q=${q}+stock+when:7d&hl=en-US&gl=US&ceid=US:en`,
    `https://www.bing.com/news/search?q=${q}&format=rss&setlang=sv-SE&cc=SE`,
  ];
};

async function summarize(items: Item[], names: Map<number, string>, key: string) {
  const prompt = items.map((it, i) => `[${i}] Bolag: ${names.get(it.stock_id)} | Källa: ${it.source} | Rubrik: ${it.title}`).join("\n");
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: `Du bevakar aktier åt en svensk finansapp. Varje rad har ett bevakat bolag och en nyhetsrubrik.
- relevant: true för alla nyheter om bolaget, dess aktie, produkter, affärer eller människor. false bara om namnet syftar på något annat än bolaget eller om det är ren annonsering.
- summary_sv: en mening på svenska (högst 200 tecken) om vad som hänt. Utgå ENDAST från rubriken och hitta aldrig på siffror eller detaljer.` }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 8192,
        responseSchema: { type: "ARRAY", items: { type: "OBJECT", properties: { i: { type: "INTEGER" }, relevant: { type: "BOOLEAN" }, summary_sv: { type: "STRING" } }, required: ["i", "relevant", "summary_sv"] } },
      },
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  for (const r of JSON.parse(j.candidates?.[0]?.content?.parts?.map((p: { text: string }) => p.text).join("") || "[]")) {
    const it = items[r.i];
    if (!it) continue;
    it.relevant = r.relevant !== false;
    it.summary_sv = String(r.summary_sv || "").slice(0, 300) || null;
  }
}

// En telefon med konto får notiser om kontots aktier, en utan konto om de gamla lösenordsaktierna
async function audience() {
  const legacy = new Set<number>((await rest("ma_stocks?legacy=is.true&select=id")).map((r: { id: number }) => r.id));
  const links: { user_id: string; stock_id: number }[] = await rest("ma_user_stocks?select=user_id,stock_id&limit=10000");
  const mine = new Set(links.map((l) => l.user_id + ":" + l.stock_id));
  return (user: string | null, stock: number) => (user ? mine.has(user + ":" + stock) : legacy.has(stock));
}

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,vapid_public,vapid_private,gemini_key"))[0];
    if (!cfg?.reminder_secret || req.headers.get("x-reminder-secret") !== cfg.reminder_secret) return new Response("forbidden", { status: 403 });
    const geminiKey = cfg.gemini_key || Deno.env.get("GEMINI_API_KEY");
    if (!geminiKey) return Response.json({ ok: false, error: "no_key" });

    // Nya aktier först, därefter de som väntat längst
    const stocks: Stock[] = await rest("ma_stocks?select=id,name,fetched_at&order=fetched_at.asc.nullsfirst&limit=15");
    const batch: Item[] = [];
    const done: Stock[] = [];
    for (const s of stocks) {
      if (batch.length >= BATCH) break;
      const known = new Set((await rest(`ma_stock_news?stock_id=eq.${s.id}&select=key&limit=1000`)).map((r: { key: string }) => r.key));
      const found = (await Promise.all(feedsFor(s.name).map((u) => fetchFeed(u, s)))).flat().sort((a, b) => b.published.localeCompare(a.published));
      const fresh: Item[] = [];
      for (const it of found) if (it.key && !known.has(it.key) && fresh.length < PER_STOCK) { known.add(it.key); fresh.push(it); }
      batch.push(...fresh);
      done.push(s);
    }

    let inserted: Item[] = [];
    if (batch.length) {
      await summarize(batch, new Map(stocks.map((s) => [s.id, s.name])), geminiKey); // vid fel sparas inget, så nästa körning försöker igen
      inserted = await rest("ma_stock_news?on_conflict=stock_id,key", {
        method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" }, body: JSON.stringify(batch),
      });
    }
    if (done.length) await rest(`ma_stocks?id=in.(${done.map((s) => s.id).join(",")})`, { method: "PATCH", body: JSON.stringify({ fetched_at: new Date().toISOString() }) });

    // En notis per aktie, bara för färska nyheter och inte vid första hämtningen
    let sent = 0;
    const msgs = done.filter((s) => s.fetched_at).flatMap((s) => {
      const n = inserted.filter((i) => i.stock_id === s.id && i.relevant && Date.now() - Date.parse(i.published) < 12 * 3600e3);
      return n.length ? [{ stock: s.id, title: `${s.name}${n.length > 1 ? ` · ${n.length} nyheter` : ""}`, body: n[0].summary_sv || n[0].title, url: "./#aktier" }] : [];
    });
    if (msgs.length && cfg.vapid_public && cfg.vapid_private) {
      webpush.setVapidDetails(PUSH_SUBJECT, cfg.vapid_public, cfg.vapid_private);
      const wants = await audience();
      for (const sub of await rest("ma_stock_push?select=endpoint,p256dh,auth,user_id")) {
        for (const { stock, ...m } of msgs.filter((x) => wants(sub.user_id, x.stock))) {
          try {
            await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(m));
            sent++;
          } catch (e) {
            const st = (e as { statusCode?: number }).statusCode;
            if (st === 404 || st === 410) { await rest(`ma_stock_push?endpoint=eq.${encodeURIComponent(sub.endpoint)}`, { method: "DELETE" }); break; }
            console.warn("push-fel", st || (e as Error).message);
          }
        }
      }
    }
    return Response.json({ ok: true, stocks: done.length, fresh: batch.length, relevant: inserted.filter((i) => i.relevant).length, sent });
  } catch (e) {
    console.error("ma-stocks", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
