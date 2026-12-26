// Affärsbevakningen: hämtar M&A-nyheter, läser artikeln, analyserar med Gemini, sparar i ma_deals och skickar push.
// Körs var 15:e minut av pg_cron (ma_deals_tick). Ersätter GitHub Actions-flödet (scripts/poll.js).
// Driftsatt i Supabase som funktionen "ma-deals" (verify_jwt av, hemligheten kontrolleras nedan).
import webpush from "npm:web-push@3.6.7";
import { XMLParser } from "npm:fast-xml-parser@4.5.0";
import { parseHTML } from "npm:linkedom@0.18.5";
import { Readability } from "npm:@mozilla/readability@0.6.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") || "gemini-3.5-flash-lite";
const PUSH_SUBJECT = "https://lucas06tekin-jpg.github.io/ma-radar/"; // kontaktuppgift som notisstandarden (VAPID) kräver
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const MAX_PER_RUN = 6; // få per körning: funktionen har en snäv CPU-gräns, och den körs ofta

const CONSENT = "CONSENT=YES+cb; SOCS=CAI"; // hoppar över Googles EU-samtyckessida
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rest = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`Supabase ${path.slice(0, 40)}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
};
const inList = (xs: string[]) => encodeURIComponent(xs.map((x) => `"${x.replace(/["\\]/g, "")}"`).join(","));

// ---------- källor ----------
const gn = (q: string) => `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:1d")}&hl=en-US&gl=US&ceid=US:en`;
const gnSv = (q: string) => `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:1d")}&hl=sv&gl=SE&ceid=SE:sv`;
// Bing och pressmeddelandetjänsterna ger direktlänkar, så hela artikeln kan läsas. Google News ger bredare täckning men
// bara rubriker: Google spärrar (429) Supabases adresser när länken ska översättas till artikelns adress.
const bing = (q: string, sv = false) => `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss${sv ? "&setlang=sv-SE&cc=SE" : ""}`;
const FEEDS = [
  bing("merger acquisition"),
  bing("agrees to buy billion"),
  bing("takeover bid"),
  bing("private equity take-private"),
  bing("förvärvar bolag", true),
  bing("uppköp bud miljarder", true),
  "https://www.prnewswire.com/rss/financial-services-latest-news/acquisitions-mergers-and-takeovers-list.rss",
  "https://www.globenewswire.com/RssFeed/subjectcode/27-Mergers%20And%20Acquisitions/feedTitle/GlobeNewswire%20-%20Mergers%20And%20Acquisitions",
  gn('"to acquire" OR "agrees to buy" OR "takeover" billion'),
  gn('merger announced OR "definitive agreement" acquisition'),
  gn("Reuters mergers acquisitions"),
  gn("Swedish company acquires OR bid OR takeover Stockholm"),
  gnSv('förvärvar OR köper OR uppköp OR "bud på" bolag miljarder'),
  gnSv('budpliktsbud OR "offentligt erbjudande" OR "lägger bud" OR fusion'),
  gnSv("säljer OR avyttrar affärsområde OR dotterbolag miljarder"),
];
const KEYWORDS = /acqui|merger|merge|takeover|buyout|\bbuys?\b|to buy|bid for|tender offer|take-private|förvärv|uppköp|köper|köpt|\bbud\b|budplikt|erbjudande|fusion|övertag|säljer|avyttr|sålt/i;

type Item = { title: string; source: string; link: string; snippet: string; date: string };
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text", processEntities: true });
const arr = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const strip = (s: unknown) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

const isGoogle = (link: string) => link.startsWith("https://news.google.com/");
// Bings länk går via en omdirigering där artikelns adress ligger i parametern "url"
const directLink = (link: string) => {
  try { const u = new URL(link); return u.hostname.endsWith("bing.com") ? u.searchParams.get("url") || link : link; } catch { return link; }
};

