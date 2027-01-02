// Portföljligan: alla får lika mycket låtsaspengar. En affär läggs som order och görs till första kursen som sätts EFTER ordern,
// så att varken fördröjda kurser eller en stängd börs går att utnyttja. Courtage dras på varje affär.
// Kräver inloggat konto. Driftsatt som funktionen "ma-league" (verify_jwt av).
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const UA = "Mozilla/5.0 (compatible; DinFinansApp/1.0)";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const FEE = 0.0025, MAX_PENDING = 10, EXPIRES = 7 * 86400000;
const START = 100000, MAX_LEAGUES = 3, MAX_MEMBERS = 30, MAX_HOLDINGS = 15;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const fail = (error: string, status = 400) => json({ ok: false, error }, status);
const rest = async (path: string, init: RequestInit = {}) => {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!r.ok) throw Object.assign(new Error(`db ${r.status} ${path.split("?")[0]}`), { status: r.status });
  const t = await r.text();
  return t ? JSON.parse(t) : null;
};
const returning = { Prefer: "return=representation" };

async function signedIn(token: unknown): Promise<string | null> {
  if (typeof token !== "string" || !token) return null;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
  return r.ok ? (await r.json()).id || null : null;
}

type Quote = { sek: number; name: string; type: string };
const cache = new Map<string, { at: number; value: Quote | null }>();
async function meta(symbol: string) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`yahoo ${r.status}`);
  return (await r.json()).chart.result[0].meta;
}
// kursen i kronor, sparad en minut
async function quote(symbol: string): Promise<Quote | null> {
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < 60000) return hit.value;
  let value: Quote | null = null;
  try {
    const m = await meta(symbol);
    const pence = m.currency === "GBp"; // London anger kursen i pence
    const currency = pence ? "GBP" : m.currency;
    const fx = currency === "SEK" ? 1 : (await meta(`${currency}SEK=X`)).regularMarketPrice;
    const sek = (pence ? m.regularMarketPrice / 100 : m.regularMarketPrice) * fx;
    // aktier vars snabbkurs står stilla går inte att handla, annars värderas de fel
    if (sek > 0 && Date.now() / 1000 - (m.regularMarketTime || 0) < 7 * 86400) value = { sek, name: String(m.longName || m.shortName || symbol).slice(0, 60), type: String(m.instrumentType || "") };
  } catch (e) { console.warn("kurs", symbol, (e as Error).message); }
  cache.set(symbol, { at: Date.now(), value });
  return value;
}

const round = (v: number) => Math.round(v * 100) / 100;

