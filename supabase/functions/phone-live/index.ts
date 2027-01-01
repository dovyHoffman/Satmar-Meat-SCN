// Live calls page (owner, Dec 31 2026). Reads the office phone dashboard (Asternic Call Center Stats) and gives the site clean numbers.
// READ ONLY: it only opens report pages. It never calls the pause / unpause / log off actions, and it saves no calls in the database.
// The Asternic login is typed by the owner on the site, kept in private_keys (not readable by any signed-in user) and never sent back.
//   {action:"status"}                 -> {hasLogin, cfg}
//   {action:"setlogin", user, pass}   -> owner only; checked against the phone system before it is saved
//   {action:"setcfg", cfg}            -> owner only: {on, sec, names}
//   {action:"test", kind, email, num} -> owner only: a marked test email and/or text
//   header x-phone-cron               -> the database calls this every minute in office hours (alerts by email); no user sign-in
//   {action:"live"}                   -> queues, phones, callers waiting (one shared reading, whoever is watching)
//   {action:"report", from, to}       -> answered per user, missed calls, staff time (available, pauses, rings not answered)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { parseLive, parseCsv, buildReport } from "./parse.ts";
import { AL_DEF, anyOpen, cleanAl, cleanTx, decide, hoursOf, isOpen, mailOf, textOf, type Al, type Bad, type St, type Tx } from "./alert.ts";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type, apikey, x-client-info" };
const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "content-type": "application/json" } });
const BASE = "http://80lee.ddns.net:30081/stats/";
const QUEUES = ["163", "168", "177", "189"];
const DEF = { on: true, sec: 10, names: { "168": "Orders", "189": "Meals", "177": "Catering" } as Record<string, string>, al: AL_DEF as Al, tx: [] as Tx[], hide: ["Monticello 2", "Queue 101", "SF Office", "Ext 110", "Ext. 111"] as string[] };
// names on the website (owner, Dec 31); the phone system keeps its own names
const REN: Record<string, string> = { "Ext 104": "Mrs. Weider", "Ext. 109": "Mrs. Weiss", "Miss Freid": "Mrs. Fried" }, rn = (n: string) => REN[n] || n;
// phones he does not want on the page: not shown and not counted, in the page and in the alerts (nothing changes in the phone system)
const vis = <T extends { phones: { name: string }[] }>(l: T, c: { hide: string[] }): T => ({ ...l, phones: l.phones.filter((p) => !c.hide.includes(p.name) && !c.hide.includes(rn(p.name))).map((p) => ({ ...p, name: rn(p.name) })) });
const nyDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

const getK = async (n: string) => (await sb.from("private_keys").select("value").eq("name", n).maybeSingle()).data?.value as string | undefined;
async function putK(n: string, v: string, by = "") {
  const { error } = await sb.from("private_keys").upsert({ name: n, value: v, updated_at: new Date().toISOString(), updated_by: by });
  if (error) throw new Error("Not saved: " + error.message);
}
let CFG: { at: number; v: typeof DEF } | null = null;
async function cfg() {
  if (CFG && Date.now() - CFG.at < 30e3) return CFG.v;
  let v = {}; try { v = JSON.parse((await getK("asternic_cfg")) || "{}"); } catch (_) { /* default */ }
  const m = { ...DEF, ...v } as typeof DEF; m.al = cleanAl(m.al, AL_DEF); m.tx = cleanTx(m.tx, [], m.al); CFG = { at: Date.now(), v: m }; return m;
}

