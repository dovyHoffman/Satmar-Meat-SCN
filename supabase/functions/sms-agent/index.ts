// SMS AI agent (Dataphone "SMS > AI Agents") -> this function -> the website database.
// Deploy with "Verify JWT" OFF.
//
// 1) Dataphone tools call it with GET ?action=... and the header  Authorization: Bearer <agent key>.
//    find      phone [, from] [, name]            who is it? (no details before the texter is verified)
//    send_code phone [, name]                     texts a 4-digit code to the number ON FILE
//    verify    phone [, name] code | (address, email, dob, agency_id: 2 must match)  -> token
//    info      token                              this customer's details, this week's delivery, menu, next-week changes
//    change    token, food | phone | cell | street,city,state,zip,apt | notes   -> saved as a change for NEXT WEEK
//    If "from" (the number the text came from) equals the phone or cell on file, find returns a token right away.
//
// 2) The website (signed-in owner) calls it with POST {action:"status"|"setkey"|"newkey"|"test"}.
//
// Keys live only in private_keys (no policy): sms_agent_key, dataphone_api, dataphone_from.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, apikey, x-client-info",
};
const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "content-type": "application/json" } });

const F: Record<string, string> = { raw: "Raw", rawnb: "Raw - No Beef", meals: "Meals", supper: "Suppers", shabbos: "Shabbos" };
const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const p10 = (s: unknown) => { const d = digits(s); return d.length >= 10 ? d.slice(-10) : ""; };
const fmtPhone = (d: string) => d.slice(0, 3) + "-" + d.slice(3, 6) + "-" + d.slice(6);
const firstName = (n: string) => String(n || "").trim().split(/\s+/)[0] || "";
const getKey = async (name: string) => (await sb.from("private_keys").select("value").eq("name", name).maybeSingle()).data?.value as string | undefined;
const setting = async (key: string) => (await sb.from("app_settings").select("value").eq("key", key).maybeSingle()).data?.value as any;
async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
}
const rnd = (n: number) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a).map((x) => x.toString(16).padStart(2, "0")).join(""); };
async function log(action: string, phone: string, cid: string | null, ok: boolean, result: string, detail: unknown = null) {
  try { await sb.from("sms_ai_log").insert({ action, phone, customer_id: cid, ok, result, detail }); } catch (_) { /* logging never blocks */ }
}

// ---- New York time, the same rules as the website ----
function nyNow() { // a Date whose UTC fields read as New York wall-clock time
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date());
  const g = (t: string) => +p.find((x) => x.type === t)!.value;
  return new Date(Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute")));
}
async function cutHour() { const tm = await setting("timings"); return Number(tm?.cut?.h ?? 19) || 19; }
// next-week label (Monday), exactly like nwk() on the website: changes made before the Sunday cut-off start the coming Monday, after it one week later
function nwk(cut: number) {
  const d = nyNow(); d.setUTCHours(d.getUTCHours() + (24 - cut));
  let a = (1 - d.getUTCDay() + 7) % 7; if (a === 0) a = 7; d.setUTCDate(d.getUTCDate() + a);
  return (d.getUTCMonth() + 1) + "/" + d.getUTCDate();
}
function weekStartLabel() { // this week's Monday, like the menu page
  const d = nyNow(); const w = d.getUTCDay(); d.setUTCDate(d.getUTCDate() + (w === 0 ? 1 : 1 - w));
  return (d.getUTCMonth() + 1) + "/" + d.getUTCDate();
}
function hr(h: number) { return (h % 12 || 12) + ":00 " + (h < 12 ? "am" : "pm"); }