async function fetchFeed(url: string): Promise<Item[]> {
  const google = isGoogle(url);
  try {
    const res = await fetch(url, { headers: { "user-agent": UA, cookie: "CONSENT=YES+cb; SOCS=CAI" }, signal: AbortSignal.timeout(12000) });
    if (!res.ok) { console.warn("feed", res.status, url.slice(8, 40)); return []; }
    const doc = xml.parse(await res.text());
    const fallback = url.includes("prnewswire") ? "PR Newswire" : url.includes("globenewswire") ? "GlobeNewswire" : "";
    // deno-lint-ignore no-explicit-any
    return arr<any>(doc?.rss?.channel?.item).slice(0, 25).map((it) => {
      const parts = strip(it.title).split(" - ");
      const source = google && parts.length > 1 ? parts.pop()! : strip(it["News:Source"]) || fallback;
      const d = new Date(it.pubDate || Date.now());
      return { title: parts.join(" - "), source, link: directLink(String(it.link)), snippet: strip(it.description).slice(0, 300), date: (isNaN(+d) ? new Date() : d).toISOString() };
    }).filter((i) => Date.now() - Date.parse(i.date) < 48 * 3600e3);
  } catch (e) { console.warn("feed-fel", (e as Error).message); return []; }
}

// ---------- hela artikeln ----------
// Null vid Google News-länk, betalvägg, JS-sida eller fel: då analyseras bara rubrik och ingress.
async function readArticle(url: string): Promise<{ text: string; url: string } | null> {
  try {
    if (isGoogle(url) || !/^https?:\/\//.test(url)) return null;
    const res = await fetch(url, { headers: { "user-agent": UA, "accept-language": "sv,en;q=0.8" }, redirect: "follow", signal: AbortSignal.timeout(12000) });
    if (!res.ok || !/html/i.test(res.headers.get("content-type") || "")) return null;
    const html = (await res.text()).replace(/<(script|style|svg|noscript)\b[\s\S]*?<\/\1>/gi, "").slice(0, 400_000);
    const { document } = parseHTML(html);
    const art = new Readability(document).parse();
    const text = (art?.textContent || "").replace(/\s+/g, " ").trim();
    return text.length < 600 ? null : { text: text.slice(0, 8000), url: res.url };
  } catch { return null; }
}

// ---------- Gemini ----------
const SYSTEM = `Du är en senior M&A-analytiker. Du får en nyhetsrubrik och ingress, och ibland hela artikeltexten. Avgör om det handlar om en NY, konkret M&A-affär (förvärv, fusion, uppköpsbud, buyout).
Regler:
- is_deal=false för analyser, åsiktstexter, gamla affärer eller icke-M&A.
- value_usd_bn: affärsvärde i miljarder USD, endast om det står i texten (eller är en tydlig omräkning av ett angivet belopp), annars null.
- value_text: värdet exakt i originalvalutan som det står i texten (t.ex. "4,5 mdkr" eller "£6,7 mdr"), annars null.
- swedish: true om köparen ELLER målbolaget är ett svenskt bolag (eller huvudsakligen svenskägt/noterat i Sverige).
- summary: 2-3 meningar på svenska (vad, pris, motiv).
- acquirer_reason / target_reason: 1 mening vardera på svenska. Bedöm om affären är bra eller dålig FÖR respektive bolag (pris/premie, strategisk logik, risk, skuldsättning).
- analysis: fördjupad analys på svenska, 5-8 meningar, endast om is_deal=true (annars tom sträng). Gå igenom det som står i texten: pris och ev. premie, finansiering, tidplan, villkor/godkännanden, strategiskt motiv och huvudsakliga risker. Finns bara rubrik och ingress, skriv kortare och säg uttryckligen vad som är okänt. Skriv aldrig uppgifter som inte stöds av texten.
- importance: heltal 1-5, där 5 är megaaffär med marknadspåverkan.
- acquirer / target: bolagets vanliga namn utan juridisk form. Om köparen inte nämns, sätt acquirer till null (skriv aldrig "okänd" eller "ospecificerad").
- Hitta aldrig på siffror som inte finns i texten. Detta är inte finansiell rådgivning.`;

const S = { type: "STRING" }, SN = { type: "STRING", nullable: true }, VERDICT = { type: "STRING", enum: ["good", "neutral", "bad"] };
const SCHEMA = {
  type: "OBJECT",
  properties: {
    is_deal: { type: "BOOLEAN" }, acquirer: SN, target: SN, value_usd_bn: { type: "NUMBER", nullable: true }, value_text: SN,
    swedish: { type: "BOOLEAN" }, sector: SN, status: { type: "STRING", enum: ["announced", "rumor", "completed", "rejected", "other"] },
    summary: S, analysis: S, acquirer_verdict: VERDICT, acquirer_reason: S, target_verdict: VERDICT, target_reason: S, importance: { type: "INTEGER" },
  },
  required: ["is_deal", "swedish", "status", "summary", "acquirer_verdict", "acquirer_reason", "target_verdict", "target_reason", "importance"],
};

// deno-lint-ignore no-explicit-any
type Deal = Record<string, any>;

async function analyze(it: Item, article: { text: string } | null, key: string): Promise<Deal> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: `Rubrik: ${it.title}\nKälla: ${it.source}\nIngress: ${it.snippet || "-"}${article ? `\n\nHela artikeltexten:\n${article.text}` : ""}` }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA, temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(40000),
    });
    if (res.status === 429 || res.status >= 500) { await sleep(8000); continue; }
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = await res.json();
    return JSON.parse(j.candidates?.[0]?.content?.parts?.map((p: { text: string }) => p.text).join("") || "");
  }
  throw new Error("Gemini: för många försök");
}

