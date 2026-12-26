// Rapportdatum för alla bolag i OMXS30 och S&P 500. Bolagslistorna läses från Wikipedia en gång i månaden,
// datumen från Avanzas öppna (inofficiella) aktiedata i små omgångar. Startas av pg_cron (ma_index_tick).
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const UA = "DinFinansApp/1.0";
const BATCH = 40;

const rest = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`Supabase ${path.slice(0, 40)}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
};
const day = (offset: number) => new Date(Date.now() + offset * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });

type Row = { index_name: string; symbol: string; name: string };
type Due = Row & { orderbook_id: string | null; report_date: string | null };

const wikitext = async (lang: string, page: string): Promise<string> => {
  const res = await fetch(`https://${lang}.wikipedia.org/w/api.php?action=parse&page=${page}&prop=wikitext&format=json&formatversion=2&redirects=1`, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000) });
  return (await res.json()).parse.wikitext;
};
const plain = (s: string) => s.replace(/<ref[\s\S]*?(\/>|<\/ref>)/g, "").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/\{\{[^}]*\}\}/g, "").trim();

async function lists(): Promise<Row[]> {
  const out: Row[] = [];
  // OMXS30: tabellen "Aktie || Kortnamn || Sektor"
  const om = await wikitext("sv", "OMXS30");
  const omTable = om.slice(om.indexOf("Kortnamn"));
  for (const line of omTable.slice(0, omTable.indexOf("\n|}")).split("\n")) {
    const cells = plain(line.replace(/^\|\s*/, "")).split("||").map((c) => c.trim());
    if (line.startsWith("|") && cells.length >= 3 && /^[A-ZÅÄÖ0-9 ]{2,12}$/.test(cells[1])) out.push({ index_name: "OMXS30", symbol: cells[1].replace(/ /g, "-") + ".ST", name: cells[0] });
  }
  // S&P 500: första tabellen, en rad per bolag med symbolmall och bolagsnamn
  const sp = await wikitext("en", "List_of_S%26P_500_companies");
  const spTable = sp.slice(sp.indexOf('id="constituents"'));
  for (const row of spTable.slice(0, spTable.indexOf("\n|}")).split("\n|-").slice(1)) {
    const sym = row.match(/\{\{\s*[A-Za-z ]*Symbol\s*\|\s*([A-Z0-9.\-]+)/)?.[1];
    if (!sym) continue;
    const name = row.slice(row.indexOf(sym)).match(/\|\|\s*(.+)/)?.[1];
    out.push({ index_name: "S&P 500", symbol: sym.replace(".", "-"), name: plain((name || sym).split("||")[0]) || sym });
  }
  return out;
}

// Avanza skriver "Volvo B (VOLV B)" men bara "SAAB B" när namn och förkortning är samma
const isTicker = (title: string, ticker: string) => title === ticker || title.endsWith(`(${ticker})`);
const avanza = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`https://www.avanza.se/_api/${path}`, { ...init, headers: { "user-agent": UA, "Content-Type": "application/json" }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Avanza ${res.status}`);
  return res.json();
};

async function findId(symbol: string): Promise<string | null> {
  const country = symbol.endsWith(".ST") ? "SE" : "US";
  const base = symbol.replace(/\.ST$/, "");
  for (const ticker of [...new Set([base.replace(/-/g, " "), base.replace(/-/g, ".")])]) {
    const found = await avanza("search/filtered-search", { method: "POST", body: JSON.stringify({ query: ticker, pagination: { from: 0, size: 20 } }) });
    // deno-lint-ignore no-explicit-any
    const hit = ((found.hits || []) as any[]).find((h) => h.type === "STOCK" && h.flagCode === country && isTicker(String(h.title).toUpperCase(), ticker));
    if (hit) return String(hit.orderBookId);
  }
  return null;
}

Deno.serve(async (req) => {
  try {
    const cfg = (await rest("ma_config?id=eq.1&select=reminder_secret,index_list_date"))[0];
    if (!cfg?.reminder_secret || req.headers.get("x-reminder-secret") !== cfg.reminder_secret) return new Response("forbidden", { status: 403 });

    let listed = 0;
    if (!cfg.index_list_date || cfg.index_list_date <= day(-30)) {
      const rows = await lists();
      const count = (n: string) => rows.filter((r) => r.index_name === n).length;
      // skriv bara över om båda listorna ser rimliga ut
      if (count("OMXS30") >= 28 && count("OMXS30") <= 32 && count("S&P 500") >= 480) {
        await rest("ma_index_stocks?on_conflict=index_name,symbol", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(rows) });
        for (const n of ["OMXS30", "S&P 500"]) {
          const keep = rows.filter((r) => r.index_name === n).map((r) => `"${r.symbol}"`).join(",");
          await rest(`ma_index_stocks?index_name=eq.${encodeURIComponent(n)}&symbol=not.in.(${encodeURIComponent(keep)})`, { method: "DELETE" });
        }
        await rest("ma_config?id=eq.1", { method: "PATCH", body: JSON.stringify({ index_list_date: day(0) }) });
        listed = rows.length;
      } else console.warn("listorna ser fel ut", count("OMXS30"), count("S&P 500"));
    }

    const due: Due[] = await rest(`ma_index_stocks?select=index_name,symbol,name,orderbook_id,report_date&or=(checked.is.null,checked.lte.${day(-7)},and(checked.lt.${day(0)},report_date.lt.${day(0)}))&order=checked.asc.nullsfirst,index_name,symbol&limit=${BATCH}`);
    let found = 0, missing = 0;
    for (const s of due) {
      try {
        const id = s.orderbook_id || await findId(s.symbol);
        const next = id ? (await avanza(`stock-guide/${id}/details`)).keyIndicators?.nextReport : null;
        const upcoming = next?.date && next.date >= day(0);
        upcoming ? found++ : missing++;
        await rest(`ma_index_stocks?index_name=eq.${encodeURIComponent(s.index_name)}&symbol=eq.${encodeURIComponent(s.symbol)}`, { method: "PATCH", body: JSON.stringify({ orderbook_id: id, report_date: upcoming ? next.date : null, confirmed: upcoming ? !!next.isConfirmed : null, checked: day(0) }) });
      } catch (e) {
        console.warn("index", s.symbol, (e as Error).message);
        if (/Avanza (403|429)/.test((e as Error).message)) break; // säger Avanza ifrån så slutar vi för den här gången
      }
    }
    return Response.json({ ok: true, job: "index", listed, found, missing });
  } catch (e) {
    console.error("ma-index", (e as Error).message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
});