class NoLogin extends Error {}
const isLogin = (h: string) => /name=['"]password['"]/i.test(h);
async function call(path: string, cookie: string, form?: URLSearchParams, ms = 25000) {
  const r = await fetch(BASE + path, {
    method: form ? "POST" : "GET", redirect: "manual", signal: AbortSignal.timeout(ms),
    headers: { ...(cookie ? { cookie } : {}), ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, body: form ? form.toString() : undefined,
  });
  return { status: r.status, text: await r.text(), set: r.headers.getSetCookie().map((c) => c.split(";")[0]) };
}
const merge = (a: string, set: string[]) => { const m = new Map(a.split("; ").filter(Boolean).map((x) => [x.split("=")[0], x])); set.forEach((x) => m.set(x.split("=")[0], x)); return [...m.values()].join("; "); };
async function signIn(user: string, pass: string) {
  let c = ""; const a = await call("index.php", ""); c = merge(c, a.set);
  const b = await call("index.php", c, new URLSearchParams({ user, password: pass, submit: "Login" })); c = merge(c, b.set);
  const h = await call("index.php", c); c = merge(c, h.set);
  if (isLogin(h.text) || !/logout\.php/.test(h.text)) throw new NoLogin("The phone system did not accept this user and password.");
  return { cookie: c, home: h.text };
}
// A session on the phone system remembers which queues, staff and dates are picked, so the live view and every report get their own session.
async function session(from: string, to: string) {
  const raw = await getK("asternic_login"); if (!raw) throw new NoLogin("The phone system login is not saved yet.");
  const l = JSON.parse(raw), s = await signIn(l.user, l.pass);
  const sel = /name=['"]List_Agent\[\]['"][\s\S]*?<\/select>/i.exec(s.home), agents = sel ? [...sel[0].matchAll(/<option[^>]*value="([^"]*)"/gi)].map((m) => m[1]) : [];
  const dec = (x: string) => x.replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  if (!agents.length) throw new Error("Could not read the staff list from the phone system.");
  const f = new URLSearchParams({ start: from + " 00:00:00", end: to + " 23:59:59", secondsstart: "0", secondsend: "86399", totagentes: String(agents.length), queueorgroup: "queues" });
  QUEUES.forEach((q) => f.append("List_Queue[]", "'" + q + "'")); agents.forEach((a) => f.append("List_Agent[]", dec(a)));
  const d = await call("distribution.php", s.cookie, f, 60000);
  if (isLogin(d.text)) throw new NoLogin("The phone system signed us out.");
  return s.cookie;
}

let SES: { day: string; cookie: string } | null = null;
async function liveCookie(fresh = false) {
  const day = nyDay();
  if (!fresh && SES?.day === day) return SES.cookie;
  if (!fresh) try { const k = JSON.parse((await getK("asternic_sess")) || "null"); if (k?.day === day) { SES = k; return k.cookie as string; } } catch (_) { /* sign in again */ }
  SES = { day, cookie: await session(day, day) }; await putK("asternic_sess", JSON.stringify(SES)); return SES.cookie;
}
type Live = ReturnType<typeof parseLive> & { at: number };
let LIVE: Live | null = null, LIVEP: Promise<Live> | null = null, FAIL: { at: number; e: unknown } | null = null;
async function readLive(): Promise<Live> {
  const f = () => new URLSearchParams({ queues: "" });
  let r = await call("realtime_ajax.php", await liveCookie(), f(), 12000), p = isLogin(r.text) ? null : parseLive(r.text);
  if (!p || !p.queues["168"]) { r = await call("realtime_ajax.php", await liveCookie(true), f(), 12000); p = parseLive(r.text); }
  if (!p.queues["168"]) throw new Error("The phone system did not send the live numbers.");
  return LIVE = { ...p, at: Date.now() };
}
async function live(sec: number) {
  if (LIVE && Date.now() - LIVE.at < sec * 1000 - 700) return LIVE;
  if (FAIL && Date.now() - FAIL.at < 15000) throw FAIL.e; // a wrong login or an outage is not retried on every refresh
  if (!LIVEP) LIVEP = readLive().then((x) => (FAIL = null, x)).catch((e) => { FAIL = { at: Date.now(), e }; throw e; }).finally(() => { LIVEP = null; });
  return await LIVEP;
}
const REP = new Map<string, { at: number; v: unknown }>(), REPP = new Map<string, Promise<unknown>>();
async function report(from: string, to: string) {
  const k = from + "|" + to, old = REP.get(k), keep = to >= nyDay() ? 60e3 : 30 * 60e3;
  if (old && Date.now() - old.at < keep) return old.v;
  if (REPP.has(k)) return await REPP.get(k);
  const p = (async () => {
    const c = await session(from, to), ex = (r: string) => call("export.php", c, new URLSearchParams({ report: r, type: "csv" }), 90000);
    const d = await ex("distribution_detail"); if (!/^"?Date/.test(d.text.trim())) throw new Error("The phone system did not send the report.");
    const a = Date.parse(to) - Date.parse(from) <= 6 * 864e5 ? await ex("agent_detail") : null; // staff time: up to 7 days (the file is big)
    const cl = (hoursOf((await cfg()).al, Date.now()) || ["", "17:00"])[1];
    const ny = new Date().toLocaleTimeString("en-GB", { timeZone: "America/New_York" });
    const v = { from, to, at: Date.now(), ...buildReport(parseCsv(d.text), a ? parseCsv(a.text) : null, nyDay(), +ny.slice(0, 2) * 3600 + +ny.slice(3, 5) * 60 + +ny.slice(6, 8), +cl.slice(0, 2) * 3600 + +cl.slice(3, 5) * 60) };
    REP.set(k, { at: Date.now(), v }); if (REP.size > 12) REP.delete(REP.keys().next().value!); return v;
  })().finally(() => REPP.delete(k));
  REPP.set(k, p); return await p;
}

const pub = (c: typeof DEF) => ({ on: c.on, sec: c.sec, names: c.names }); // staff never get the alert addresses and numbers
const escH = (x: string) => x.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" } as Record<string, string>)[c]);
async function sendMail(to: string, subject: string, lines: string[]) {
  const user = Deno.env.get("SMTP_USER"), pass = Deno.env.get("SMTP_PASS"); if (!user || !pass) throw new Error("The mailbox is not set on the server.");
  const nm = (await import("npm:nodemailer@6.9.14")).default;
  const tr = nm.createTransport({ host: Deno.env.get("SMTP_HOST") || "smtp.office365.com", port: Number(Deno.env.get("SMTP_PORT") || 587), secure: false, requireTLS: true, auth: { user, pass }, connectionTimeout: 15000, socketTimeout: 30000 });
  const all = [...lines, "Live calls: https://office.satmarmeat.com/calls"];
  await tr.sendMail({ from: '"Satmar Meat Phones" <' + user + ">", to, subject: subject.slice(0, 200), text: all.join("\n\n").replace(/\*\*/g, ""),
    html: '<div style="font:15px/1.5 Arial,sans-serif;color:#111">' + all.map((l) => '<p style="margin:8px 0">' + escH(l).replace(/\*\*(.*?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>") + "</p>").join("") + "</div>" });
}
// one text from the Meals number (929-250-1110), the same way the Text AI sends. The conversation is not given to the AI, so it never answers staff.
async function sendText(to: string, text: string) {
  const key = await getK("dataphone_api"), from = String((await getK("dataphone_from")) || "").replace(/\D/g, "").slice(-10); if (!key || !from) throw new Error("The Dataphone key is not set on the website.");
  const r = await fetch("https://api.dataphone.cloud/messages/sms/send", { method: "POST", signal: AbortSignal.timeout(15000), headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify({ from: "+1" + from, to: "+1" + to, text, resolve: "true" }) });
  const b = await r.text(); if (!r.ok || /"success"\s*:\s*false/.test(b)) throw new Error("Dataphone " + r.status + " " + b.slice(0, 120));
}
const getSt = async (): Promise<St> => { try { return JSON.parse((await getK("asternic_alert")) || "{}") || {}; } catch (_) { return {}; } };
async function tick() {
  CFG = null; const c = await cfg(), a = c.al, now = Date.now(); if (!c.on || !anyOpen(a, c.tx, now)) return { closed: true };
  const old = await getSt(); let st = old, sent = false;
  try {
    const d = decide(vis(await live(10), c), a, c.tx, c.names, old, Date.now()); st = { ...d.st, at: now, err: "" };
    if (d.mail) { try { await sendMail(a.to, d.mail.subject, d.mail.lines); sent = true; st.note = d.mail.subject; } catch (e) { st.mail = old.mail; st.err = "Email not sent: " + String((e as Error).message || e).slice(0, 160); } }
    for (const t of d.texts) { try { await sendText(t.num, t.text); st.txNote = t.text; st.txAt = now; } catch (e) { if (old.tx?.[t.id]) st.tx![t.id] = old.tx[t.id]; else delete st.tx![t.id]; st.err = "Text not sent: " + String((e as Error).message || e).slice(0, 160); } }
  } catch (e) { st = { ...old, at: now, err: String((e as Error).message || e).slice(0, 200) }; }
  await putK("asternic_alert", JSON.stringify(st)); return { ok: !st.err, sent, err: st.err || undefined };
}

// ---- texts today per line (owner, Dec 31): how many came in since midnight, how many conversations are unresolved and how many unread. Read at most every 5 minutes. Counts only, read from Dataphone; no words or numbers are kept. ----
const LINES: Record<string, string> = { "168": "+17189631100", "189": "+19292501110" };
type Tx1 = { came: number; people: number; open: number; unread: number; more: boolean };
let TXT: { at: number; v: Record<string, Tx1> } | null = null, TXTP: Promise<Record<string, Tx1>> | null = null;
async function readTexts() {
  const key = await getK("dataphone_api"); if (!key) throw new Error("The Dataphone key is not set on the website.");
  const get = async (path: string) => { const r = await fetch("https://api.dataphone.cloud/messages/sms/" + path, { headers: { authorization: "Bearer " + key, accept: "application/json" }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error("Dataphone " + r.status); return ((await r.json()).data || []) as any[]; };
  const day = nyDay(), n = new Date(), p = n.toLocaleTimeString("en-GB", { timeZone: "America/New_York" }).split(":").map(Number), mid = n.getTime() - (p[0] * 3600 + p[1] * 60 + p[2]) * 1000 - n.getMilliseconds();
  let old: { day?: string; c?: Record<string, [string, number]> } = {}; try { old = JSON.parse((await getK("sms_today")) || "{}") || {}; } catch (_) { /* start new */ }
  const was = old.day === day ? old.c || {} : {}, now: Record<string, [string, number]> = {}, out: Record<string, Tx1> = {};
  const dids = await get("dids"); // unread = the unread conversations Dataphone itself counts for the line
  for (const q of Object.keys(LINES)) {
    const D = encodeURIComponent(LINES[q]); let open = 0; const C: any[] = [];
    for (let o = 0; o < 3000; o += 300) { const L = await get(`conversations/${D}?limit=300&offset=${o}&resolved=false`); open += L.filter((c) => c.resolved === false && !c.archived).length; if (L.length < 300) break; }
    for (let o = 0; o < 6000; o += 300) { const L = await get(`conversations/${D}?limit=300&offset=${o}`); const T = L.filter((c) => Date.parse(c.last_message_time) >= mid); C.push(...T); if (L.length < 300 || T.length < L.length) break; }
    // a mass text (the Sunday text) is the same last message in many conversations: those people did not write, so they are not opened one by one
    const same = new Map<string, number>(); C.forEach((c) => { if (c.last_message_direction === "outbound") { const k = String(c.last_message || "").replace(/\d+/g, "#").slice(0, 80); same.set(k, (same.get(k) || 0) + 1); } });
    const uniq = [...new Map(C.map((c) => [c.id, c])).values()].filter((c) => was[c.id] || c.last_message_direction !== "outbound" || (same.get(String(c.last_message || "").replace(/\d+/g, "#").slice(0, 80)) || 0) < 60);
    const need = uniq.filter((c) => !was[c.id] || was[c.id][0] !== c.last_message_time), todo = need.slice(0, 400); uniq.forEach((c) => { if (was[c.id]) now[c.id] = was[c.id]; });
    for (let i = 0; i < todo.length; i += 10) await Promise.all(todo.slice(i, i + 10).map(async (c) => { try { const M = await get(`messages?did=${D}&conversation_id=${encodeURIComponent(c.id)}&limit=100`); now[c.id] = [c.last_message_time, M.filter((m) => m.direction === "inbound" && Date.parse(m.timestamp) >= mid).length]; } catch (_) { /* next time */ } }));
    const mine = uniq.map((c) => now[c.id]?.[1] || 0); out[q] = { came: mine.reduce((a, x) => a + x, 0), people: mine.filter((x) => x).length, open, unread: Number(dids.find((d) => d.did === LINES[q])?.unread_conversations_count) || 0, more: uniq.some((c) => !now[c.id]) };
  }
  await putK("sms_today", JSON.stringify({ day, c: now })); return out;
}
async function texts() {
  if (TXT && Date.now() - TXT.at < 280e3) return TXT.v;
  if (!TXTP) TXTP = readTexts().then((v) => { TXT = { at: Date.now(), v }; return v; }).finally(() => { TXTP = null; });
  return await TXTP;
}

const WHO = new Map<string, { at: number; p: any }>();
async function who(jwt: string) {
  const h = WHO.get(jwt); if (h && Date.now() - h.at < 60e3) return h.p;
  const { data: u } = await sb.auth.getUser(jwt); if (!u?.user) return null;
  const { data: p } = await sb.from("profiles").select("role,active,name,pages").eq("id", u.user.id).single();
  if (WHO.size > 200) WHO.clear(); WHO.set(jwt, { at: Date.now(), p }); return p;
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const ct = req.headers.get("x-phone-cron");
    if (ct) { const w = await getK("phone_cron"); if (!w || w.length < 32 || ct !== w) return j({ error: "Not allowed." }, 403); return j(await tick()); }
    const p = await who((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
    if (!p) return j({ error: "Sign in first." }, 401);
    const own = p.role === "owner", adm = own || p.role === "admin"; // Settings: owner and admins (owner, Dec 31); the phone login stays owner only
    if (!p.active || !(own || (Array.isArray(p.pages) && p.pages.includes("calls")))) return j({ error: "Not allowed." }, 403);
    const b = await req.json().catch(() => ({})), c = await cfg();
    if (b.action === "status") { const s = adm ? await getSt() : {}; return j({ hasLogin: !!(await getK("asternic_login")), cfg: adm ? c : pub(c), alert: adm ? { txNote: s.txNote, txAt: s.txAt, at: s.at, mail: s.mail, note: s.note, err: s.err, open: isOpen(c.al, Date.now()) } : undefined }); }
    // test: made-up numbers, clearly marked. kind "pause" or "wait"; to = one email address and/or one phone number
    if (b.action === "test") {
      if (!adm) return j({ error: "Only the owner or an admin can do this." }, 403);
      const none = b.kind === "pause", a = c.al, X: Bad[] = [{ q: "168", up: none ? ["Test phone (free)"] : ["Test phone (on a call)"], cnt: none ? 0 : 3, longest: none ? 0 : a.wait["168"] * 60 + 40, long: none ? 0 : 2, pausedMs: -1, none: false, nums: none ? [] : [{ num: "5550100001", wait: a.wait["168"] * 60 + 40 }, { num: "5550100002", wait: a.wait["168"] * 60 + 5 }, { num: "5550100003", wait: 50 }] },
        { q: "189", up: none ? [] : ["Test phone (free)"], cnt: none ? 1 : 0, longest: none ? 45 : 0, long: 0, pausedMs: none ? 6e5 : -1, none, nums: none ? [{ num: "5550100004", wait: 45 }] : [] }], res: Record<string, string> = {};
      const m = mailOf(X, a, c.names), to = String(b.email || ""), num = String(b.num || "").replace(/\D/g, "").slice(-10);
      if (/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(to)) { await sendMail(to, "TEST - " + m.subject, ["**This is a test. The numbers below are made up.**", ...m.lines]); res.email = to; }
      if (/^[2-9]\d{9}$/.test(num)) { await sendText(num, "TEST, not real. " + textOf(X, a, c.names, { w168: true, p168: true, w189: true, p189: true })); res.text = num; }
      return res.email || res.text ? j({ ok: true, ...res }) : j({ error: "Nowhere to send the test." }, 400);
    }
    if (b.action === "setlogin") {
      if (!own) return j({ error: "Only the owner can set the login." }, 403);
      const user = String(b.user || "").trim(), pass = String(b.pass || ""); if (!user || !pass) return j({ error: "Type the user and the password." }, 400);
      await signIn(user, pass);
      await putK("asternic_login", JSON.stringify({ user, pass }), p.name || ""); SES = null; LIVE = null; FAIL = null; REP.clear(); await putK("asternic_sess", "null");
      return j({ ok: true });
    }
    if (b.action === "setcfg") {
      if (!adm) return j({ error: "Only the owner or an admin can change this." }, 403);
      const n = b.cfg || {}, names: Record<string, string> = {}; for (const q of ["168", "189", "177"]) names[q] = String(n.names?.[q] ?? c.names[q] ?? "").trim().slice(0, 30);
      const al = cleanAl(n.al, c.al), v = { al, tx: cleanTx(n.tx, c.tx, al), hide: Array.isArray(n.hide) ? [...new Set(n.hide.map((x: unknown) => String(x).trim().slice(0, 60)).filter(Boolean))].slice(0, 60) as string[] : c.hide, on: n.on !== false, sec: [5, 10, 30].includes(Number(n.sec)) ? Number(n.sec) : 10, names };
      await putK("asternic_cfg", JSON.stringify(v), p.name || ""); CFG = { at: Date.now(), v }; return j({ ok: true, cfg: v });
    }
    if (!c.on) return j({ off: true, cfg: pub(c) });
    if (b.action === "live") { const l = await live(c.sec); return j({ ...vis(l, c), age: Date.now() - l.at, cfg: pub(c) }); }
    if (b.action === "staffraw") { // owner only: the phone system's own entries of one day without the callers' numbers, to check the staff table
      if (!own || !/^\d{4}-\d{2}-\d{2}$/.test(String(b.day))) return j({ error: "Not allowed." }, 403);
      const r = await call("export.php", await session(b.day, b.day), new URLSearchParams({ report: "agent_detail", type: "csv" }), 60000);
      return j({ rows: [...new Set(parseCsv(r.text).slice(1).map((x) => [x[0], x[1], x[2], x[3], x[5]].join("|")))] });
    }
    if (b.action === "texts") return j({ texts: await texts() });
    if (b.action === "report") {
      const D = /^\d{4}-\d{2}-\d{2}$/, from = String(b.from || ""), to = String(b.to || "");
      if (!D.test(from) || !D.test(to) || isNaN(Date.parse(from)) || isNaN(Date.parse(to)) || from > to) return j({ error: "Pick a from date and a to date." }, 400);
      if (Date.parse(to) - Date.parse(from) > 92 * 864e5) return j({ error: "Pick up to 3 months at a time." }, 400);
      const v = await report(from, to) as Record<string, any>; // hidden phones are left out of the staff list
      return j({ ...v, staff: v.staff ? Object.fromEntries(Object.entries(v.staff).filter(([n]) => !c.hide.includes(n) && !c.hide.includes(rn(n))).map(([n, x]) => [rn(n), x])) : null, users: Object.fromEntries(Object.entries(v.users).map(([n, x]) => [rn(n), x])) });
    }
    return j({ error: "Unknown action." }, 400);
  } catch (e) {
    const m = String((e as Error).message || e), nl = e instanceof NoLogin;
    return j({ error: /timed? ?out|connect|network/i.test(m) ? "The phone system is not answering right now." : m, needLogin: nl || undefined }, nl ? 409 : 502);
  }
});