// ---------- dubblettkontroll ----------
const keyOf = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, "").slice(0, 60);
const STOP = new Set(["inc", "corp", "corporation", "co", "company", "ltd", "plc", "ab", "asa", "oyj", "group", "holding", "holdings", "the", "and", "of", "as", "sa", "nv", "ag", "gmbh", "llc", "lp", "publ"]);
const tokens = (n: unknown) => new Set(
  String(n || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter((t) => t && !STOP.has(t)),
);
const unknown = (n: unknown) => !n || tokens(n).size === 0 || /ospecificerad|okänd|unknown|undisclosed|unnamed/i.test(String(n));
// "Paramount" och "Paramount Skydance" räknas som samma bolag: alla ord i det kortare namnet finns i det längre.
const sameName = (x: unknown, y: unknown) => {
  const a = tokens(x), b = tokens(y);
  if (!a.size || !b.size) return false;
  const [s, l] = a.size <= b.size ? [a, b] : [b, a];
  return [...s].every((t) => l.has(t));
};
// Samma affär = samma målbolag och (samma köpare eller okänd köpare). Olika köpare = konkurrerande bud, behålls.
const isDup = (a: Deal, list: Deal[]) => list.some((d) => sameName(a.target, d.target) && (unknown(a.acquirer) || unknown(d.acquirer) || sameName(a.acquirer, d.acquirer)));

// ---------- push ----------
type Sub = { endpoint: string; p256dh: string; auth: string; min_importance: number };
async function pushAll(deal: Deal, subs: Sub[]) {
  const icon: Record<string, string> = { good: "🟢", neutral: "🟡", bad: "🔴" };
  const payload = JSON.stringify({
    title: `${deal.acquirer || "?"} → ${deal.target || "?"}${deal.value_text ? ` (${deal.value_text})` : deal.value_usd_bn ? ` ($${deal.value_usd_bn} mdr)` : ""}`,
    body: `${icon[deal.acquirer_verdict] || ""} Köpare  ${icon[deal.target_verdict] || ""} Mål\n${deal.summary}`,
    url: `./?deal=${deal.id}`,
  });
  const dead: string[] = [];
  await Promise.all(subs.map(async (s) => {
    if ((s.min_importance || 1) > deal.importance) return;
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
    } catch (e) {
      const st = (e as { statusCode?: number }).statusCode;
      if (st === 404 || st === 410) dead.push(s.endpoint);
      else console.warn("push-fel", st || (e as Error).message);
    }
  }));
  return dead;
}

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,vapid_public,vapid_private,gemini_key"))[0];
    if (!cfg?.reminder_secret || req.headers.get("x-reminder-secret") !== cfg.reminder_secret) return new Response("forbidden", { status: 403 });
    const dry = !!((await req.json().catch(() => ({}))) as { dry?: boolean }).dry;
    const geminiKey = cfg.gemini_key || Deno.env.get("GEMINI_API_KEY");
    if (!geminiKey && !dry) return Response.json({ ok: false, error: "no_key" }); // inget markeras som sett

    const items = (await Promise.all(FEEDS.map(fetchFeed))).flat();
    // Artiklar med direktlänk går först, och vinner över Google News-versionen av samma rubrik.
    items.sort((a, b) => Number(isGoogle(a.link)) - Number(isGoogle(b.link)));
    const byKey = new Map<string, Item>();
    for (const i of items) if (i.title && KEYWORDS.test(i.title) && !byKey.has(keyOf(i.title))) byKey.set(keyOf(i.title), i);

    if (dry) {
      const read = [];
      for (const it of [...byKey.values()].slice(0, MAX_PER_RUN)) read.push({ source: it.source, host: new URL(it.link).hostname, chars: (await readArticle(it.link))?.text.length || 0 });
      return Response.json({ ok: true, dry: true, has_key: !!geminiKey, items: items.length, candidates: byKey.size, direct: [...byKey.values()].filter((i) => !isGoogle(i.link)).length, read });
    }

    // Markera som sedda i omgångar tills vi har nog många nya, så att resten analyseras nästa körning.
    const allKeys = [...byKey.keys()];
    const fresh: string[] = [];
    for (let i = 0; i < allKeys.length && fresh.length < MAX_PER_RUN;) {
      const size = MAX_PER_RUN - fresh.length;
      const ins = await rest("ma_seen?on_conflict=key", {
        method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
        body: JSON.stringify(allKeys.slice(i, i + size).map((key) => ({ key }))),
      });
      fresh.push(...ins.map((r: { key: string }) => r.key));
      i += size;
    }
    if (!fresh.length) return Response.json({ ok: true, candidates: byKey.size, fresh: 0 });

    const firstRun = (await rest("ma_deals?select=id&limit=1")).length === 0;
    const recent: Deal[] = (await rest("ma_deals?select=data&order=created_at.desc&limit=150")).map((r: { data: Deal }) => r.data);
    const subs: Sub[] = firstRun ? [] : await rest("ma_subs?select=endpoint,p256dh,auth,min_importance");
    if (cfg.vapid_public && cfg.vapid_private) webpush.setVapidDetails(PUSH_SUBJECT, cfg.vapid_public, cfg.vapid_private);

    const dead: string[] = [];
    const retry: string[] = []; // misslyckade analyser avmarkeras så att de provas igen
    let added = 0;
    for (const k of fresh) {
      const it = byKey.get(k)!;
      try {
        const article = await readArticle(it.link);
        const a = await analyze(it, article, geminiKey);
        await sleep(4500); // håll oss under gratisgränsen för anrop/minut
        if (!a?.is_deal || a.status === "other" || isDup(a, recent)) continue;
        const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        const data = { id, ...a, link: article?.url || it.link, full_text: !!article, source: it.source, headline: it.title, date: it.date };
        const ins = await rest("ma_deals?on_conflict=dedupe_key", {
          method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
          body: JSON.stringify({ id, dedupe_key: `${a.acquirer}|${a.target}`.toLowerCase(), importance: a.importance || 1, data }),
        });
        if (!ins.length) continue;
        recent.unshift(data);
        added++;
        if (subs.length) dead.push(...(await pushAll(data, subs)));
      } catch (e) { console.warn("analysfel", (e as Error).message); retry.push(k); }
    }
    if (retry.length) await rest(`ma_seen?key=in.(${inList(retry)})`, { method: "DELETE" });
    if (dead.length) await rest(`ma_subs?endpoint=in.(${inList(dead)})`, { method: "DELETE" });
    return Response.json({ ok: true, candidates: byKey.size, fresh: fresh.length, added, failed: retry.length });
  } catch (e) {
    console.error("ma-deals", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
