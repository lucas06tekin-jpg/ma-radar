// Portföljligan: alla får lika mycket låtsaspengar och handlar till kursen som servern hämtar, så att ingen kan välja sitt eget pris.
// Kräver inloggat konto. Driftsatt som funktionen "ma-league" (verify_jwt av).
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const UA = "Mozilla/5.0 (compatible; DinFinansApp/1.0)";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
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
    if (sek > 0) value = { sek, name: String(m.longName || m.shortName || symbol).slice(0, 60), type: String(m.instrumentType || "") };
  } catch (e) { console.warn("kurs", symbol, (e as Error).message); }
  cache.set(symbol, { at: Date.now(), value });
  return value;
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
  return { board: ranked.filter((m) => m.rank <= 50 || m.me), players: ranked.length, cash: Number(me.cash), holdings, start: START };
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
      if (info?.is_global) { await rest(row, { method: "PATCH", body: JSON.stringify({ active: false }) }); return json({ ok: true }); }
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
      const holdings = { ...me.holdings }, have = holdings[symbol];
      const cost = Math.round(q.sek * shares * 100) / 100;
      if (shares > 0) {
        if (cost > Number(me.cash)) return fail("cash");
        if (!have && Object.keys(holdings).length >= MAX_HOLDINGS) return fail("holdings");
        const n = (have?.shares || 0) + shares;
        holdings[symbol] = { name: q.name, shares: n, gav: ((have?.gav || 0) * (have?.shares || 0) + cost) / n };
      } else {
        if (!have || -shares > have.shares) return fail("shares");
        if (have.shares + shares === 0) delete holdings[symbol];
        else holdings[symbol] = { ...have, shares: have.shares + shares };
      }
      // versionen hindrar att två samtidiga köp använder samma pengar
      const done = await rest(`${row}&version=eq.${me.version}`, { method: "PATCH", headers: returning, body: JSON.stringify({ holdings, cash: Math.round((Number(me.cash) - cost) * 100) / 100, trades: me.trades + 1, version: me.version + 1 }) });
      return done.length ? json({ ok: true, price: q.sek, name: q.name, cost }) : fail("busy", 409);
    }
    return fail("invalid");
  } catch (e) {
    console.error("ma-league", (e as Error).message);
    return fail("server", 500);
  }
});