// ---- area, the same rule as the website (areaRule) ----
const BEDST: Record<string, any> = { kosciuszko: 0, kosciusko: 0, kosciuzko: 0, stockton: 0, stokton: 0, martin: 0, mlk: 0, frankiun: 0, franklyn: 0, nostrnad: 0, sandford: 0, bartlett: 0, bedford: ["up", 678], classon: 0, dekalb: 0, ellery: 0, flushing: 0, franklin: 0, hart: 0, hartg: 0, heyward: ["down", 65], hopkins: 0, kent: ["up", 755], lafayette: 0, lynch: ["down", 62], marcy: ["up", 450], middleton: ["down", 5], myrtle: 0, nostrand: 0, norstand: 0, park: 0, pulaski: 0, rutledge: ["down", 53], sanford: 0, skillman: 0, spencer: 0, spenser: 0, taaffe: 0, taffe: 0, tompkins: 0, throop: ["up", 256], vernon: 0, wallabout: ["down", 136], walworth: 0, whipple: 0, whyte: ["up", 751], willoughby: 0 };
const WBG_ZIP = /^(11211|11206|11249|11205|11221|11222|11237)$/;
function isMonroe(t: string) { return /monroe|kiryas|harriman|highland mills|central valley|woodbury/i.test(t) || (!/monsey|spring valley|suffern|airmont|nanuet|pomona|new city|chestnut ridge|wesley hills|pearl river|garnerville/i.test(t) && /\b(10949|10950|10930|10926|10917)\b/.test(t)); }
function areaOf(st: string, city: string, zip: string): string {
  city = city.toLowerCase(); zip = zip.slice(0, 5); const st0 = st.toLowerCase().trim();
  if (/monsey|monroe|airmont|spring valley|suffern|nanuet|kiryas|pomona|new city|chestnut ridge|wesley hills|upstate/.test(city) || /^109[0-9]{2}$/.test(zip)) return isMonroe(city + " " + zip) ? "Monroe" : "Monsey";
  if (/^(11219|11204|11218|11230|11210|11232|1169[1-4])$/.test(zip) || /rockaway/.test(city)) return "BP";
  const nm = st0.match(/^\s*(\d+)/), no = nm ? +nm[1] : null;
  const name = st0.replace(/^\s*\d+(\s*-\s*[a-z]\b|[a-z]\b)?\s*,?\s*/, "").replace(/[.,#]/g, " ").replace(/\b(street|st|avenue|ave|place|pl|boulevard|blvd|road|rd|court|ct|drive|dr|lane|ln)\b/g, " ").replace(/\s+/g, " ").trim().split(" ")[0] || "";
  if (name && Object.prototype.hasOwnProperty.call(BEDST, name)) {
    const r = BEDST[name]; if (!r) return "Bedford"; if (no == null) return "?";
    return (r[0] === "up" ? no >= r[1] : no <= r[1]) ? "Bedford" : "Lee";
  }
  if (!st0) return "?";
  if (WBG_ZIP.test(zip) || /williamsburg/.test(city)) return "Lee";
  return "?";
}
const AREA_LBL: Record<string, string> = { lee: "Lee", bedford: "Bedford", bp: "BP", monsey: "Monsey", monroe: "Monroe", monsey_monroe: "Monsey/Monroe" };

// ---- customers ----
const CCOLS = "id,agency,agency_ref,id_norm,name,phone,cell,street,apt,city,state,zip,notes_labels,hh,base,food,area,middleton,active,email,dob,raw_pick";
async function byPhone(ph: string): Promise<any[]> {
  if (!ph || ph.length !== 10) return [];
  // fast: let the database narrow by the last 4 digits, then match all 10 digits here
  const pat = "%" + ph.slice(6, 8) + "%" + ph.slice(8);
  const { data, error } = await sb.from("customers").select(CCOLS).or(`phone.ilike.${pat},cell.ilike.${pat}`).limit(500);
  if (error) throw error;
  return (data || []).filter((c: any) => p10(c.phone) === ph || p10(c.cell) === ph);
}
function pickOne(list: any[], name: string) {
  if (list.length <= 1) return list[0] || null;
  const act = list.filter((c) => c.active); if (act.length === 1) return act[0]; // only one active: that is the one
  const n = String(name || "").toLowerCase().trim(); if (!n) return null;
  const words = (x: string) => x.toLowerCase().split(/[^a-z\u0590-\u05ff]+/).filter((w) => w.length >= 2);
  const said = words(n), pool = act.length ? act : list;
  const m = pool.filter((c) => words(String(c.name || "")).some((w) => said.some((x) => x === w || (x.length >= 3 && w.length >= 3 && (x.startsWith(w.slice(0, 4)) || w.startsWith(x.slice(0, 4)))))));
  return m.length === 1 ? m[0] : null;
}
async function agencyContact(code: string) {
  const rows = (await setting("agency_info")) || [];
  const r = (Array.isArray(rows) ? rows : []).find((x: any) => String(x.code || "").toUpperCase() === String(code || "").toUpperCase());
  if (!r || !String(r.phone || "").trim()) return null;
  return { name: r.name || code, phone: r.phone + (r.ext ? " ext " + r.ext : ""), email: r.email || "", note: r.note || "" };
}
// How to say when a change starts: "this week" only from Saturday night until the Sunday cut-off, else "next week".
function startPhrase(cut: number) { const n = nyNow(), d = n.getUTCDay(), h = n.getUTCHours(); return d === 6 || (d === 0 && h < cut) ? "this week" : "next week"; }
async function foodChoices(c: any) {
  const hh = Number(c.hh) || 0;
  const raw = c.agency === "CCS" && (await setting("ccs_raw")) === false ? [] : ["raw", "rawnb"];
  if (c.base === "box") return ["raw", "rawnb"];
  return ["meals", "supper"].concat(hh >= 2 ? ["shabbos"] : []).concat(raw); // Shabbos only for 2+ people
}
const foodLabel = (c: any) => c.middleton ? "Middleton" : (c.base === "box" ? (c.raw_pick ? F[c.food] : (c.food === "rawnb" ? "Box - No Beef" : "Box")) : F[c.food] || c.food);
async function tooManyTries(ph: string) {
  const since = new Date(Date.now() - 3600e3).toISOString();
  const { data } = await sb.from("sms_tries").select("ok").eq("phone", ph).gte("at", since);
  return (data || []).filter((x) => !x.ok).length >= 3;
}
async function newToken(cid: string, method: string, ph: string) {
  const token = rnd(16);
  await sb.from("sms_tokens").insert({ token, customer_id: cid, method, phone: ph, expires_at: new Date(Date.now() + 2 * 3600e3).toISOString() });
  return token;
}
function bg(p: Promise<unknown>) { try { (globalThis as any).EdgeRuntime?.waitUntil(p); } catch { /* run anyway */ } p.catch(() => {}); }
// A text sent by the website counts as "a person replied" in Dataphone and pauses the AI; un-pause it.
async function resumeAi(to: string) {
  const key = await getKey("dataphone_api"), did = await getKey("dataphone_from");
  if (!key || !did) return { ok: false, why: "no key" };
  const h = { authorization: "Bearer " + key, "content-type": "application/json" }, D = "+1" + p10(did);
  try {
    const ar = await fetch("https://api.dataphone.cloud/messages/agents", { headers: h });
    if (!ar.ok) return { ok: false, why: "agents " + ar.status };
    const ags = (await ar.json()).data || [];
    let bind: any = null, agent: any = null;
    for (const a of ags) { for (const b of a.bindings || []) if (b.did === D) { bind = b; agent = a; } }
    if (!bind) return { ok: false, why: "no agent on " + D };
    const cr = await fetch(`https://api.dataphone.cloud/messages/sms/conversations/${encodeURIComponent(D)}?participants=${encodeURIComponent("+1" + p10(to))}&limit=3`, { headers: h });
    if (!cr.ok) return { ok: false, why: "conv " + cr.status };
    const conv = ((await cr.json()).data || []).find((c: any) => c.type !== "group");
    if (!conv) return { ok: false, why: "no conversation" };
    const r = await fetch(`https://api.dataphone.cloud/messages/agents/${agent.id}/bindings/${bind.id}/conversations/${conv.id}/resume`, { method: "POST", headers: h, body: "{}" });
    return r.ok ? { ok: true } : { ok: false, why: "resume " + r.status };
  } catch (e) { return { ok: false, why: String(e).slice(0, 80) }; }
}
async function sendSms(to: string, text: string) {
  const key = await getKey("dataphone_api"), from = await getKey("dataphone_from");
  if (!key || !from) return { ok: false, why: "Dataphone key or sending number not set" };
  const r = await fetch("https://api.dataphone.cloud/messages/sms/send", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify({ from: "+1" + p10(from), to: "+1" + p10(to), text, resolve: "true" }),
  });
  return r.ok ? { ok: true } : { ok: false, why: "Dataphone " + r.status + " " + (await r.text()).slice(0, 120) };
}
// The AI fills "from" itself, so check with Dataphone that this number really texted our number in the last 10 minutes.
async function textedUs(from: string) {
  const key = await getKey("dataphone_api"), did = await getKey("dataphone_from");
  if (!key || !did || !from) return { ok: false, why: "no key" };
  const h = { authorization: "Bearer " + key }, D = encodeURIComponent("+1" + p10(did)), P = encodeURIComponent("+1" + from);
  try {
    const r = await fetch(`https://api.dataphone.cloud/messages/sms/conversations/${D}?participants=${P}&limit=5`, { headers: h });
    if (!r.ok) return { ok: false, why: "conv " + r.status };
    const cj = await r.json(); const convs = (cj.data || cj.conversations || []).filter((c: any) => c.type !== "group");
    const since = Date.now() - 10 * 60e3;
    for (const c of convs) {
      const m = await fetch(`https://api.dataphone.cloud/messages/sms/messages?did=${D}&conversation_id=${c.id}&limit=20`, { headers: h });
      if (!m.ok) return { ok: false, why: "msgs " + m.status };
      const mj = await m.json();
      if ((mj.data || []).some((x: any) => x.direction === "inbound" && Date.parse(x.timestamp) >= since)) return { ok: true };
    }
    return { ok: false, why: "no recent text" };
  } catch (e) { return { ok: false, why: String(e).slice(0, 80) }; }
}
// Is the customer texting from this very number? Check with Dataphone that this number's latest text
// (in the last 5 minutes) is exactly the message the AI is answering. Someone on another number cannot fake that.
async function isSender(ph: string, lastText: string) {
  const norm = (x: string) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const want = norm(lastText); if (!want) return { ok: false, why: "no text" };
  const key = await getKey("dataphone_api"), did = await getKey("dataphone_from");
  if (!key || !did) return { ok: false, why: "no key" };
  const h = { authorization: "Bearer " + key }, D = encodeURIComponent("+1" + p10(did)), P = encodeURIComponent("+1" + ph);
  try {
    const r = await fetch(`https://api.dataphone.cloud/messages/sms/conversations/${D}?participants=${P}&limit=3`, { headers: h });
    if (!r.ok) return { ok: false, why: "conv " + r.status };
    const conv = ((await r.json()).data || []).find((c: any) => c.type !== "group");
    if (!conv) return { ok: false, why: "no conversation" };
    const m = await fetch(`https://api.dataphone.cloud/messages/sms/messages?did=${D}&conversation_id=${conv.id}&limit=10`, { headers: h });
    if (!m.ok) return { ok: false, why: "msgs " + m.status };
    const ins = ((await m.json()).data || []).filter((x: any) => x.direction === "inbound").sort((a: any, b: any) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    const last = ins[0];
    if (!last || Date.now() - Date.parse(last.timestamp) > 5 * 60e3) return { ok: false, why: "no recent text" };
    return norm(last.body) === want ? { ok: true } : { ok: false, why: "text does not match" };
  } catch (e) { return { ok: false, why: String(e).slice(0, 80) }; }
}
// Find who is texting: the conversation on our number whose newest text (last 3 minutes) is exactly this message.
async function whoSent(lastText: string) {
  const norm = (x: string) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const want = norm(lastText); if (!want) return { ok: false, why: "no text" } as any;
  const key = await getKey("dataphone_api"), did = await getKey("dataphone_from");
  if (!key || !did) return { ok: false, why: "no key" } as any;
  const h = { authorization: "Bearer " + key }, D = encodeURIComponent("+1" + p10(did));
  try {
    const r = await fetch(`https://api.dataphone.cloud/messages/sms/conversations/${D}?limit=30`, { headers: h });
    if (!r.ok) return { ok: false, why: "conv " + r.status } as any;
    const since = Date.now() - 3 * 60e3;
    const recent = ((await r.json()).data || []).filter((c: any) => c.type !== "group" && c.last_message_time && Date.parse(c.last_message_time) >= since);
    const hits: string[] = [];
    // quick path: the conversation list already shows each one's newest text
    const quick = recent.filter((c: any) => c.last_message_direction === "inbound" && norm(c.last_message) === want).map((c: any) => p10((c.participants || [])[0])).filter(Boolean);
    if (new Set(quick).size === 1) return { ok: true, phone: quick[0] };
    for (const c of recent) {
      const m = await fetch(`https://api.dataphone.cloud/messages/sms/messages?did=${D}&conversation_id=${c.id}&limit=6`, { headers: h });
      if (!m.ok) continue;
      const ins = ((await m.json()).data || []).filter((x: any) => x.direction === "inbound").sort((a: any, b: any) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
      if (ins[0] && Date.parse(ins[0].timestamp) >= since && norm(ins[0].body) === want) hits.push(p10((c.participants || [])[0]));
    }
    const uniq = [...new Set(hits.filter(Boolean))];
    return uniq.length === 1 ? { ok: true, phone: uniq[0] } : { ok: false, why: uniq.length ? "several" : "not found" } as any;
  } catch (e) { return { ok: false, why: String(e).slice(0, 80) } as any; }
}
function sameDob(dbv: string, said: string) {
  if (!dbv) return false; const [y, m, d] = String(dbv).slice(0, 10).split("-").map(Number);
  const s = said.match(/(\d{1,4})\D+(\d{1,2})\D+(\d{1,4})/); if (!s) return false;
  let a = +s[1], b = +s[2], c = +s[3];
  if (a > 31) return a === y && b === m && c === d;            // 1950-03-21
  if (c < 100) c += c > 30 ? 1900 : 2000;                      // 3/21/50
  return c === y && ((a === m && b === d) || (a === d && b === m));
}
function sameAddr(c: any, said: string) {
  const s = said.toLowerCase(), no = String(c.street || "").match(/^\s*(\d+)/)?.[1];
  const word = String(c.street || "").toLowerCase().replace(/^\s*\d+\S*\s*/, "").replace(/\b(street|st|avenue|ave|place|pl|road|rd|court|ct|drive|dr|lane|ln|boulevard|blvd)\b/g, " ").trim().split(/\s+/)[0];
  return !!no && !!word && new RegExp("\\b" + no + "\\b").test(s) && s.includes(word);
}
function sameId(c: any, said: string) {
  const sd = digits(said), id = digits(c.agency_ref || c.id_norm || "");
  return sd.length >= 4 && id.length >= 4 && (id.endsWith(sd) || sd.endsWith(id));
}

async function agent(q: URLSearchParams) {
  const action = q.get("action") || "";
  const on = await setting("sms_ai_on");
  if (on === false) return { status: "off", say: "Automatic replies are off right now. A person from the office will answer you." };
  { const n = nyNow(); if (n.getUTCDay() === 5 && n.getUTCHours() >= 16) return { status: "quiet", say: "No replies from Friday 4 PM until Sunday 9 AM. Do not reply at all (use no_reply)." }; }

  if (action === "find" || action === "send_code" || action === "verify") {
    let ph = p10(q.get("phone")), from = p10(q.get("from")), auto = false;
    if (!ph && action === "find") { const w = await whoSent(q.get("last_text") || ""); if (w.ok) { ph = w.phone; auto = true; } }
    if (!ph) return { status: "need_phone", say: "Ask for the phone number that is on their account (10 digits)." };
    const list = await byPhone(ph);
    if (!list.length) { await log(action, ph, null, false, "not found"); return { status: "not_found", say: "No customer found with this number. Ask: So we can find your account, please send your full legal name and address. Then send no message and use hand_off." }; }
    const c = pickOne(list, q.get("name") || "");
    if (!c) { await log(action, ph, null, true, "several customers"); return { status: "which_person", count: list.length, say: "More than one customer uses this number. Ask for the first name of the person the question is about, then call again with name." }; }
    if (!c.active) {
      const ag = await agencyContact(c.agency); await log(action, ph, c.id, true, "inactive");
      return ag ? { status: "inactive", agency: ag, say: "Tell them: Please call your agency about your account (" + ag.name + ", " + ag.phone + (ag.email ? ", " + ag.email : "") + "). Do not give other details." }
        : { status: "inactive", say: "Their account is not active. Hand off to the office." };
    }
    if (action === "find") {
      let tx: any = null;
      if (auto || (from && (from === p10(c.phone) || from === p10(c.cell)) && (tx = await textedUs(from)).ok) || (tx = await isSender(ph, q.get("last_text") || "")).ok) {
        const token = await newToken(c.id, "same_number", ph); await log("find", ph, c.id, true, "verified by own number");
        return { status: "verified", token, method: "same_number", phone: ph, first_name: firstName(c.name), say: "They are texting from the number on their account. Use this phone for later calls; never ask for their number." };
      }
      await log("find", ph, c.id, true, "needs verify" + (tx && !tx.ok ? " (own number not confirmed: " + tx.why + ")" : ""));
      const on2 = p10(c.phone) === ph ? c.phone : c.cell;
      return { status: "needs_verify", first_name_hint: firstName(c.name).slice(0, 1) + "…", options: ["code", "questions"],
        say: "Before giving details or making changes, verify them: offer to text a 4-digit code to the number on file ending " + p10(on2).slice(-4) + " (action send_code). If they cannot get that text, ask security questions instead: delivery address, email on file, date of birth, agency customer ID (2 must match, action verify)." };
    }
    if (await tooManyTries(ph)) { await log(action, ph, c.id, false, "locked"); return { status: "locked", say: "Too many tries. Send no message to the customer and use hand_off." }; }
    if (action === "send_code") {
      const since = new Date(Date.now() - 3600e3).toISOString();
      const { count } = await sb.from("sms_codes").select("id", { count: "exact", head: true }).eq("customer_id", c.id).gte("created_at", since);
      if ((count || 0) >= 3) return { status: "limit", say: "Too many codes this hour. Use the security questions, or send no message and use hand_off." };
      const code = String(Math.floor(1000 + Math.random() * 9000));
      await sb.from("sms_codes").insert({ customer_id: c.id, phone: ph, code_hash: await sha(c.id + ":" + code), expires_at: new Date(Date.now() + 10 * 60e3).toISOString() });
      // send in the background so Dataphone does not time out, then un-pause the AI in that conversation
      bg((async () => {
        const s = await sendSms(ph, "Satmar Meats code: " + code + ". Text it back to confirm it is you. If you did not ask for it, ignore this text.");
        await log("send_code", ph, c.id, s.ok, s.ok ? "code sent" : String((s as any).why));
        if (s.ok) { await new Promise((r) => setTimeout(r, 4000)); const rs = await resumeAi(ph); if (!rs.ok) await log("resume", ph, c.id, false, rs.why); }
      })());
      return { status: "code_sent", say: "A code is being texted to the number on file ending " + ph.slice(-4) + ". Ask them to text it here, then call verify_customer with code." };
    }
    // verify
    const code = digits(q.get("code"));
    if (code) {
      const { data } = await sb.from("sms_codes").select("id,code_hash").eq("customer_id", c.id).eq("used", false).gte("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(3);
      const h = await sha(c.id + ":" + code), hit = (data || []).find((x) => x.code_hash === h);
      await sb.from("sms_tries").insert({ phone: ph, ok: !!hit });
      if (!hit) { await log("verify", ph, c.id, false, "wrong code"); return { status: "wrong", say: "That code is not right (or expired). They can try again or use the security questions." }; }
      await sb.from("sms_codes").update({ used: true }).eq("id", hit.id);
      const token = await newToken(c.id, "code", ph); await log("verify", ph, c.id, true, "verified by code");
      return { status: "verified", token, method: "code", first_name: firstName(c.name) };
    }
    let n = 0; const got: string[] = [];
    if (q.get("address") && sameAddr(c, q.get("address")!)) { n++; got.push("address"); }
    if (q.get("email") && c.email && String(c.email).trim().toLowerCase() === String(q.get("email")).trim().toLowerCase()) { n++; got.push("email"); }
    if (q.get("dob") && sameDob(c.dob, q.get("dob")!)) { n++; got.push("dob"); }
    if (q.get("agency_id") && sameId(c, q.get("agency_id")!)) { n++; got.push("agency_id"); }
    const asked = ["address", "email", "dob", "agency_id"].filter((k) => q.get(k)).length;
    if (n >= 2) {
      await sb.from("sms_tries").insert({ phone: ph, ok: true });
      const token = await newToken(c.id, "questions", ph); await log("verify", ph, c.id, true, "verified by questions", { matched: got });
      return { status: "verified", token, method: "questions", first_name: firstName(c.name) };
    }
    if (asked >= 2) { await sb.from("sms_tries").insert({ phone: ph, ok: false }); await log("verify", ph, c.id, false, "questions did not match", { matched: got.length }); return { status: "wrong", say: "The answers do not match our records. They can try again (3 tries per hour), then send no message and use hand_off." }; }
    return { status: "need_more", say: "Ask for 2 of: delivery address, email on file, date of birth, agency customer ID." };
  }

  // ---- token actions ----
  const tk = String(q.get("token") || "");
  const { data: t } = await sb.from("sms_tokens").select("*").eq("token", tk).gte("expires_at", new Date().toISOString()).maybeSingle();
  if (!t) return { status: "not_verified", say: "Verify the customer first (find, then send_code or verify)." };
  const { data: c } = await sb.from("customers").select(CCOLS).eq("id", t.customer_id).single();
  if (!c) return { status: "not_found", say: "Send no message to the customer and use hand_off." };
  const ag = await agencyContact(c.agency);
  if (!c.active) return { status: "inactive", agency: ag, say: ag ? "Tell them the account is not active and to contact " + ag.name + " at " + ag.phone + "." : "Send no message to the customer and use hand_off." };
  const cut = await cutHour(), wk = nwk(cut);
  const { data: pend } = await sb.from("change_requests").select("id,payload,effective_week").eq("customer_id", c.id).eq("status", "pending").order("requested_at", { ascending: false }).limit(1);
  const pr = pend && pend[0];

  if (action === "info") {
    const mon = nyNow(); const w = mon.getUTCDay(); mon.setUTCDate(mon.getUTCDate() - ((w + 6) % 7)); mon.setUTCHours(0, 0, 0, 0);
    const { data: dl } = await sb.from("deliveries").select("delivered_at,receipt_url,photo_urls").eq("customer_id", c.id).gte("delivered_at", new Date(mon.getTime() + 5 * 3600e3).toISOString()).order("delivered_at", { ascending: false }).limit(1);
    const d0 = dl && dl[0];
    const pm = await setting("phone_menus"), mk = c.base === "box" || c.food === "raw" || c.food === "rawnb" ? "raw" : c.food === "supper" ? "supper" : "shabbos";
    const m = pm && pm.week === weekStartLabel() && pm[mk] && pm[mk].status === "approved" ? String(pm[mk].txt || "") : "";
    const nx = pr ? Object.fromEntries(Object.entries(pr.payload || {}).filter(([k]) => ["food", "phone", "cell", "addr", "notes"].includes(k)).map(([k, v]) => [k, k === "food" ? F[String(v)] || v : v])) : null;
    await log("info", t.phone, c.id, true, "info");
    return {
      status: "ok", first_name: firstName(c.name), agency: c.agency, agency_customer_id: c.agency_ref, agency_contact: ag,
      type: c.base === "box" ? "Box" : "Meals", food: foodLabel(c), household: c.hh,
      my_menu: c.middleton ? "Middleton" : c.base === "box" ? (c.food === "rawnb" ? "Raw - No Beef" : "Raw") : c.food === "meals" ? "Suppers" : F[c.food] || c.food, // plain Meals = Suppers
      address: [c.street, c.apt, c.city, c.state, c.zip].filter(Boolean).join(", "), area: AREA_LBL[c.area] || c.area,
      phone: c.phone || "", cell: c.cell || "", delivery_notes: c.notes_labels || "",
      this_week_delivery: d0 ? { delivered: true, at: new Date(d0.delivered_at).toLocaleString("en-US", { timeZone: "America/New_York" }), proof: d0.receipt_url || (d0.photo_urls || [])[0] || "" } : { delivered: false },
      menu_this_week: m || "(not ready yet)",
      changes_start_week_of: wk, changes_start: startPhrase(cut), cutoff: "Changes made before Sunday " + hr(cut) + " start the week of " + wk + "; later changes start one week after.",
      pending_next_week_changes: nx && pr.effective_week ? { week: pr.effective_week, ...nx, needs_office_approval: !!(pr.payload || {}).hold } : null,
      food_choices: (await foodChoices(c)).map((x) => F[x]),
      address_change_allowed: !(c.agency === "RY" && (await setting("ry_addr")) !== true),
    };
  }

  if (action === "change") {
    if (pr && pr.effective_week && pr.effective_week !== wk) return { status: "office", say: "This customer already has changes waiting for the week of " + pr.effective_week + ". Send no message to the customer and use hand_off." };
    const old = (pr && pr.payload) || {}, nx: any = { ...old }; const did: string[] = []; let hold = !!old.hold;
    const sensitive = t.method !== "same_number";
    // food
    const fq = String(q.get("food") || "").toLowerCase().replace(/[^a-z]/g, "");
    if (fq) {
      const want = /nobeef|rawnb/.test(fq) ? "rawnb" : /^raw/.test(fq) ? "raw" : /supper/.test(fq) ? "supper" : /shabbo|shabbat/.test(fq) ? "shabbos" : /meal/.test(fq) ? "meals" : "";
      const ok = await foodChoices(c);
      if (!want || !ok.includes(want)) return { status: "not_allowed", say: (want === "shabbos" && c.base !== "box" ? "The Shabbos box is only for households of 2 or more people. " : "That food is not available for this customer. ") + "Choices: " + ok.map((x) => F[x]).join(", ") + ". For Box/Meals or household changes they must contact their agency." };
      nx.food = want; nx.base = c.base; if (c.base === "box") nx.pick = 1; else delete nx.pick; did.push("food → " + F[want]);
    }
    for (const k of ["phone", "cell"]) {
      if (q.get(k)) { const d = p10(q.get(k)); if (!d) return { status: "bad", say: "The " + k + " must have 10 digits." }; nx[k] = fmtPhone(d); did.push(k + " → " + nx[k]); if (sensitive) hold = true; }
    }
    if (q.get("street")) {
      if (c.agency === "RY" && (await setting("ry_addr")) !== true) return { status: "agency", agency: ag, say: "Tell them: to change the address, please call your agency" + (ag ? " " + ag.name + " at " + ag.phone : "") + ". Do not change it." };
      const a = { st: String(q.get("street")).trim(), city: String(q.get("city") || "Brooklyn").trim(), state: String(q.get("state") || "NY").trim().toUpperCase(), zip: digits(q.get("zip")).slice(0, 5) };
      if (/^\s*\d+/.test(a.st) && a.zip.length !== 5) { // no zip given: take the zip our customers on that street have (Williamsburg by default)
        const word = a.st.replace(/^\s*\d+\S*\s*/, "").replace(/\b(street|st|avenue|ave|av|place|pl|road|rd|court|ct|drive|dr|lane|ln|boulevard|blvd)\b\.?/gi, "").trim().split(/\s+/)[0] || "";
        if (word.length >= 2) {
          const { data: zs } = await sb.from("customers").select("zip").ilike("street", "%" + word + "%").limit(500);
          const cnt: Record<string, number> = {}; for (const z of zs || []) { const d = digits(z.zip).slice(0, 5); if (d.length === 5) cnt[d] = (cnt[d] || 0) + 1; }
          const best = Object.entries(cnt).sort((x, y) => y[1] - x[1])[0];
          if (best) a.zip = best[0];
        }
      }
      if (!/^\s*\d+/.test(a.st) || a.zip.length !== 5) return { status: "bad", say: "Ask for the full address: house number and street, apartment number, city, and 5-digit zip." };
      if (q.get("apt") == null || String(q.get("apt")).trim() === "") return { status: "need_apt", say: "Ask for the apartment number. If it is a house with no apartment, call again with apt = none." };
      const apt0 = String(q.get("apt")).trim(), apt = /^(none|no|n\/a|house|-)$/i.test(apt0) ? "" : apt0, ar = areaOf(a.st, a.city, a.zip);
      nx.a = a; nx.apt = apt; nx.addr = [a.st, apt, a.city, a.state, a.zip].filter(Boolean).join(", ");
      if (ar !== "?" && ar !== (AREA_LBL[c.area] || "")) nx.area = ar; else if (ar === "?") hold = true;
      did.push("address → " + nx.addr); if (sensitive) hold = true;
    } else if (q.get("apt") != null && q.get("apt") !== "") {
      if (c.agency === "RY" && (await setting("ry_addr")) !== true) return { status: "agency", agency: ag, say: "Tell them: to change the address, please call your agency" + (ag ? " " + ag.name + " at " + ag.phone : "") + ". Do not change it." };
      const a = { st: c.street, city: c.city, state: c.state, zip: c.zip }, apt = String(q.get("apt")).trim();
      nx.a = a; nx.apt = apt; nx.addr = [a.st, apt, a.city, a.state, a.zip].filter(Boolean).join(", "); did.push("apartment → " + apt); if (sensitive) hold = true;
    }
    if (q.get("notes")) { nx.notes = String(q.get("notes")).trim().slice(0, 300); did.push("delivery notes → " + nx.notes); }
    if (!did.length) return { status: "nothing", say: "Nothing to change. Allowed: food, phone, cell, address, apartment, delivery notes (door code)." };
    nx.by = "AI text"; nx.ai = { method: t.method, at: new Date().toISOString(), phone: t.phone };
    if (hold) nx.hold = 1;
    let r;
    if (pr) r = await sb.from("change_requests").update({ payload: nx }).eq("id", pr.id);
    else r = await sb.from("change_requests").insert({ customer_id: c.id, effective_week: wk, payload: nx, requested_by: null });
    if (r.error) { await log("change", t.phone, c.id, false, "not saved: " + r.error.message); return { status: "error", say: "It could not be saved. Send no message to the customer and use hand_off." }; }
    // re-open the record and check the change is really there before confirming
    const { data: chk } = await sb.from("change_requests").select("payload,effective_week,status").eq("customer_id", c.id).eq("status", "pending").eq("effective_week", wk).order("requested_at", { ascending: false }).limit(1);
    const cp = chk && chk[0] && chk[0].payload || {};
    const there = (!nx.food || cp.food === nx.food) && (!nx.phone || cp.phone === nx.phone) && (!nx.cell || cp.cell === nx.cell) && (!nx.addr || cp.addr === nx.addr) && (!nx.notes || cp.notes === nx.notes);
    if (!there) { await log("change", t.phone, c.id, false, "save not confirmed: " + did.join("; ")); return { status: "error", say: "Do not confirm. Send no message to the customer and use hand_off." }; }
    await log("change", t.phone, c.id, true, (hold ? "saved, needs office approval: " : "saved: ") + did.join("; "), { method: t.method });
    if (sensitive) { // tell the numbers on file
      const told = new Set<string>();
      for (const n of [c.phone, c.cell]) { const d = p10(n); if (d && !told.has(d)) { told.add(d); bg(sendSms(d, "Satmar Meats: a change to your account was requested by text (" + did.join("; ") + "). If this was not you, please call the office.").then(async (s) => { if (s.ok) { await new Promise((r) => setTimeout(r, 4000)); await resumeAi(d); } })); } }
    }
    return { status: hold ? "saved_needs_approval" : "saved", week: wk, changes: did,
      say: hold ? "Tell them exactly: Your request was received. The office will confirm it before it starts " + startPhrase(cut) + ". (Do not say it is confirmed.)" : "Tell them exactly: Confirmed: your change has been saved and will start " + startPhrase(cut) + "." };
  }
  return { status: "unknown_action" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = new URL(req.url), q = url.searchParams;
    const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (q.get("action")) { // Dataphone
      const key = await getKey("sms_agent_key");
      // Bearer header, or a fixed "key" parameter (Dataphone cannot save tool secrets right now)
      if (!key || (bearer !== key && q.get("key") !== key)) { await log(q.get("action") || "?", p10(q.get("phone")), null, false, "refused: wrong key", { params: [...q.keys()], keyLen: (q.get("key") || "").length, bearerLen: bearer.length, method: req.method, ctype: req.headers.get("content-type") || "" }); return j({ error: "not allowed" }, 401); }
      console.log("agent call", q.get("action"), [...q.keys()].join(","));
      return j(await agent(q));
    }
    // website, signed-in owner
    const { data: u } = await sb.auth.getUser(bearer);
    if (!u?.user) return j({ error: "Sign in first." }, 401);
    const { data: p } = await sb.from("profiles").select("role,active,name").eq("id", u.user.id).single();
    if (!p || !p.active || String(p.role) !== "owner") return j({ error: "Owner only." }, 403);
    const body = await req.json().catch(() => ({}));
    if (body.action === "status") return j({ hasAgentKey: !!(await getKey("sms_agent_key")), hasDataphone: !!(await getKey("dataphone_api")), from: (await getKey("dataphone_from")) || "", on: (await setting("sms_ai_on")) !== false });
    if (body.action === "newkey") { const k = rnd(24); await sb.from("private_keys").upsert({ name: "sms_agent_key", value: k, updated_at: new Date().toISOString(), updated_by: p.name || "" }); return j({ key: k }); }
    if (body.action === "showkey") return j({ key: (await getKey("sms_agent_key")) || "" });
    if (body.action === "setkey") {
      const k = String(body.key || "").trim(), f = p10(body.from);
      if (k) { const { error } = await sb.from("private_keys").upsert({ name: "dataphone_api", value: k, updated_at: new Date().toISOString(), updated_by: p.name || "" }); if (error) return j({ error: error.message }, 500); }
      if (f) await sb.from("private_keys").upsert({ name: "dataphone_from", value: f, updated_at: new Date().toISOString(), updated_by: p.name || "" });
      return j({ ok: true });
    }
    if (body.action === "test") { // owner sends a test text to himself
      const to = p10(body.to); if (!to) return j({ error: "Enter a 10-digit number." }, 400);
      return j(await sendSms(to, "Satmar Meats test text from the website."));
    }
    if (body.action === "dpcheck") return j(await textedUs(p10(body.from)));
    if (body.action === "try") { // owner tries the agent calls from the website (same as Dataphone would)
      const qs = new URLSearchParams(body.q || {}); return j(await agent(qs));
    }
    return j({ error: "Unknown action." }, 400);
  } catch (e) { return j({ error: String((e as Error).message || e) }, 500); }
});