// Öppningskursen i den första femminutersstapeln som börjar efter ordern. Svaret blir detsamma oavsett när man frågar.
async function fillPrice(symbol: string, placed: number): Promise<number | null> {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1mo&interval=5m`, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`yahoo ${r.status}`);
  const d = (await r.json()).chart.result[0];
  const times: number[] = d.timestamp || [], open: (number | null)[] = d.indicators?.quote?.[0]?.open || [];
  const i = times.findIndex((t, n) => t * 1000 > placed && (open[n] ?? 0) > 0);
  if (i < 0) return null;
  const pence = d.meta.currency === "GBp";
  const currency = pence ? "GBP" : d.meta.currency;
  const fx = currency === "SEK" ? 1 : (await meta(`${currency}SEK=X`)).regularMarketPrice;
  return (pence ? open[i]! / 100 : open[i]!) * fx;
}

type Order = { id: number; league_id: number; user_id: string; symbol: string; name: string; shares: number; placed: string; status: string; price: number | null; fee: number | null; note: string | null };

// Gör affärerna för väntande ordrar. En order tas först i anspråk, så att den inte kan utföras två gånger.
async function settle(filter: string) {
  const orders: Order[] = await rest(`ma_league_order?status=eq.pending${filter}&select=*&order=placed&limit=100`);
  let done = 0;
  for (const o of orders) {
    const id = `ma_league_order?id=eq.${o.id}`;
    const end = (status: string, extra: Record<string, unknown> = {}) => rest(id, { method: "PATCH", body: JSON.stringify({ status, ...extra }) });
    let busy = false, traded: Record<string, unknown> | null = null;
    try {
      const placed = Date.parse(o.placed);
      const price = await fillPrice(o.symbol, placed);
      if (price == null) { if (Date.now() - placed > EXPIRES) await end("failed", { note: "Ingen kurs på sju dagar" }); continue; }
      const claimed = await rest(`${id}&status=eq.pending`, { method: "PATCH", headers: returning, body: JSON.stringify({ status: "busy" }) });
      if (!claimed.length) continue;
      busy = true;
      const row = `ma_league_member?league_id=eq.${o.league_id}&user_id=eq.${o.user_id}`;
      const [me]: Member[] = await rest(`${row}&select=*`);
      if (!me || !me.active) { await end("failed", { note: "Inte längre med" }); continue; }
      const holdings = { ...me.holdings }, have = holdings[o.symbol];
      const amount = round(price * o.shares), fee = round(Math.abs(amount) * FEE);
      if (o.shares > 0) {
        if (amount + fee > Number(me.cash)) { await end("failed", { note: "Pengarna räckte inte" }); continue; }
        if (!have && Object.keys(holdings).length >= MAX_HOLDINGS) { await end("failed", { note: "Högst 15 olika aktier" }); continue; }
        const n = (have?.shares || 0) + o.shares;
        holdings[o.symbol] = { name: o.name, shares: n, gav: ((have?.gav || 0) * (have?.shares || 0) + amount) / n };
      } else {
        if (!have || -o.shares > have.shares) { await end("failed", { note: "Aktierna fanns inte kvar" }); continue; }
        if (have.shares + o.shares === 0) delete holdings[o.symbol];
        else holdings[o.symbol] = { ...have, shares: have.shares + o.shares };
      }
      // versionen hindrar att två samtidiga affärer använder samma pengar
      const saved = await rest(`${row}&version=eq.${me.version}`, { method: "PATCH", headers: returning, body: JSON.stringify({ holdings, cash: round(Number(me.cash) - amount - fee), trades: me.trades + 1, version: me.version + 1 }) });
      if (saved.length) { traded = { price, fee }; await end("done", traded); done++; } else await end("pending");
    } catch (e) {
      console.warn("order", o.id, (e as Error).message);
      // en order får inte bli liggande som upptagen om något gick fel på vägen
      if (busy) await (traded ? end("done", traded) : end("pending")).catch(() => {});
    }
  }
  return done;
}

type Holding = { name: string; shares: number; gav: number };
type Member = { league_id: number; user_id: string; nick: string; cash: number; holdings: Record<string, Holding>; trades: number; version: number; active: boolean };

const cleanName = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);

async function mine(user: string) {
  const rows = await rest(`ma_league_member?user_id=eq.${user}&active=eq.true&select=nick,league:ma_league(id,name,code,owner,is_global)&order=joined`);
  // deno-lint-ignore no-explicit-any
  return (rows as any[]).map((r) => ({ id: r.league.id, name: r.league.name, code: r.league.code, owner: r.league.owner === user, global: r.league.is_global, nick: r.nick })).sort((a, b) => Number(b.global) - Number(a.global));
}

async function view(league: number, user: string) {
  await settle(`&league_id=eq.${league}`);
  const members: Member[] = await rest(`ma_league_member?league_id=eq.${league}&active=eq.true&select=*&limit=1000`);
  const me = members.find((m) => m.user_id === user);
  if (!me) return null; // bara medlemmar ser ligan
  const symbols = [...new Set(members.flatMap((m) => Object.keys(m.holdings)))];
  const prices: Record<string, number> = {};
  for (let i = 0; i < symbols.length; i += 10) {
    await Promise.all(symbols.slice(i, i + 10).map(async (s) => { const q = await quote(s); if (q) prices[s] = q.sek; }));
  }
  // saknas en kurs räknas aktien till inköpspriset
  const value = (m: Member) => Number(m.cash) + Object.entries(m.holdings).reduce((sum, [s, h]) => sum + h.shares * (prices[s] ?? h.gav), 0);
  // andras innehav lämnar aldrig servern, bara smeknamn och resultat
  const board = members.map((m) => ({ nick: m.nick, value: value(m), pct: ((value(m) - START) / START) * 100, trades: m.trades, me: m.user_id === user })).sort((a, b) => b.value - a.value);
  const holdings = Object.entries(me.holdings).map(([symbol, h]) => ({ symbol, ...h, price: prices[symbol] ?? null }));
  // stora ligor: de 50 bästa visas, och den egna raden om man ligger längre ner
  const ranked = board.map((m, i) => ({ ...m, rank: i + 1 }));
  const orders = await rest(`ma_league_order?league_id=eq.${league}&user_id=eq.${user}&select=id,symbol,name,shares,placed,status,price,fee,note&order=placed.desc&limit=15`);
  return { orders, fee: FEE, board: ranked.filter((m) => m.rank <= 50 || m.me), players: ranked.length, cash: Number(me.cash), holdings, start: START };
}

async function join(league: number, user: string, nick: string) {
  try {
    await rest("ma_league_member", { method: "POST", body: JSON.stringify({ league_id: league, user_id: user, nick, cash: START }) });
    return null;
  } catch (e) {
    if ((e as { status?: number }).status === 409) return "nick"; // smeknamnet är taget i den här ligan
    throw e;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    const body = await req.json();
    // Den schemalagda körningen (pg_cron, ma_league_tick) gör väntande affärer även när ingen har appen öppen.
    if (body.action === "settle") {
      const given = req.headers.get("x-reminder-secret");
      const [cfg] = given ? await rest("ma_config?id=eq.1&select=reminder_secret") : [];
      return given && given === cfg?.reminder_secret ? json({ ok: true, done: await settle("") }) : fail("forbidden", 403);
    }
    const user = await signedIn(body.token);
    if (!user) return fail("login", 403);

    if (body.action === "mine") return json({ ok: true, leagues: await mine(user) });

    // Globala ligan: man går med själv. Lämnar man döljs man bara, så att ingen kan börja om efter en förlust.
    if (body.action === "global") {
      const nick = cleanName(body.nick, 20);
      if (nick.length < 2) return fail("nick_short");
      const [global] = await rest("ma_league?is_global=is.true&select=id");
      const row = `ma_league_member?league_id=eq.${global.id}&user_id=eq.${user}`;
      const [old] = await rest(`${row}&select=user_id`);
      if (!old) { const error = await join(global.id, user, nick); return error ? fail(error) : json({ ok: true, id: global.id }); }
      try { await rest(row, { method: "PATCH", body: JSON.stringify({ nick, active: true }) }); }
      catch (e) { if ((e as { status?: number }).status === 409) return fail("nick"); throw e; }
      return json({ ok: true, id: global.id });
    }

    if (body.action === "create" || body.action === "join") {
      const nick = cleanName(body.nick, 20);
      if (nick.length < 2) return fail("nick_short");
      const have = await mine(user);
      if (have.filter((l) => !l.global).length >= MAX_LEAGUES) return fail("too_many");
      if (body.action === "create") {
        const name = cleanName(body.name, 30);
        if (name.length < 2) return fail("name_short");
        const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // utan tecken som är lätta att blanda ihop
        const code = [...crypto.getRandomValues(new Uint8Array(8))].map((n) => letters[n % letters.length]).join("");
        const [league] = await rest("ma_league", { method: "POST", headers: returning, body: JSON.stringify({ name, code, owner: user }) });
        await join(league.id, user, nick);
        return json({ ok: true, id: league.id });
      }
      const code = String(body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
      const [league] = code.length === 8 ? await rest(`ma_league?code=eq.${code}&select=id`) : [];
      if (!league) return fail("code");
      if (have.some((l) => l.id === league.id)) return json({ ok: true, id: league.id });
      const count = await rest(`ma_league_member?league_id=eq.${league.id}&select=user_id`);
      if (count.length >= MAX_MEMBERS) return fail("full");
      const error = await join(league.id, user, nick);
      return error ? fail(error) : json({ ok: true, id: league.id });
    }

    const league = Number(body.league);
    if (!Number.isInteger(league) || league < 1) return fail("invalid");
    const row = `ma_league_member?league_id=eq.${league}&user_id=eq.${user}`;

    if (body.action === "leave") {
      const [info] = await rest(`ma_league?id=eq.${league}&select=is_global`);
      if (info?.is_global) { await rest(`ma_league_order?league_id=eq.${league}&user_id=eq.${user}&status=eq.pending`, { method: "DELETE" }); await rest(row, { method: "PATCH", body: JSON.stringify({ active: false }) }); return json({ ok: true }); }
      await rest(row, { method: "DELETE" });
      const left = await rest(`ma_league_member?league_id=eq.${league}&select=user_id&limit=1`);
      if (!left.length) await rest(`ma_league?id=eq.${league}`, { method: "DELETE" });
      return json({ ok: true });
    }

    if (body.action === "view") {
      const v = await view(league, user);
      return v ? json({ ok: true, ...v }) : fail("member", 403);
    }

    if (body.action === "trade") {
      const symbol = String(body.symbol || "").toUpperCase(), shares = body.shares;
      if (!/^[A-Z0-9.\-]{1,20}$/.test(symbol) || !Number.isInteger(shares) || !shares || Math.abs(shares) > 1e7) return fail("invalid");
      const [me]: Member[] = await rest(`${row}&active=eq.true&select=*`);
      if (!me) return fail("member", 403);
      const q = await quote(symbol);
      if (!q || !["EQUITY", "ETF"].includes(q.type)) return fail("price");
      const waiting: Order[] = await rest(`ma_league_order?league_id=eq.${league}&user_id=eq.${user}&status=eq.pending&select=symbol,shares`);
      if (waiting.length >= MAX_PENDING) return fail("pending");
      if (shares > 0) {
        if (q.sek * shares * (1 + FEE) > Number(me.cash)) return fail("cash"); // en första koll, den riktiga görs när affären utförs
      } else {
        const selling = waiting.filter((o) => o.symbol === symbol && o.shares < 0).reduce((n, o) => n - o.shares, 0);
        if (-shares > (me.holdings[symbol]?.shares || 0) - selling) return fail("shares");
      }
      await rest("ma_league_order", { method: "POST", body: JSON.stringify({ league_id: league, user_id: user, symbol, name: q.name, shares }) });
      return json({ ok: true, name: q.name });
    }
    if (body.action === "cancel") {
      // bara en order som ännu inte har fått någon kurs får tas bort
      const order = Number(body.order);
      if (!Number.isInteger(order)) return fail("invalid");
      const [o]: Order[] = await rest(`ma_league_order?id=eq.${order}&user_id=eq.${user}&status=eq.pending&select=*`);
      if (!o) return fail("gone");
      if ((await fillPrice(o.symbol, Date.parse(o.placed))) != null) { await settle(`&id=eq.${order}`); return fail("gone"); }
      // Kurserna är fördröjda. Har börsen öppnat sedan ordern lades kan man redan ha sett vart kursen gick någon annanstans.
      const session = (await meta(o.symbol)).currentTradingPeriod?.regular;
      if (!session || (Date.now() >= session.start * 1000 && Date.parse(o.placed) < session.end * 1000)) return fail("open");
      await rest(`ma_league_order?id=eq.${order}&status=eq.pending`, { method: "DELETE" });
      return json({ ok: true });
    }
    return fail("invalid");
  } catch (e) {
    console.error("ma-league", (e as Error).message);
    return fail("server", 500);
  }
});
