// Scanovator -> Satmar sync. Runs on Supabase (Edge Function). The Scanovator key lives ONLY here,
// as a secret. Never put it in the web page.
//
// Each run:
//  (The website calls this in small steps so each call stays within Supabase's limits:
//   mode "orders" with an offset = 100 customers at a time, then mode "photos" = a few pictures at a time.)
//  1. asks Scanovator "orders/search" for the phone numbers of the active customers (100 per request),
//     newest orders first, and stops reading a group as soon as the orders are older than 4 weeks,
//  2. matches each order to a customer and saves driver / delivered time / receipt / photo links,
//  3. copies photos that are not yet in our private storage (a limited number per run, so it never
//     runs out of time; the next run continues where this one stopped).
//
// Secrets (Supabase > Edge Functions > Secrets):
//   SCANOVATOR_TOKEN, SCANOVATOR_STORE_ID, SCANOVATOR_STORE_CODE, SYNC_SECRET (any long random text, for scheduled runs)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
//
// Who may call it: the signed-in OWNER (Sync now button) or a scheduler sending  x-sync-secret: <SYNC_SECRET>.
// Deploy with "Verify JWT" turned OFF (the function checks the owner itself).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const API = "https://api.scanovator.com/v2/orders/search";
const DAYS_BACK = 28;
const CHUNK = 100;               // customers (phone numbers) per call
const PHOTOS_PER_CALL = 3;

const STORE_ID = Number(String(Deno.env.get("SCANOVATOR_STORE_ID") ?? "").trim());
const STORE_CODE = String(Deno.env.get("SCANOVATOR_STORE_CODE") ?? "").trim();
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
// The OptimoRoute key: the one saved on the Settings > Timings page (server_secrets) wins; the old Supabase secret OPTIMOROUTE_KEY still works.
async function optKey(): Promise<string> { const { data } = await sb.from("server_secrets").select("value").eq("name", "optimoroute_key").maybeSingle(); return String(data?.value || "").trim() || String(Deno.env.get("OPTIMOROUTE_KEY") ?? "").trim(); }
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, x-sync-secret, apikey, x-client-info, x-meat-pod",
};
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-10);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const https = (u: string) => (/^https?:\/\//i.test(u) ? u : "https://" + u.replace(/^\/+/, ""));

// "2025-12-01 10:02:11" is New York wall-clock time (Scanovator). Convert to a real timestamp.
function nyIso(s: string): string | null {
  const m = String(s || "").match(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)/);
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  const part = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "shortOffset" })
    .formatToParts(new Date(asUtc + 5 * 3600e3)).find((x) => x.type === "timeZoneName")?.value || "GMT-5";
  const o = Number((part.match(/GMT([+-]\d+)/) || [0, "-5"])[1]);
  const d = new Date(asUtc - o * 3600e3);
  return isNaN(+d) ? null : d.toISOString();
}
const label = (iso: string | null) => {
  if (!iso) return "";
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" }).format(new Date(iso));
  return p; // e.g. "10/27"
};

async function who(req: Request): Promise<{ ok: boolean; owner: boolean; customers: boolean; billing?: boolean; meat?: boolean; id?: string }> {
  const secret = Deno.env.get("SYNC_SECRET");
  if (secret && req.headers.get("x-sync-secret") === secret) return { ok: true, owner: true, customers: true, billing: true };
  // b960: the server calling itself to go on sending a delivery list to Scanovator (key only in private_keys)
  const ik = req.headers.get("x-internal-key");
  if (ik) { const v = (await sb.from("private_keys").select("value").eq("name", "internal_key").maybeSingle()).data?.value; if (v && ik === v) return { ok: true, owner: true, customers: true, billing: true, delivery: true, internal: true } as any; return { ok: false, owner: false, customers: false }; }
  // b881: the scheduled "waiting for price" check (GitHub Actions) sends the private token from table meat_cron
  const ct = req.headers.get("x-meat-cron");
  if (ct) { const { data: r, error: e } = await sb.from("meat_cron").select("token").eq("id", 1).single(); if (r && r.token && r.token === ct.trim()) return { ok: true, owner: false, customers: false, meat: true, cron: true } as any; return { ok: false, owner: false, customers: false, why: e ? "cron read: " + e.message : "cron token does not match (" + ct.length + ")" } as any; }
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return { ok: false, owner: false, customers: false };

  const { data } = await sb.auth.getUser(jwt);
  if (!data?.user) return { ok: false, owner: false, customers: false };
  const { data: p } = await sb.from("profiles").select("role,active,pages").eq("id", data.user.id).single();
  if (!p || !p.active) return { ok: false, owner: false, customers: false };
  return { ok: true, id: data.user.id, owner: p.role === "owner", customers: p.role === "owner" || (p.pages || []).includes("customers"), billing: p.role === "owner" || (p.pages || []).includes("billing"), delivery: p.role === "owner" || (p.pages || []).includes("delivery"), menu: p.role === "owner" || p.role === "admin" || (p.pages || []).includes("menu"), meat: p.role === "owner" || (p.pages || []).includes("meatbill") || (p.pages || []).includes("shipping") };
}

async function search(phones: string[], page: number) {
  let lastErr = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(API, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + Deno.env.get("SCANOVATOR_TOKEN"),
          "Content-Type": "application/json",
          Accept: "application/json",
          Connection: "close",
        },
        body: JSON.stringify({
          store_id: STORE_ID,
          store_code: STORE_CODE,
          phone: phones.map((p) => "+1" + p), page, limit: 200,
        }),
      });
      if (r.status === 429 || r.status >= 500) { lastErr = "Scanovator " + r.status; await wait(3000 * (attempt + 1)); continue; }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`Scanovator ${r.status}: ${j?.message || ""} ${JSON.stringify(j?.errors || {}).slice(0, 300)}`);
      return j;
    } catch (e) {
      const msg = String((e as Error).message || e);
      if (/^Scanovator 4\d\d/.test(msg)) throw e;   // a real refusal: do not retry
      lastErr = msg;                                  // network hiccup (e.g. connection reset): try again
      await wait(2000 * (attempt + 1));
    }
  }
  throw new Error("Could not reach Scanovator after 4 tries (" + lastErr.slice(0, 160) + "). Try again in a minute.");
}

let photoInfo = "";   // what Scanovator answered for the last picture (shown to the owner when copying fails)
async function savePhoto(orderId: string, idx: number, url: string, ms = 7000): Promise<string | null> {
  const full = https(url);
  for (const useToken of [true, false]) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(full, { signal: ctl.signal, headers: useToken ? { Authorization: "Bearer " + Deno.env.get("SCANOVATOR_TOKEN") } : {} });
      const type = r.headers.get("content-type") || "";
      photoInfo = `${useToken ? "with key" : "without key"}: HTTP ${r.status} ${type.slice(0, 40)}`;
      if (!r.ok || !type.startsWith("image/")) { await r.body?.cancel(); continue; }
      const path = `${orderId}/${idx}.${type.includes("png") ? "png" : "jpg"}`;
      const { error } = await sb.storage.from("pods").upload(path, await r.arrayBuffer(), { contentType: type, upsert: true });
      if (!error) return path;
      photoInfo = "could not store the picture: " + error.message;
    } catch (e) {
      photoInfo = `${useToken ? "with key" : "without key"}: ` + (((e as Error).name === "AbortError") ? `no answer in ${Math.round(ms / 1000)} seconds` : String((e as Error).message || e).slice(0, 80));
    } finally { clearTimeout(timer); }
  }
  return null;
}

// ---- b883: meat delivery photo (POD). No login: the order's private key (QR on the delivery slip, or the Shipping page) is the pass.
//      "podinfo": what this delivery holds. "podup": save the photo and email ONLY the customer from ar@ (the meat mailbox).
// b980: Satmar Meats logo on top of every meat email (customer-facing)
const MEAT_LOGO_HDR = '<div style="padding:0 0 12px;margin:0 0 14px;border-bottom:2px solid #eee;font:14px Arial,sans-serif"><img src="https://office.satmarmeat.com/logo.png" alt="Satmar Meats" width="64" height="70" style="display:inline-block;vertical-align:middle;border:0"><span style="display:inline-block;vertical-align:middle;margin-left:12px;color:#111"><b style="font-size:18px">Satmar Meats</b><br><span style="color:#555;font-size:12px">82 Lee Avenue, Brooklyn, NY 11211 · 718-963-1100 · 106@satmarmeat.com</span></span></div>';
const meatLogo = (h: string) => (h && h.indexOf("office.satmarmeat.com/logo.png") < 0 ? MEAT_LOGO_HDR + h : h);
async function meatPod(body: any, json: (o: unknown, s?: number) => Response): Promise<Response> {
  const k = String(body.k || "");
  if (!/^[0-9a-f]{64}$/.test(k)) return json({ ok: false, error: "This link is not valid." }, 400);
  const { data: iv } = await sb.from("meat_invoices").select("id,account_id,status,voided,inv_no,deliver_on,inv_date,lines,ship,note,pod_key,pay_first,total").eq("pod_key", k).maybeSingle();
  if (!iv || iv.voided) return json({ ok: false, error: "This order was not found or was cancelled." }, 404);
  const { data: acc } = await sb.from("meat_accounts").select("name,email,cc,addr,apt,ship_addr").eq("id", iv.account_id).single();
  const ship: any[] = Array.isArray(iv.ship) ? iv.ship.slice() : [];
  const qty = (l: any, n: number) => {
    const S = (Array.isArray(l.sent) ? l.sent : []).filter((x: any) => !n || x.d == n);
    const boxes = S.reduce((a: number[], x: any) => a.concat((x.boxes || []).filter((w: any) => Number(w) > 0).map(Number)), []);
    const cnt = S.reduce((t: number, x: any) => t + (Number(x.cnt) || 0), 0);
    const u = l.ou === "lb" ? "LB" : l.ou === "pcs" ? "pcs" : "cases";
    if (!S.length) { if (n) return ""; return l.misc ? ((l.cnt ?? l.oq) + " " + u) : (Number(l.lb) > 0 ? (Array.isArray(l.boxes) && l.boxes.length > 1 ? l.boxes.length + " boxes · " : "") + Number(l.lb).toFixed(2) + " LB" : (l.ord || "")); }
    if (l.misc || l.ou === "pcs") return cnt + " " + u + (boxes.length ? " · " + boxes.reduce((a: number, b: number) => a + b, 0).toFixed(2) + " LB" : "");
    return boxes.length ? boxes.length + " box" + (boxes.length == 1 ? "" : "es") + " · " + boxes.reduce((a: number, b: number) => a + b, 0).toFixed(2) + " LB" : "";
  };
  let n = Number(body.d) || 0;
  if (!ship.length) n = 1;
  else if (!n || !ship.some((x) => x.n == n)) { const w = ship.filter((x) => !x.pod).sort((a, b) => a.n - b.n)[0]; n = w ? w.n : Math.max(...ship.map((x) => x.n)); }
  const useN = ship.length ? n : 0;
  const items = (iv.lines || []).map((l: any) => ({ name: (l.code && !l.misc ? l.code + " · " : "") + (l.name || "Misc item"), q: qty(l, useN) })).filter((x: any) => x.q);
  const ent = ship.find((x) => x.n == n);
  const rest = iv.status === "order" || /Back order:/.test(String(iv.note || ""));
  const info = { ok: true, name: acc?.name || "", n, count: Math.max(ship.length, 1), date: ent?.at || iv.deliver_on || iv.inv_date, items, rest, photo: !!ent?.pod?.path, photo_at: ent?.pod?.path ? ent.pod.at : null, mailed: !!ent?.pod?.mail, marked: ent?.pod && !ent.pod.path ? { by: ent.pod.by, at: ent.pod.at } : null };
  if (body.mode === "podinfo") {
    // b884: once a delivery has its photo, the QR shows that photo only (the slip is no longer in our hands)
    if (ent?.pod?.path) { const su = await sb.storage.from("meat-pod").createSignedUrl(ent.pod.path, 3600); (info as any).photo_url = su.data?.signedUrl || null; }
    return json(info);
  }
  if (body.mode !== "podup") return json({ ok: false, error: "unknown" }, 400);
  // b996: pay-first order: no delivery photo until this invoice is paid in full
  if ((iv as any).pay_first) {
    let paid = 0;
    if (iv.status === "sent") { const { data: P } = await sb.from("meat_payments").select("applied,voided").eq("account_id", iv.account_id); for (const p of P || []) if (!p.voided && p.applied && p.applied[iv.id] != null) paid += Number(p.applied[iv.id]) || 0; }
    if (iv.status !== "sent" || Number((iv as any).total) - paid > 0.004) return json({ ok: false, error: "Waiting for payment. Do not deliver this order until it is paid." }, 409);
  }
  const b64 = String(body.img || "").replace(/^data:image\/\w+;base64,/, "");
  if (b64.length < 2000 || b64.length > 8_000_000) return json({ ok: false, error: "The photo is missing or too big." }, 400);
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  if (!(bytes[0] == 0xff && bytes[1] == 0xd8)) return json({ ok: false, error: "The photo must be a JPEG." }, 400);
  const at = new Date().toISOString(), path = iv.id + "/" + n + "-" + at.replace(/[:.]/g, "") + ".jpg";
  const up = await sb.storage.from("meat-pod").upload(path, bytes, { contentType: "image/jpeg", upsert: true });
  if (up.error) return json({ ok: false, error: "Photo not saved: " + up.error.message });
  const by = String(body.by || "QR code").slice(0, 60);
  const old = ent?.pod;
  if (old?.path) return json({ ok: false, error: "This delivery already has its photo. It can't be changed." }, 409);
  const pod: any = { path, at, by };
  if (old && !old.path && old.manual) pod.marked = { by: old.by, at: old.at, note: old.note || "" }; // b913: was marked delivered by office first
  if (old?.mail) pod.mail = old.mail;
  let ship2 = ship.slice();
  if (!ship2.length) ship2 = [{ n: 1, at: iv.deliver_on ? iv.deliver_on + "T12:00:00Z" : at, by: "office", pod }];
  else ship2 = ship2.map((x) => x.n == n ? { ...x, pod } : x);
  const sv = await sb.from("meat_invoices").update({ ship: ship2 }).eq("id", iv.id);
  if (sv.error) return json({ ok: false, error: "Photo saved, but not linked to the order: " + sv.error.message });
  // email the customer (once per delivery)
  if (pod.mail) return json({ ok: true, n, mailed: false, note: "New photo saved. The customer was already emailed for this delivery." });
  const to = String(acc?.email || "").split(/[,;\s]+/).filter((x) => /@/.test(x)), cc = String(acc?.cc || "").split(/[,;\s]+/).filter((x) => /@/.test(x));
  if (!to.length) return json({ ok: true, n, mailed: false, note: "Photo saved. Not emailed: this customer has no email." });
  const user = Deno.env.get("MEAT_SMTP_USER"), pass = Deno.env.get("MEAT_SMTP_PASS");
  if (!user || !pass) return json({ ok: true, n, mailed: false, note: "Photo saved. Not emailed: the ar@ mailbox is not connected." });
  const esc = (x: unknown) => String(x ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" } as any)[c]);
  const when = new Date(at).toLocaleString("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  const part = info.count > 1 || rest ? " (delivery " + n + ")" : "";
  const restTxt = rest ? "This was part of your order. The rest of your order will come later." : "";
  const html = '<div style="font:15px Arial,sans-serif;color:#111;max-width:600px"><h2 style="margin:0 0 8px">Your order was delivered' + esc(part) + '</h2><p>' + esc(acc?.name) + ' · ' + esc(when) + (iv.status === "sent" && iv.inv_no ? " · Invoice #" + esc(iv.inv_no) : "") + '</p>' +
    (items.length ? '<table style="border-collapse:collapse;width:100%">' + items.map((x: any) => '<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">' + esc(x.name) + '</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">' + esc(x.q) + "</td></tr>").join("") + "</table>" : "") +
    (restTxt ? '<p style="color:#b42318;font-weight:bold">' + esc(restTxt) + "</p>" : "") + '<p>The delivery photo is attached.</p><p>Thank you,<br>Satmar Meats</p></div>';
  const text = "Your order was delivered" + part + "\n" + (acc?.name || "") + " · " + when + "\n\n" + items.map((x: any) => "- " + x.name + ": " + x.q).join("\n") + (restTxt ? "\n\n" + restTxt : "") + "\n\nThe delivery photo is attached.\nThank you,\nSatmar Meats";
  try {
    const nm = (await import("npm:nodemailer@6.9.14")).default;
    const tr = nm.createTransport({ host: Deno.env.get("MEAT_SMTP_HOST") || "smtp.office365.com", port: Number(Deno.env.get("MEAT_SMTP_PORT") || 587), secure: false, requireTLS: true, auth: { user, pass }, connectionTimeout: 15000, socketTimeout: 30000 });
    await tr.sendMail({ from: '"Satmar Meats" <' + (Deno.env.get("MEAT_SMTP_FROM") || user) + ">", to, cc: cc.length ? cc : undefined, subject: "Your order was delivered" + part + " · Satmar Meats", html: meatLogo(html), text, attachments: [{ filename: "delivery-photo.jpg", content: (await import("node:buffer")).Buffer.from(bytes), contentType: "image/jpeg" }] });
    pod.mail = new Date().toISOString();
    await sb.from("meat_invoices").update({ ship: ship2.map((x) => x.n == n ? { ...x, pod } : x) }).eq("id", iv.id);
    return json({ ok: true, n, mailed: true });
  } catch (e) { return json({ ok: true, n, mailed: false, note: "Photo saved, but the email was not sent: " + String((e as Error).message || e).slice(0, 150) }); }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "content-type": "application/json" } });
  try {
    if (req.headers.get("x-meat-pod")) { const pb = await req.json().catch(() => ({})); return await meatPod(pb, json); }
    const me = await who(req);
    if (!me.ok) return json({ error: (me as any).why || "not allowed" }, 403);
    const body = await req.json().catch(() => ({}));
    if ((me as any).cron && body.mode !== "meathold3" && body.mode !== "smsauto") return json({ error: "not allowed" }, 403);

    // ---- mode "photo": copy ONE picture when somebody opens it (any signed-in person with the Customers page) ----
    if (body.mode === "photo") {
      if (!me.customers) return json({ ok: false, error: "not allowed" }, 403);
      const idx = Number(body.idx) || 0;
      const { data: d } = await sb.from("deliveries").select("order_id,photo_urls,photo_paths").eq("order_id", String(body.order_id || "")).maybeSingle();
      if (!d || !(d.photo_urls || [])[idx]) return json({ ok: false, error: "no such picture" }, 404);
      const paths: string[] = [...(d.photo_paths || [])];
      if (paths[idx] && paths[idx] !== "-") return json({ ok: true, path: paths[idx] });
      const p = await savePhoto(d.order_id, idx, d.photo_urls[idx], 25000);
      if (p) { paths[idx] = p; await sb.from("deliveries").update({ photo_paths: paths }).eq("order_id", d.order_id); }
      return json({ ok: true, path: p || "", info: p ? "" : photoInfo });
    }
    if (!me.owner && body.mode !== "sendinvoice" && body.mode !== "sendmeat" && body.mode !== "meathold" && body.mode !== "meathold3" && !((me as any).cron && body.mode === "smsauto")) return json({ error: "not allowed" }, 403);
    // ---- mode "probe": owner only, read only. Sends the given extra search fields to Scanovator to learn what it accepts (e.g. a date filter without phones). Returns counts and field names only. ----
    if (body.mode === "probe") {
      const r = await fetch(body.list ? "https://api.scanovator.com/v2/orders/list" : API, { method: "POST", headers: { Authorization: "Bearer " + Deno.env.get("SCANOVATOR_TOKEN"), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ store_id: STORE_ID, store_code: STORE_CODE, ...(body.list ? {} : { page: 1, limit: 5 }), ...(body.q || {}) }) });
      const j = await r.json().catch(() => ({}));
      const d = Array.isArray(j.data) ? j.data : [];
      if (body.list) { const cf = d[0] && d[0].custom_fields && typeof d[0].custom_fields === "object" ? Object.keys(d[0].custom_fields) : []; return json({ ok: true, status: r.status, message: String(j.message || "").slice(0, 200), errors: JSON.stringify(j.errors || {}).slice(0, 500), n: d.length, top: Object.keys(j), cursor: j.next_cursor ? "yes" : (j.pagination ? JSON.stringify(j.pagination).slice(0, 160) : "no"), created: d.slice(0, 5).map((o: any) => o.createdAtIso), delivered: d.slice(0, 5).map((o: any) => o.actually_delivered), cf, hasApp: d.filter((o: any) => o.custom_fields && (o.custom_fields["Application ID"] || o.custom_fields["application_id"])).length, keys: d[0] ? Object.keys(d[0]).slice(0, 40) : [] }); }
      return json({ ok: true, status: r.status, message: String(j.message || "").slice(0, 200), errors: JSON.stringify(j.errors || {}).slice(0, 400), n: d.length, pagination: j.pagination || null, created: d.map((o: any) => o.createdAtIso), delivered: d.map((o: any) => o.actually_delivered), keys: d[0] ? Object.keys(d[0]).join(",") : "" });
    }
    // ---- mode "listsync": owner only. Scanovator's list endpoint (POST /v2/orders/list): every order that changed since the last run, 100 per page, followed by cursor. No phone number needed. An order is saved only when it carries our Application ID (uploaded orders); point-of-sale orders never do. The box letters come from "case description". ----
    if (body.mode === "listsync") {
      const ik = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const byRef = new Map<string, any>(); const dupRef = new Set<string>();
      const exR = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " "); const byExR = new Map<string, any>(); const dupExR = new Set<string>();   // b783: exact ID first
      for (let f = 0; ; f += 1000) { const { data } = await sb.from("customers").select("id,agency_ref,food,hh,area,middleton,base").range(f, f + 999); (data || []).forEach((c: any) => { const e = exR(c.agency_ref); if (e) { if (byExR.has(e)) dupExR.add(e); else byExR.set(e, c); } const k = ik(c.agency_ref); if (!k) return; if (byRef.has(k)) dupRef.add(k); else byRef.set(k, c); }); if ((data || []).length < 1000) break; }
      let cursor: string | null = body.cursor ? String(body.cursor) : null; let since = "";
      if (!cursor) {
        const st = await sb.from("app_settings").select("value").eq("key", "list_since").maybeSingle();
        since = String((st.data as any)?.value?.since || "");
        if (!since || body.reset === true) {   // first run (or reset): from Monday 00:00 New York of this week
          const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
          const g = (t: string) => parts.find((x) => x.type === t)!.value;
          const back = ({ Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 } as Record<string, number>)[g("weekday")];
          const d = new Date(Date.UTC(Number(g("year")), Number(g("month")) - 1, Number(g("day")) - back, 12));
          since = new Date(nyIso(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")} 00:00:00`)!).toISOString();
        }
      }
      let read = 0, uploaded = 0, matched = 0, saved = 0, pages = 0; let through = ""; let more = false; let next: string | null = null;
      const caseCnt: Record<string, number> = {}; const ex: string[] = [];
      while (pages < 8) {
        const r = await fetch("https://api.scanovator.com/v2/orders/list", { method: "POST", headers: { Authorization: "Bearer " + Deno.env.get("SCANOVATOR_TOKEN"), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ store_id: STORE_ID, store_code: STORE_CODE, ...(cursor ? { cursor } : { changed_since: since }) }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return json({ ok: false, error: "Scanovator list " + r.status + ": " + String(j?.message || "") + " " + JSON.stringify(j?.errors || {}).slice(0, 200) }, 502);
        pages++;
        const rows: any[] = [];
        for (const o of (Array.isArray(j.data) ? j.data : [])) {
          read++;
          let app = "", cs = ""; const cf = o.custom_fields && typeof o.custom_fields === "object" ? o.custom_fields : {};
          for (const [k, v] of Object.entries(cf)) { const nk = ik(k); if ((nk === "applicationid" || (nk === "onlineorderid" && !app)) && v) app = String(v); if (nk === "casedescription" && v) cs = String(v); }
          if (!app && String(o.online_order_id ?? "").trim()) app = String(o.online_order_id).trim();   // the built-in online_order_id column also carries our ID
          if (!app) continue;   // not an uploaded order (point of sale): never saved
          uploaded++;
          const cx = dupExR.has(exR(app)) ? undefined : byExR.get(exR(app)), c = cx || byRef.get(ik(app));
          if (!c || (!cx && dupRef.has(ik(app)))) { if (ex.length < 5) ex.push(app.slice(0, 4) + "…"); continue; }
          matched++;
          const letters = cs ? cs.split(/[^A-Za-z0-9]+/).filter(Boolean).map((x) => x.toUpperCase()).join(" ") : "";
          if (letters) { const c0 = letters.split(" ")[0].slice(0, 4); caseCnt[c0] = (caseCnt[c0] || 0) + 1; }
          const delivered = nyIso(o.actually_delivered) || ((o.photos || []).length && o.createdAtIso ? new Date(o.createdAtIso).toISOString() : null);
          rows.push({
            order_id: String(o.order_id), customer_id: c.id, week_label: label(delivered || o.createdAtIso), driver: String(o.driver_name || o.driver_string || ""),
            delivered_at: delivered, route_started: nyIso(o.route_started), receipt_url: o.receipt_url ? https(o.receipt_url) : "", driver_note: String(o.driver_notes || "").trim().slice(0, 500),
            photo_urls: (o.photos || []).map(String).filter(Boolean).map(https), synced_at: new Date().toISOString(),
            snap: { food: c.food, hh: c.hh, area: c.area, mid: c.middleton, base: c.base, boxes: letters ? letters.split(" ").length : (Number(o.total_boxes) || 0), ...(letters ? { letters } : {}) },
          });
        }
        if (rows.length) {
          const oids = rows.map((r2) => r2.order_id); const hv = new Map<string, any>();
          const hr: any = await sb.from("deliveries").select("order_id,photo_paths,snap").in("order_id", oids); (hr.data || []).forEach((h: any) => hv.set(h.order_id, h));
          for (const r2 of rows) { const h = hv.get(r2.order_id); r2.photo_paths = ((h && h.photo_paths) || []).slice(0, r2.photo_urls.length); if (h && h.snap) r2.snap = { ...h.snap, boxes: r2.snap.boxes, ...(r2.snap.letters ? { letters: r2.snap.letters } : {}) }; }
          const { error: e2 } = await sb.from("deliveries").upsert(rows, { onConflict: "order_id" }); if (e2) throw e2; saved += rows.length;
        }
        const pg = j.pagination || {}; if (pg.listed_through) through = String(pg.listed_through);
        more = !!pg.has_more && !!pg.next_cursor; cursor = more ? String(pg.next_cursor) : null;
        if (!more) break;
      }
      next = more ? cursor : null;
      if (!next) { const t = through ? new Date(new Date(through).getTime() - 5 * 60e3).toISOString() : new Date(Date.now() - 10 * 60e3).toISOString(); await sb.from("app_settings").upsert({ key: "list_since", value: { since: t, at: new Date().toISOString() } }, { onConflict: "key" }); }
      return json({ ok: true, read, uploaded, matched, saved, pages, next, since: since || null, cases: caseCnt, unmatched_examples: ex });
    }
    // ---- mode "scan" / "scanauto": owner only. Fetches orders one by one by ORDER NUMBER (no phone needed; Middleton orders are uploaded without a phone). Uploaded orders carry an Application ID (point-of-sale orders do not): those are matched to the customer by that ID, and the box letters come from "case description". ----
    // "scan" = a range given by the caller (save:true to store, otherwise counts only). "scanauto" = what the hourly sync runs: new order numbers after the saved cursor + orders still waiting for their delivery.
    if (body.mode === "scan" || body.mode === "scanauto") {
      const ik = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const byRef = new Map<string, any>(); const dupRef = new Set<string>();
      const exR = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " "); const byExR = new Map<string, any>(); const dupExR = new Set<string>();   // b783: exact ID first
      for (let f = 0; ; f += 1000) { const { data } = await sb.from("customers").select("id,agency_ref,food,hh,area,middleton,base").range(f, f + 999); (data || []).forEach((c: any) => { const e = exR(c.agency_ref); if (e) { if (byExR.has(e)) dupExR.add(e); else byExR.set(e, c); } const k = ik(c.agency_ref); if (!k) return; if (byRef.has(k)) dupRef.add(k); else byRef.set(k, c); }); if ((data || []).length < 1000) break; }
      let ids: number[] = []; let save = body.save === true; let cursorFrom = 0;
      if (body.mode === "scan") {
        const from = Number(body.from), to = Number(body.to);
        if (!(from > 0) || !(to >= from) || to - from > 600) return json({ ok: false, error: "range up to 600 order numbers" });
        for (let i = from; i <= to; i++) ids.push(i);
      } else {
        save = true;
        const st = await sb.from("app_settings").select("value").eq("key", "scan_cursor").maybeSingle();
        let cur = Number((st.data as any)?.value?.hi) || 0;
        if (!cur) { const t = await sb.from("deliveries").select("order_id").gte("delivered_at", new Date(Date.now() - 6 * 864e5).toISOString()).limit(1000); cur = Math.max(0, ...((t.data || []).map((x: any) => Number(x.order_id) || 0))); }
        cursorFrom = cur;
        for (let i = cur + 1; i <= cur + 600; i++) ids.push(i);
        const w = await sb.from("deliveries").select("order_id").is("delivered_at", null).gte("synced_at", new Date(Date.now() - 10 * 864e5).toISOString()).limit(500);
        for (const x of (w.data || [])) { const n = Number(x.order_id); if (n > 0 && n <= cur) ids.push(n); }
      }
      const days: Record<string, any> = {}; const caseCnt: Record<string, number> = {}; const ex: string[] = [];
      let found = 0, maxF = 0; const rows: any[] = [];
      let next = 0;
      const one = async (id: number) => {
        const r = await fetch(API, { method: "POST", headers: { Authorization: "Bearer " + Deno.env.get("SCANOVATOR_TOKEN"), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ store_id: STORE_ID, store_code: STORE_CODE, order_id: String(id), page: 1, limit: 1 }) });
        const j = await r.json().catch(() => ({})); const o = Array.isArray(j.data) ? j.data[0] : null; if (!o) return;
        found++; if (id > maxF) maxF = id;
        const day = String(o.createdAtIso || "").slice(5, 10) || "?"; const d = days[day] || (days[day] = { orders: 0, uploaded: 0, matched: 0, delivered: 0, noPhone: 0 });
        d.orders++;
        let app = "", cs = ""; const cf = o.custom_fields && typeof o.custom_fields === "object" ? o.custom_fields : {};
        for (const [k, v] of Object.entries(cf)) { const nk = ik(k); if ((nk === "applicationid" || (nk === "onlineorderid" && !app)) && v) app = String(v); if (nk === "casedescription" && v) cs = String(v); }
          if (!app && String(o.online_order_id ?? "").trim()) app = String(o.online_order_id).trim();   // the built-in online_order_id column also carries our ID
        if (!String(o.phone || o.cell1 || o.cell2 || "").trim()) d.noPhone++;
        if (String(o.actually_delivered || "").trim()) d.delivered++;
        if (!app) return;   // not an uploaded order (point of sale): never saved
        d.uploaded++;
        const cx = dupExR.has(exR(app)) ? undefined : byExR.get(exR(app)), c = cx || byRef.get(ik(app));
        if (!c || (!cx && dupRef.has(ik(app)))) { if (ex.length < 5) ex.push(app.slice(0, 4) + "…"); return; }
        d.matched++;
        const letters = cs ? cs.split(/[^A-Za-z0-9]+/).filter(Boolean).map((x) => x.toUpperCase()).join(" ") : "";
        if (letters) { const c0 = letters.split(" ")[0].slice(0, 4); caseCnt[c0] = (caseCnt[c0] || 0) + 1; }
        const delivered = nyIso(o.actually_delivered) || ((o.photos || []).length && o.createdAtIso ? new Date(o.createdAtIso).toISOString() : null);
        rows.push({
          order_id: String(o.order_id), customer_id: c.id, week_label: label(delivered || o.createdAtIso), driver: String(o.driver_name || o.driver_string || ""),
          delivered_at: delivered, route_started: nyIso(o.route_started), receipt_url: o.receipt_url ? https(o.receipt_url) : "", driver_note: String(o.driver_notes || "").trim().slice(0, 500),
          photo_urls: (o.photos || []).map(String).filter(Boolean).map(https), synced_at: new Date().toISOString(),
          snap: { food: c.food, hh: c.hh, area: c.area, mid: c.middleton, base: c.base, boxes: letters ? letters.split(" ").length : (Number(o.total_boxes) || 0), ...(letters ? { letters } : {}) },
        });
      };
      const worker = async () => { while (true) { const k = next++; if (k >= ids.length) return; try { await one(ids[k]); } catch (_e) { /* skip */ } } };
      await Promise.all(Array.from({ length: 10 }, worker));
      let saved = 0;
      if (save && rows.length) {
        const oids = rows.map((r) => r.order_id);
        const hv = new Map<string, any>();
        for (let i = 0; i < oids.length; i += 200) { const hr: any = await sb.from("deliveries").select("order_id,photo_paths,snap").in("order_id", oids.slice(i, i + 200)); (hr.data || []).forEach((h: any) => hv.set(h.order_id, h)); }
        for (const r of rows) { const h = hv.get(r.order_id); r.photo_paths = ((h && h.photo_paths) || []).slice(0, r.photo_urls.length); if (h && h.snap) r.snap = { ...h.snap, boxes: r.snap.boxes, ...(r.snap.letters ? { letters: r.snap.letters } : {}) }; }
        for (let i = 0; i < rows.length; i += 200) { const { error: e2 } = await sb.from("deliveries").upsert(rows.slice(i, i + 200), { onConflict: "order_id" }); if (e2) throw e2; saved += Math.min(200, rows.length - i); }
      }
      let cursor: number | null = null;
      if (body.mode === "scanauto") {
        // move on only as far as an order was really found; jump a long empty stretch only when a newer order is already known (other stores use the same numbers)
        const t = await sb.from("deliveries").select("order_id").gte("synced_at", new Date(Date.now() - 3 * 864e5).toISOString()).limit(1000);
        const known = Math.max(0, ...((t.data || []).map((x: any) => (/^\d+$/.test(String(x.order_id)) ? Number(x.order_id) : 0))));
        cursor = Math.max(cursorFrom, maxF); if (!maxF && known > cursorFrom + 600) cursor = cursorFrom + 600;
        await sb.from("app_settings").upsert({ key: "scan_cursor", value: { hi: cursor, at: new Date().toISOString() } }, { onConflict: "key" });
      }
      return json({ ok: true, scanned: ids.length, found, maxF, saved, cursor, days, cases: caseCnt, unmatched_examples: ex });
    }
    // ---- mode "lookup": owner only. Shows the raw Scanovator orders (all simple fields) for a few phone numbers. Read only. ----
    if (body.mode === "lookup") {
      const ph = body.raw ? (Array.isArray(body.phones) ? body.phones : []).map((x: unknown) => String(x)).slice(0, 5) : (Array.isArray(body.phones) ? body.phones : []).map((x: unknown) => digits(x)).filter((x: string) => x.length === 10).slice(0, 5);
      if (!ph.length) return json({ ok: false, error: "no phones" });
      const j = await search(ph, 1);
      const orders = (j.data || []).slice(0, 12).map((o: any) => { const r: Record<string, string> = {}; for (const [k, v] of Object.entries(o)) { if (v === null || v === undefined) continue; const t = typeof v === "object" ? JSON.stringify(v) : String(v); if (t !== "" && t !== "{}" && t !== "[]") r[k] = t.slice(0, typeof v === "object" ? 600 : 60); } return r; });
      return json({ ok: true, count: (j.data || []).length, orders });
    }
    // ---- modes "optstatus" / "optsetkey": owner only. Is the OptimoRoute key saved, and save a new one (never sent back to the page). ----
    if (body.mode === "optstatus") return json({ ok: true, hasKey: !!(await optKey()) });
    if (body.mode === "optsetkey") {
      const k = String(body.key || "").trim();
      if (!k) return json({ ok: false, error: "Paste the key first." });
      const { error } = await sb.from("server_secrets").upsert({ name: "optimoroute_key", value: k, updated_at: new Date().toISOString() });
      if (error) return json({ ok: false, error: error.message });
      return json({ ok: true });
    }
    // ---- mode "optfind": owner only. Read only. For a few phones / words, shows the OptimoRoute orders (this week) and whether each one is finished. ----
    if (body.mode === "optfind") {
      const key = await optKey();
      if (!key) return json({ ok: false, error: "Secret OPTIMOROUTE_KEY is not set." });
      const K = encodeURIComponent(key), days = Math.min(Math.max(Number(body.days) || 10, 1), 30), iso = (d: Date) => d.toISOString().slice(0, 10);
      const phs = (Array.isArray(body.phones) ? body.phones : []).map((x: unknown) => digits(x)).filter((x: string) => x.length === 10).slice(0, 6);
      const words = (Array.isArray(body.words) ? body.words : []).map((x: unknown) => String(x).toLowerCase()).filter((x: string) => x.length >= 3).slice(0, 6);
      const sr = await fetch("https://api.optimoroute.com/v1/search_orders?key=" + K, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dateRange: { from: iso(new Date(Date.now() - days * 864e5)), to: iso(new Date(Date.now() + 864e5)) }, includeOrderData: true, includeScheduleInformation: true }) });
      const sj: any = await sr.json().catch(() => ({}));
      if (!sj.success) return json({ ok: false, error: "search_orders: " + (sj.code || sr.status) });
      const list: any[] = (sj.orders || []).filter((o: any) => o && o.id);
      const hit = list.filter((o: any) => { const od = o.data || o, t = String((od.location && od.location.locationName) || "") + " " + String(od.orderNo || ""); return phs.includes(digits(od.phone)) || words.some((w: string) => t.toLowerCase().includes(w)); }).slice(0, 12);
      const out: any[] = [];
      for (const o of hit) {
        const od = o.data || o;
        const cr = await fetch("https://api.optimoroute.com/v1/get_completion_details?key=" + K, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orders: [{ id: String(o.id) }] }) });
        const cj: any = await cr.json().catch(() => ({}));
        const c = cj.orders && cj.orders[0], d = c && c.data;
        out.push({ orderNo: String(od.orderNo || "").slice(0, 60), name: String((od.location && od.location.locationName) || "").slice(0, 40), date: String(od.date || ""), driver: String((o.scheduleInformation && o.scheduleInformation.driverName) || ""), status: d ? String(d.status) : "no details", end: d && d.endTime ? String(d.endTime.utcTime || "") : "", pictures: d && d.form && d.form.images ? d.form.images.length : 0 });
      }
      return json({ ok: true, searched: list.length, found: hit.length, orders: out });
    }
    // ---- mode "optsync": owner only. Reads OptimoRoute (Motty's delivery system: BP / Monsey / Monroe), matches each order to a customer by phone + name, and saves finished deliveries (time, driver, pictures) in the same table as the Scanovator ones. ----
    if (body.mode === "optsync") {
      const key = await optKey();
      if (!key) return json({ ok: false, error: "Secret OPTIMOROUTE_KEY is not set in Supabase (Edge Functions > Secrets)." });
      const K = encodeURIComponent(key), days = Math.min(Math.max(Number(body.days) || 7, 1), 30);
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      const sr = await fetch("https://api.optimoroute.com/v1/search_orders?key=" + K, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dateRange: { from: iso(new Date(Date.now() - days * 864e5)), to: iso(new Date(Date.now() + 864e5)) }, includeOrderData: true, includeScheduleInformation: true }) });
      const sj: any = await sr.json().catch(() => ({}));
      if (!sj.success) return json({ ok: false, error: "OptimoRoute search_orders: " + (sj.code || sr.status) + " " + String(sj.message || "").slice(0, 200) });
      const list: any[] = (sj.orders || []).filter((o: any) => o && o.id);
      // finished orders: ask in batches by id (order numbers are not unique there)
      const done = new Map<string, any>();
      for (let i = 0; i < list.length; i += 100) {
        const ids = list.slice(i, i + 100).map((o: any) => ({ id: String(o.id) }));
        const cr = await fetch("https://api.optimoroute.com/v1/get_completion_details?key=" + K, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orders: ids }) });
        const cj: any = await cr.json().catch(() => ({}));
        (cj.orders || []).forEach((c: any, n: number) => { if (c && c.success && c.data) done.set(String(c.id || ids[n].id), c.data); });
      }
      // customers (active) indexed by phone
      const cust: any[] = [];
      for (let f = 0; ; f += 1000) {
        const { data, error } = await sb.from("customers").select("id,agency_ref,name,phone,cell,food,hh,area,middleton,base").eq("active", true).order("id").range(f, f + 999);
        if (error) throw error; cust.push(...(data || [])); if (!data || data.length < 1000) break;
      }
      const byPh = new Map<string, any[]>();
      for (const c of cust) for (const p of [digits(c.phone), digits(c.cell)]) if (p.length === 10) { const a = byPh.get(p) || []; if (!a.includes(c)) a.push(c); byPh.set(p, a); }
      const ikO = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const byRefO = new Map<string, any>(), dupO = new Set<string>();
      for (const c of cust) { const k = ikO(c.agency_ref); if (!k) continue; if (byRefO.has(k)) dupO.add(k); else byRefO.set(k, c); }
      for (const k of dupO) byRefO.delete(k);
      const idsIn = (t: unknown) => { const x = String(t ?? ""), out = new Set<string>(); for (const m of x.matchAll(/[a-z]{2,4}\s*[-#]?\s*\d{2,}[a-z]?/gi)) out.add(ikO(m[0])); return [...out]; };
      const wset = (t: unknown) => new Set(String(t ?? "").toLowerCase().split(/[^a-z\u0590-\u05ff]+/).filter((w) => w.length >= 3));
      let unmatched = 0, notdone = 0; const ex: string[] = [], rows: any[] = [];
      for (const o of list) {
        const d = done.get(String(o.id));
        if (!d || d.status !== "success") { notdone++; continue; }
        const od = o.data || o, ph = digits(od.phone), nm = wset((od.location && od.location.locationName) || od.orderNo);
        const cands = (byPh.get(ph) || []).map((c) => ({ c, n: [...wset(c.name)].filter((w) => nm.has(w)).length })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
        let c0: any = null;
        if (cands.length && !(cands.length > 1 && cands[0].n === cands[1].n)) c0 = cands[0].c;
        else if (!cands.length) { const hits = [...new Set(idsIn(od.orderNo).map((k) => byRefO.get(k)).filter(Boolean))]; if (hits.length === 1) c0 = hits[0]; }
        if (!c0) { unmatched++; if (ex.length < 5) ex.push(String(od.orderNo || "").slice(0, 40)); continue; }
        if (Array.isArray(body.areas) && !body.areas.includes(String(c0.area))) continue; // the BP and the upstate checks run on their own times
        const c = c0, end = d.endTime && d.endTime.utcTime ? new Date(String(d.endTime.utcTime) + "Z").toISOString() : null;
        if (!end) { notdone++; continue; }
        const urls = ((d.form && d.form.images) || []).map((x: any) => String(x.url || "")).filter(Boolean);
        rows.push({ order_id: "opt:" + o.id, customer_id: c.id, week_label: label(end), driver: String((o.scheduleInformation && o.scheduleInformation.driverName) || ""), delivered_at: end, route_started: d.startTime && d.startTime.utcTime ? new Date(String(d.startTime.utcTime) + "Z").toISOString() : null, receipt_url: d.tracking_url ? String(d.tracking_url) : "", photo_urls: urls, synced_at: new Date().toISOString(), snap: { food: c.food, hh: c.hh, area: c.area, mid: c.middleton, base: c.base, boxes: Number(od.load2) || 1 } });
      }
      if (body.dry) return json({ ok: true, dry: true, orders: list.length, finished: done.size, would_save: rows.length, unmatched, not_finished: notdone, unmatched_examples: ex, sample: rows.slice(0, 3).map((r) => ({ delivered_at: r.delivered_at, driver: r.driver, week: r.week_label, pictures: r.photo_urls.length, area: r.snap.area, food: r.snap.food })) });
      // keep pictures already stored; store new ones (a few per run) so they do not expire
      let photos = 0;
      if (rows.length) {
        const ids = rows.map((r) => r.order_id), have = new Map<string, string[]>();
        for (let i = 0; i < ids.length; i += 200) { const { data: ex2 } = await sb.from("deliveries").select("order_id,photo_paths").in("order_id", ids.slice(i, i + 200)); (ex2 || []).forEach((x: any) => have.set(String(x.order_id), x.photo_paths || [])); }
        for (const r of rows) {
          const paths: string[] = [...(have.get(r.order_id) || [])].slice(0, r.photo_urls.length);
          for (let n = 0; n < r.photo_urls.length && photos < 25; n++) {
            if (paths[n]) continue;
            try {
              const rr = await fetch(r.photo_urls[n]); const type = rr.headers.get("content-type") || "";
              if (!rr.ok || !type.startsWith("image/")) { await rr.body?.cancel(); continue; }
              const path = `${r.order_id.replace(":", "-")}/${n}.${type.includes("png") ? "png" : "jpg"}`;
              const { error } = await sb.storage.from("pods").upload(path, await rr.arrayBuffer(), { contentType: type, upsert: true });
              if (!error) { paths[n] = path; photos++; }
            } catch (_) { /* try again next time */ }
          }
          r.photo_paths = paths;
        }
        let up = await sb.from("deliveries").upsert(rows, { onConflict: "order_id" });
        if (up.error) { const r2 = rows.map((r) => { const { snap, ...rest } = r; return rest; }); up = await sb.from("deliveries").upsert(r2, { onConflict: "order_id" }); }
        if (up.error) return json({ ok: false, error: "could not save: " + up.error.message });
      }
      return json({ ok: true, orders: list.length, finished: done.size, saved: rows.length, unmatched, not_finished: notdone, photos_stored: photos, unmatched_examples: ex });
    }
    // ---- mode "optlook": owner only. Shows what OptimoRoute (Motty's delivery system for BP / Monsey / Monroe) sends: a few orders and their completion details. ----
    if (body.mode === "optlook") {
      const key = await optKey();
      if (!key) return json({ ok: false, error: "Secret OPTIMOROUTE_KEY is not set in Supabase (Edge Functions > Secrets)." });
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      const days = Math.min(Math.max(Number(body.days) || 7, 1), 30), to = new Date(), from = new Date(Date.now() - days * 864e5);
      const cut = (o: any): any => { const r: Record<string, string> = {}; for (const [k, v] of Object.entries(o || {})) { if (v === null || v === undefined) continue; const t = typeof v === "object" ? JSON.stringify(v) : String(v); if (t !== "" && t !== "{}" && t !== "[]") r[k] = t.slice(0, typeof v === "object" ? 700 : 80); } return r; };
      try {
        const sr = await fetch("https://api.optimoroute.com/v1/search_orders?key=" + encodeURIComponent(key), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dateRange: { from: iso(from), to: iso(to) }, includeOrderData: true, includeScheduleInformation: true }) });
        const sj: any = await sr.json().catch(() => ({}));
        if (!sj.success) return json({ ok: false, error: "search_orders: " + (sj.code || sr.status) + " " + String(sj.message || "").slice(0, 200) });
        const list: any[] = sj.orders || [];
        const nos = list.map((o: any) => String((o.data && o.data.orderNo) || o.orderNo || "")).filter(Boolean).slice(0, 3);
        // Delivery details: try the known ways of asking and show the raw answer of each, so one press tells us which works.
        const comp: any[] = [], K = encodeURIComponent(key), ids = list.slice(0, 3).map((o: any) => String(o.id || "")).filter(Boolean);
        const tryOne = async (label: string, url: string, init?: any) => {
          try { const r = await fetch(url, init); const t = await r.text(); comp.push({ attempt: label, http: String(r.status), body: t.slice(0, 1500) }); } catch (e) { comp.push({ attempt: label, error: String((e as any)?.message || e) }); }
        };
        if (nos.length) {
          await tryOne("GET orderNo", "https://api.optimoroute.com/v1/get_completion_details?key=" + K + nos.map((n) => "&orderNo=" + encodeURIComponent(n)).join(""));
          await tryOne("POST orders[orderNo]", "https://api.optimoroute.com/v1/get_completion_details?key=" + K, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orders: nos.map((n) => ({ orderNo: n })) }) });
        }
        if (ids.length) await tryOne("POST orders[id]", "https://api.optimoroute.com/v1/get_completion_details?key=" + K, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orders: ids.map((n) => ({ id: n })) }) });
        return json({ ok: true, count: list.length, orders: list.slice(0, 3).map((o: any) => cut({ ...o, ...(o.data || {}), data: undefined })), completion: comp });
      } catch (e) { return json({ ok: false, error: String((e as any)?.message || e) }); }
    }
    // ---- modes "sms*": owner only. Sunday household text through Dataphone (key stored in server_secrets, never sent to the page). ----
    if (typeof body.mode === "string" && body.mode.startsWith("sms")) {
      const DP = "https://api.dataphone.cloud/messages";
      const getSec = async (n: string) => { const { data } = await sb.from("server_secrets").select("value").eq("name", n).maybeSingle(); return String(data?.value || ""); };
      const setSec = async (n: string, v: string) => { await sb.from("server_secrets").upsert({ name: n, value: v, updated_at: new Date().toISOString() }); };
      const e164 = (x: string) => { let d = String(x || "").replace(/\D/g, ""); if (d.length === 11 && d[0] === "1") d = d.slice(1); return d.length === 10 ? "+1" + d : ""; };
      const numsOf = (x: string) => String(x || "").split(/[\/,;|\n]+|\s{2,}|\s+or\s+/i).map(e164).filter(Boolean);
      const nyDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
      // b929 (owner, Dec 27): after the household text goes out (by hand or Auto), or the Auto send is held back, email a short report.
      // To: sms_report (default dov@satmarmeat.com). From the regular mailbox (SMTP_USER). Counts only, no names or numbers.
      const smsReport = async (subject: string, lines: string[]) => {
        try {
          const to = (await getSec("sms_report")) || "dov@satmarmeat.com";
          const u = Deno.env.get("SMTP_USER"), pw = Deno.env.get("SMTP_PASS");
          if (!u || !pw || !to) return "no mailbox";
          const nm = (await import("npm:nodemailer@6.9.14")).default;
          const tr = nm.createTransport({ host: Deno.env.get("SMTP_HOST") || "smtp.office365.com", port: Number(Deno.env.get("SMTP_PORT") || 587), secure: false, requireTLS: true, auth: { user: u, pass: pw }, connectionTimeout: 15000, socketTimeout: 30000 });
          const esc = (x: string) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" } as any)[c]);
          await tr.sendMail({ from: '"Satmar Meats SMS" <' + u + ">", to, subject: subject.slice(0, 200), text: lines.join("\n"), html: '<div style="font:14px Arial,sans-serif;color:#111">' + lines.map((l) => "<p style=\"margin:4px 0\">" + esc(l) + "</p>").join("") + "</div>" });
          return "sent";
        } catch (e) { return "mail error: " + String((e as Error).message || e).slice(0, 120); }
      };
      const DEFAULT_TXT = "Message from Satmar Meat: Your authorize family Size is: {{household}} This is the household size authorized by our system. If this number is incorrect, please contact your agency. The menu for this week will be available on our system Monday at 929-250-1110 Ext. 6. The menu will be updated every Monday. Thank you for contacting the Satmar Meat - SCN Program.";
      const dpFetch = async (path: string, init: any = {}) => {
        const key = await getSec("dataphone_key");
        if (!key) throw new Error("The Dataphone key has not been saved yet.");
        const r = await fetch(DP + path, { ...init, headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json" } });
        const t = await r.text(); let j: any = null; try { j = JSON.parse(t); } catch (_) { /* not json */ }
        return { status: r.status, j, t: t.slice(0, 300) };
      };
      // pick (optional): only customers it returns true for (Text by household size). No SMS rules are the same for every send.
      const build = async (tpl: string, pick?: (c: any) => boolean, tf?: (hh: number) => string) => {
        const rows: any[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await sb.from("customers").select("id,name,phone,cell,no_sms,no_sms_cell,hh,active,agency,base,food,created_at").order("id").range(from, from + 999);
          if (error) throw new Error(error.message);
          rows.push(...(data || [])); if (!data || data.length < 1000) break;
        }
        // A number marked No SMS anywhere (phone or cell, any customer) is never texted, even if it also sits in another field.
        const blockSet = new Set<string>(String(await getSec("sms_block")).split(/[\s,;]+/).map(e164).filter(Boolean));
        for (const c of rows) { if (c.no_sms) numsOf(c.phone).forEach((n) => blockSet.add(n)); if (c.no_sms_cell) numsOf(c.cell).forEach((n) => blockSet.add(n)); }
        const bFound = new Set<string>(), bFlag = new Set<string>();
        const st = { customers: 0, inactive: 0, noHH: 0, noNumber: 0, noSms: 0, numbers: 0, dupNumbers: 0, blockTotal: blockSet.size, blockFound: 0, blockAlreadyFlagged: 0, blockedSkipped: 0 };
        const seen = new Set<string>(); const msgs: { to: string; text: string; name: string; hh: number; agency: string }[] = [];
        for (const c of rows) {
          if (!c.active) { st.inactive++; continue; }
          if (pick && !pick(c)) continue;
          const hh = Number(c.hh) || 0;
          for (const n of numsOf(c.phone)) if (blockSet.has(n)) { bFound.add(n); if (c.no_sms) bFlag.add(n); }
          for (const n of numsOf(c.cell)) if (blockSet.has(n)) { bFound.add(n); if (c.no_sms_cell) bFlag.add(n); }
          if (hh <= 0) { st.noHH++; continue; }
          const to0 = [...(c.no_sms ? [] : numsOf(c.phone)), ...(c.no_sms_cell ? [] : numsOf(c.cell))];
          const to = to0.filter((n) => !blockSet.has(n)); st.blockedSkipped += to0.length - to.length;
          if (!to.length) { (numsOf(c.phone).length || numsOf(c.cell).length) ? st.noSms++ : st.noNumber++; continue; }
          st.customers++;
          for (const n of to) { if (seen.has(n)) { st.dupNumbers++; continue; } seen.add(n); msgs.push({ to: n, text: (tf ? tf(hh) : tpl).split("{{household}}").join(String(hh)), name: c.name, hh, agency: String(c.agency || "") }); }
        }
        st.numbers = msgs.length; st.blockFound = bFound.size; st.blockAlreadyFlagged = bFlag.size;
        return { st, msgs };
      };
      if (body.mode === "smsstatus") {
        const { data: log } = await sb.from("sms_log").select("created_at,kind,label,n_sent,n_invalid,note,by_name").order("created_at", { ascending: false }).limit(8);
        return json({ ok: true, hasKey: !!(await getSec("dataphone_key")), account_id: await getSec("dataphone_account"), from: (await getSec("dataphone_from")) || "+19292501110", defaultText: DEFAULT_TXT, template: await getSec("sms_template"), auto: await getSec("sms_auto"), report: (await getSec("sms_report")) || "dov@satmarmeat.com", monitor: await getSec("sms_monitor"), block: await getSec("sms_block"), log: log || [] });
      }
      if (body.mode === "smssave") {
        const k = String(body.key || "").trim();
        if (k) await setSec("dataphone_key", k);
        if (body.account_id != null) await setSec("dataphone_account", String(body.account_id).trim());
        if (body.block != null) await setSec("sms_block", String(body.block));
        if (body.template != null) await setSec("sms_template", String(body.template));
        if (body.report != null) await setSec("sms_report", String(body.report).trim());
        if (body.auto != null && typeof body.auto === "object") { const a = body.auto as any; await setSec("sms_auto", JSON.stringify({ on: !!a.on, dow: Math.min(6, Math.max(0, Number(a.dow) || 0)), hh: Math.min(23, Math.max(0, Number(a.hh) || 0)), mm: Math.min(59, Math.max(0, Number(a.mm) || 0)), by: String(a.by || ""), at: new Date().toISOString() })); }
        if (body.monitor != null) { const m = String(body.monitor).trim(); await setSec("sms_monitor", m ? e164(m) : ""); }
        if (body.from) await setSec("dataphone_from", e164(body.from) || "+19292501110");
        return json({ ok: true });
      }
      // ---- modes "smstpl" (list the 3 menu templates) / "smstplsave" (rewrite one menu template's text). Only these 3 templates can be changed. Saving a template never sends anything. ----
      const TPLOK = ["1. raw menu", "2. supper menu", "3. shabbos menu"];
      if (body.mode === "smstpl" || body.mode === "smstplsave") {
        const key = await getSec("dataphone_key"), acct = await getSec("dataphone_account");
        if (!key) return json({ ok: false, error: "The Dataphone key has not been saved yet." });
        const B = "https://api.dataphone.cloud/messages/templates", H = { Authorization: "Bearer " + key, Accept: "application/json", "Content-Type": "application/json" };
        const lr = await fetch(B + "?account_id=" + encodeURIComponent(acct), { headers: H }); const lt = await lr.text(); let lj: any = null; try { lj = JSON.parse(lt); } catch (_) { /* */ }
        if (lr.status !== 200) return json({ ok: false, error: "Dataphone said " + lr.status + ": " + lt.slice(0, 200) });
        const all = (Array.isArray(lj) ? lj : (lj?.data || [])) as any[];
        const mine = all.filter((t) => TPLOK.includes(String(t.name || "").trim().toLowerCase()));
        if (body.mode === "smstpl") return json({ ok: true, templates: mine.map((t) => ({ id: t.id, name: t.name, body: t.body })) });
        const t = mine.find((x) => String(x.id) === String(body.id));
        if (!t) return json({ ok: false, error: "Only the Raw, Supper and Shabbos menu templates can be changed from here." });
        const txt = String(body.body || "");
        if (!txt.trim()) return json({ ok: false, error: "The text is empty." });
        const payload: any = { name: t.name, body: txt, description: t.description ?? "", visibility: t.visibility, account_id: t.account_id };
        let last = "";
        for (const m of ["PUT", "PATCH"]) {
          const r = await fetch(B + "/" + encodeURIComponent(t.id), { method: m, headers: H, body: JSON.stringify(payload) });
          const rt = await r.text();
          if (r.status >= 200 && r.status < 300) {
            const chk = await fetch(B + "/" + encodeURIComponent(t.id), { headers: H }); const ct = await chk.text(); let cj: any = null; try { cj = JSON.parse(ct); } catch (_) { /* */ }
            const nb = String((cj?.data || cj || {}).body ?? "");
            return json({ ok: true, method: m, same: nb.replace(/\r/g, "") === txt.replace(/\r/g, ""), name: t.name });
          }
          last = m + " " + r.status + ": " + rt.slice(0, 200);
          if (r.status !== 404 && r.status !== 405) break;
        }
        return json({ ok: false, error: "Dataphone did not save it (" + last + ")" });
      }
      // read-only: look for a templates list in the Dataphone API (names only)
      if (body.mode === "smsprobe") {
        const key = await getSec("dataphone_key"), acct = await getSec("dataphone_account");
        const B = "https://api.dataphone.cloud/messages", paths = [B + "/templates?account_id=" + acct, B + "/templates/" + acct, B + "/accounts/" + acct + "/templates", B + "/sms/" + acct + "/templates", B + "/templates?accountId=" + acct, B + "/sms/dids"];
        const out: any[] = [];
        for (const u of paths) {
          try {
            const r = await fetch(u, { headers: { Authorization: "Bearer " + key, Accept: "application/json" } });
            const t = await r.text(); let j: any = null; try { j = JSON.parse(t); } catch (_) { /* */ }
            const arr = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : null;
            out.push({ u: u.replace(acct, "ACCT"), status: r.status, keys: arr && arr[0] ? Object.keys(arr[0]) : (j ? Object.keys(j) : []), names: arr ? arr.slice(0, 10).map((x: any) => x.name || x.title || x.label || "") : [], text: arr ? "" : t.slice(0, 120) });
          } catch (e) { out.push({ u, error: String((e as Error).message || e) }); }
        }
        return json({ ok: true, out });
      }
      if (body.mode === "smscheck") {
        try {
          const r = await dpFetch("/sms/dids");
          const list = Array.isArray(r.j?.data) ? r.j.data : [];
          const acct = list.map((d: any) => d.account_id || d.accountId).find(Boolean);
          if (acct && !(await getSec("dataphone_account"))) await setSec("dataphone_account", String(acct));
          return json({ ok: r.status === 200, status: r.status, numbers: list.map((d: any) => d.did || d.number || d.phone_number).filter(Boolean), account_found: !!acct, keys_seen: list[0] ? Object.keys(list[0]) : [], error: r.status === 200 ? "" : r.t });
        } catch (e) { return json({ ok: false, error: String((e as Error).message || e) }); }
      }
      // b928 (owner, Dec 27): "smsauto" = the scheduled household text. The owner picks the day and time on the SMS page (sms_auto).
      // It sends the saved message once, at or after that time on that day (New York time). Never twice on a day; if the list is
      // more than 20% bigger or smaller than the last send, it does not send and writes the reason in History (once a day).
      if (body.mode === "smsauto") {
        let A: any = {}; try { A = JSON.parse((await getSec("sms_auto")) || "{}"); } catch (_) { A = {}; }
        if (!A.on) return json({ ok: true, skip: "auto is off" });
        const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
        const g = (t: string) => (parts.find((x) => x.type === t) || { value: "" }).value;
        const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(g("weekday")), mins = (Number(g("hour")) % 24) * 60 + Number(g("minute"));
        if (dow !== Number(A.dow) || mins < Number(A.hh) * 60 + Number(A.mm)) return json({ ok: true, skip: "not the time yet" });
        const { data: dup } = await sb.from("sms_log").select("id,kind").eq("day", nyDay).in("kind", ["send", "auto skipped"]).limit(5);
        if (dup && dup.length) return json({ ok: true, skip: "already done today" });
        const t0 = (await getSec("sms_template")) || DEFAULT_TXT;
        if (!t0.includes("{{household}}")) { await sb.from("sms_log").insert({ kind: "auto skipped", label: "Auto " + nyDay, day: nyDay, n_sent: 0, n_invalid: 0, note: "The saved message has no {{household}}. Nothing was sent.", by_name: "Auto" }); return json({ ok: false, error: "no {{household}}" }); }
        const { msgs } = await build(t0);
        const { data: last } = await sb.from("sms_log").select("n_sent").eq("kind", "send").gt("n_sent", 100).order("created_at", { ascending: false }).limit(1);
        const ln = last && last[0] ? Number(last[0].n_sent) : 0;
        if (!msgs.length || (ln && Math.abs(msgs.length - ln) / ln > 0.2)) { await sb.from("sms_log").insert({ kind: "auto skipped", label: "Auto " + nyDay, day: nyDay, n_sent: 0, n_invalid: 0, note: "Not sent: the list has " + msgs.length + " numbers, last send had " + ln + " (more than 20% different). Check the list and send by hand.", by_name: "Auto" }); const mailed = await smsReport("Household text NOT sent (Auto)", ["Automatic household text · " + nyDay, "Not sent: the list has " + msgs.length.toLocaleString("en-US") + " numbers, last send had " + ln.toLocaleString("en-US") + " (more than 20% different).", "Check the list and send by hand: office.satmarmeat.com → Settings → SMS system"]); return json({ ok: false, error: "size check", now: msgs.length, last: ln, mailed }); }
        body.mode = "smssend"; body.template = t0; body.force = false; delete body.hh; delete body.test_to; (body as any).__auto = 1;
      }
      const tpl = String(body.template || DEFAULT_TXT);
      if (!tpl.includes("{{household}}")) return json({ ok: false, error: "The message must contain {{household}}." });
      if (body.mode === "smspreview") {
        const { st, msgs } = await build(tpl);
        const fmt = (n: string) => "(" + n.slice(2, 5) + ") " + n.slice(5, 8) + "-" + n.slice(8);
        return json({ ok: true, stats: st, samples: msgs.slice(0, 3).map((m) => ({ name: m.name, to: fmt(m.to), text: m.text })), rows: msgs.map((m) => [m.name, m.agency, fmt(m.to), m.hh]) });
      }
      if (body.mode === "smssend") {
        const from = (await getSec("dataphone_from")) || "+19292501110";
        const acct = await getSec("dataphone_account");
        if (!acct) return json({ ok: false, error: "The Dataphone account ID is missing. Press 'Check connection' first." });
        const test = body.test_to ? e164(String(body.test_to)) : "";
        if (body.test_to && !test) return json({ ok: false, error: "That test phone number is not valid." });
        // body.hh = {box:[1,2], meals:[], who:"all"|"new", text}: the "Text by household size" send
        const H = body.hh && typeof body.hh === "object" ? body.hh : null;
        const hhTxt = H ? String(H.text || "").trim() : "";
        if (H && !hhTxt) return json({ ok: false, error: "The message is empty." });
        const hn = (a: unknown) => (Array.isArray(a) ? a : []).map(Number).filter((n) => n >= 1 && n <= 10);
        const hb = H ? hn(H.box) : [], hm = H ? hn(H.meals) : [], since = Date.now() - 7 * 864e5;
        const hPick = H ? (c: any) => { const n = Number(c.hh) || 0; if (!(c.base === "box" ? hb : hm).includes(n)) return false; return H.who !== "new" || (c.created_at && new Date(c.created_at).getTime() >= since); } : undefined;
        // b769: mode "nm" = new or turned-back-on (last 7 days) Meals customers whose menu is still Meals; each gets it once
        let nmIds: Set<string> | null = null, nmSent: string[] = [];
        const picked = new Set<string>();
        if (H && H.mode === "nm") {
          const sinceIso = new Date(since).toISOString();
          nmIds = new Set<string>();
          const nw = await sb.from("customers").select("id").eq("active", true).neq("base", "box").eq("food", "meals").gte("created_at", sinceIso).range(0, 4999);
          (nw.data || []).forEach((x: any) => nmIds!.add(String(x.id)));
          const ra = await sb.from("audit_log").select("row_id").eq("table_name", "customers").eq("new->>active", "true").eq("old->>active", "false").gte("at", sinceIso).range(0, 4999);
          (ra.data || []).forEach((x: any) => nmIds!.add(String(x.row_id)));
          const ss = await sb.from("app_settings").select("value").eq("key", "sms_nm_sent").maybeSingle();
          nmSent = Array.isArray(ss.data?.value?.ids) ? ss.data.value.ids.map(String) : [];
          nmSent.forEach((id) => nmIds!.delete(id));
        }
        const hPick2 = H && H.mode === "nm" ? (c: any) => { const ok = c.base !== "box" && c.food === "meals" && nmIds!.has(String(c.id)); if (ok) picked.add(String(c.id)); return ok; } : hPick;
        const useTpl = H ? hhTxt : tpl;
        // b773: new-Meals text: {{options}} becomes the options box for the customer's household size (1 / 2 / 3 and up)
        const O = H && H.opt && typeof H.opt === "object" ? H.opt : {};
        const nmTf = H && H.mode === "nm" ? (hh: number) => useTpl.split("{{options}}").join(String(O[hh >= 3 ? "h3" : hh === 2 ? "h2" : "h1"] || "").trim()).replace(/\n{3,}/g, "\n\n") : undefined;
        let list: { to: string; text: string }[];
        if (test) list = [{ to: test, text: (nmTf ? nmTf(Number(H.test_hh) || 3) : useTpl).split("{{household}}").join(String(Number(H?.test_hh) || 3)) }];
        else {
          if (!body.force && !H) {
            const { data: dup } = await sb.from("sms_log").select("id").eq("kind", "send").eq("day", nyDay).limit(1);
            if (dup && dup.length) return json({ ok: false, error: "A send was already done today. Nothing was sent.", already: true });
          }
          const built = (await build(useTpl, hPick2, nmTf)).msgs;
          if (!built.length) return json({ ok: false, error: "No recipients." });
          list = built;
          // the owner's own number gets the same text, placed in the middle of the batch, so he can see it arrive
          const mon = await getSec("sms_monitor");
          if (mon && !built.some((m) => m.to === mon)) { const mid = Math.floor(built.length / 2); list = [...built.slice(0, mid), { to: mon, text: built[mid].text }, ...built.slice(mid)]; }
        }
        const label = (test ? "Test " : H ? (H.mode === "nm" ? "New Meals text " : "HH text ") : "Household ") + nyDay;
        let sent = 0, invalid = 0, err = "";
        for (let i = 0; i < list.length; i += 5000) {
          const chunk = list.slice(i, i + 5000).map((m) => ({ to: m.to, text: m.text }));
          try {
            const r = await dpFetch("/sms/send-bulk?account_id=" + encodeURIComponent(acct), { method: "POST", body: JSON.stringify({ label: label + (list.length > 5000 ? " #" + (i / 5000 + 1) : ""), from, messages: chunk, scheduled_at: null }) });
            if (r.status !== 200 || r.j?.success === false) { err = "Dataphone said " + r.status + ": " + (r.j?.error || r.t); break; }
            sent += Number(r.j?.data?.sent ?? chunk.length); invalid += (r.j?.data?.invalid || []).length;
          } catch (e) { err = String((e as Error).message || e); break; }
        }
        let by = (body as any).__auto ? "Auto" : ""; if (!by && me.id) try { const { data: p } = await sb.from("profiles").select("name").eq("id", me.id).maybeSingle(); by = p?.name || ""; } catch (_) { /* ignore */ }
        if (H && H.mode === "nm" && !test && sent > 0 && picked.size) await sb.from("app_settings").upsert({ key: "sms_nm_sent", value: { ids: [...new Set([...nmSent, ...picked])], at: new Date().toISOString() } }, { onConflict: "key" });
        await sb.from("sms_log").insert({ kind: H ? (test ? (H.mode === "nm" ? "new meals test" : "hh test") : (H.mode === "nm" ? "new meals send" : "hh send")) : test ? "test" : "send", label, day: nyDay, n_sent: sent, n_invalid: invalid, note: err.slice(0, 300), by_name: by });
        let mailed = "";
        if (!H && !test) {
          const f = (n: number) => n.toLocaleString("en-US");
          mailed = await smsReport((err ? "Household text STOPPED: " : "Household text: ") + f(sent) + " went out, " + f(invalid) + " failed", ["Household text · " + nyDay + " · sent by " + (by || "?"), f(sent) + " went out (accepted by Dataphone)", f(invalid) + " failed (invalid numbers)", "Total on the list: " + f(list.length), ...(err ? ["Problem: " + err.slice(0, 300)] : []), "Details: office.satmarmeat.com → Settings → SMS system → History"]);
        }
        return json({ ok: !err, sent, invalid, error: err, total: list.length, mailed });
      }
      return json({ ok: false, error: "unknown sms mode" });
    }
    // ---- mode "smtptest": owner only. Checks whether this server can reach the mail server (no password used). ----
    if (body.mode === "smtptest") {
      if (!me.owner) return json({ ok: false, error: "Only the owner." });
      const out: Record<string, string> = {};
      for (const port of [587, 465, 25]) {
        try {
          const c = await Promise.race([Deno.connect({ hostname: "smtp.office365.com", port }), wait(6000).then(() => { throw new Error("timeout"); })]) as Deno.Conn;
          const buf = new Uint8Array(200); const n = await Promise.race([c.read(buf), wait(5000).then(() => null)]);
          out["port " + port] = "open" + (n ? ": " + new TextDecoder().decode(buf.subarray(0, n as number)).trim().slice(0, 60) : "");
          c.close();
        } catch (e) { out["port " + port] = "blocked: " + String((e as Error).message || e).slice(0, 80); }
      }
      out.secrets = ["SMTP_USER", "SMTP_PASS", "RESEND_API_KEY"].map((k) => k + "=" + (Deno.env.get(k) ? "set" : "missing")).join(", ");
      return json({ ok: true, result: out });
    }

    // ---- mode "sendmeat": Meat Billing page. Emails one meat invoice (PDF attached), logs it and marks the invoice sent. ----
    // Sends only with MEAT_SMTP_USER / MEAT_SMTP_PASS (sign-in, e.g. dov@) and MEAT_SMTP_FROM (shown sender, ar@satmarmeat.com). Never the regular mailbox.
    if (body.mode === "sendmeat") {
      if (!me.meat) return json({ ok: false, error: "Only people with Meat Billing or Shipping can send meat invoices." });
      const okMail = (e: string) => /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(e);
      const clean = (a: unknown) => (Array.isArray(a) ? a : []).map((x) => String(x).trim()).filter(Boolean);
      const to = clean(body.to), cc = clean(body.cc), invId = Number(body.invoice_id) || null;
      if (!to.length) return json({ ok: false, error: "This account has no email address." });
      const bad = to.concat(cc).filter((e) => !okMail(e));
      if (bad.length) return json({ ok: false, error: "These do not look like email addresses: " + bad.join(", ") });
      if (to.length + cc.length > 20) return json({ ok: false, error: "Too many addresses." });
      const subject = String(body.subject || "Invoice").slice(0, 200), html = String(body.html || "").slice(0, 400000), text = String(body.text || "").slice(0, 20000);
      const pdf = String(body.pdf_b64 || ""), fname = String(body.filename || "Invoice.pdf").replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 80);
      if (pdf.length > 6_000_000) return json({ ok: false, error: "The attachment is too large." });
      const own = !!(Deno.env.get("MEAT_SMTP_USER") && Deno.env.get("MEAT_SMTP_PASS"));
      if (!own) return json({ ok: false, error: "Not emailed: the meat invoice mailbox (ar@satmarmeat.com) is not connected yet. Meat invoices are never sent from the meals mailbox." });
      const user = own ? Deno.env.get("MEAT_SMTP_USER")! : (Deno.env.get("SMTP_USER") || ""), pass = own ? Deno.env.get("MEAT_SMTP_PASS")! : (Deno.env.get("SMTP_PASS") || "");
      const fromName = String(body.from_name || "Satmar Meats").replace(/[<>"\r\n]/g, "").slice(0, 60);
      let sent = false, err = "";
      try {
        if (!user || !pass) throw new Error("Email sending is not switched on yet: the mailbox password has not been added in Supabase (Edge Functions → Secrets).");
        const nm = (await import("npm:nodemailer@6.9.14")).default;
        const tr = nm.createTransport({ host: Deno.env.get(own ? "MEAT_SMTP_HOST" : "SMTP_HOST") || "smtp.office365.com", port: Number(Deno.env.get(own ? "MEAT_SMTP_PORT" : "SMTP_PORT") || 587), secure: false, requireTLS: true, auth: { user, pass }, connectionTimeout: 15000, socketTimeout: 30000 });
        await tr.sendMail({ from: '"' + fromName + '" <' + (Deno.env.get("MEAT_SMTP_FROM") || user) + '>', to: to.join(", "), cc: cc.join(", ") || undefined, subject, html: meatLogo(html), text, attachments: pdf ? [{ filename: fname, content: pdf, encoding: "base64" }] : [] });
        sent = true;
      } catch (e) { err = String((e as Error).message || e).slice(0, 300); }
      await sb.from("meat_emails").insert({ invoice_id: invId, inv_no: String(body.inv_no || ""), to_list: to, cc_list: cc, ok: sent, error: err || null, sent_by: me.id ?? null });
      if (sent && invId) await sb.from("meat_invoices").update({ sent_at: new Date().toISOString(), sent_to: to.concat(cc).join(", ") }).eq("id", invId);
      return sent ? json({ ok: true, from: Deno.env.get("MEAT_SMTP_FROM") || user }) : json({ ok: false, error: "Not sent: " + err });
    }

    // ---- b881: orders waiting for a price (code-2 misc item). "meathold": email dov@ now for one order.
    //      "meathold3": email dov@ for any not told yet, and moshe@ when one waits 3 days or more. Sent from ar@ (meat mailbox only).
    if (body.mode === "meathold" || body.mode === "meathold3") {
      if (!me.meat) return json({ ok: false, error: "not allowed" });
      const user = Deno.env.get("MEAT_SMTP_USER"), pass = Deno.env.get("MEAT_SMTP_PASS");
      if (!user || !pass) return json({ ok: false, error: "The meat mailbox (ar@) is not connected." });
      const nm = (await import("npm:nodemailer@6.9.14")).default;
      const tr = nm.createTransport({ host: Deno.env.get("MEAT_SMTP_HOST") || "smtp.office365.com", port: Number(Deno.env.get("MEAT_SMTP_PORT") || 587), secure: false, requireTLS: true, auth: { user, pass }, connectionTimeout: 15000, socketTimeout: 30000 });
      const from = '"Satmar Meats" <' + (Deno.env.get("MEAT_SMTP_FROM") || user) + ">";
      const esc = (x: unknown) => String(x ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" } as any)[c]);
      const unit = (l: any) => { const q = Number(l.cnt ?? l.oq) || 0; const u = l.ou === "lb" ? "LB" : l.ou === "pcs" ? "pcs" : (q == 1 ? "case" : "cases"); return q ? q + " " + u : (l.ord || ""); };
      let q = sb.from("meat_invoices").select("id,account_id,deliver_on,held_at,hold_mail,lines,note").eq("status", "hold").eq("voided", false);
      if (body.mode === "meathold") q = q.eq("id", Number(body.invoice_id) || -1);
      const { data: H, error: he } = await q;
      if (he) return json({ ok: false, error: he.message });
      const ids = [...new Set((H || []).map((h: any) => h.account_id))];
      const A = new Map<number, any>();
      if (ids.length) { const r: any = await sb.from("meat_accounts").select("id,name").in("id", ids); (r.data || []).forEach((a: any) => A.set(a.id, a)); }
      // b910: who gets these emails and after how many days: Settings → Automation (app_settings "meat_hold_mail")
      const cfgR: any = await sb.from("app_settings").select("value").eq("key", "meat_hold_mail").maybeSingle();
      const cfg = (cfgR && cfgR.data && cfgR.data.value) || {};
      const lst = (v: unknown, d: string) => { const a = (Array.isArray(v) ? v : String(v || "").split(/[,;\s]+/)).map((x) => String(x).trim()).filter((x) => /@/.test(x)); return a.length ? a : [d]; };
      const firstTo = lst(cfg.first, "dov@satmarmeat.com"), remindTo = lst(cfg.remind, "moshe@satmarmeat.com"), remDays = Math.max(1, Number(cfg.days) || 3);
      let dov = 0, moshe = 0; const errs: string[] = [];
      for (const h of (H || []) as any[]) {
        const open = (h.lines || []).filter((l: any) => l.misc == 2 && !(Number(l.price) > 0));
        if (!open.length) continue;
        const name = (A.get(h.account_id) || {}).name || "?", mail = { ...(h.hold_mail || {}) };
        const list = open.map((l: any) => "<li><b>" + esc(l.name) + "</b> · " + esc(unit(l)) + "</li>").join("");
        const txt = open.map((l: any) => "- " + l.name + " · " + unit(l)).join("\n");
        const link = "https://office.satmarmeat.com/meatbill";
        const days = h.held_at ? (Date.now() - new Date(h.held_at).getTime()) / 864e5 : 0;
        const jobs: [string, string, string][] = [];
        if (!mail.dov) jobs.push(["dov", firstTo.join(", "), "Open price · " + name]);
        if (body.mode === "meathold3" && days >= remDays && !mail.moshe) jobs.push(["moshe", remindTo.join(", "), "Order open " + remDays + " day" + (remDays == 1 ? "" : "s") + ", no price on " + open.map((l: any) => l.name).join(", ") + " · " + name]);
        for (const [k, to, subject] of jobs) {
          const intro = k == "dov" ? "This order was delivered, but the invoice is waiting for a price:" : "This order is waiting for a price for " + remDays + " day" + (remDays == 1 ? "" : "s") + " now. The customer got the order but no invoice yet:";
          const html = '<div style="font:14px Arial,sans-serif;color:#111"><p>' + intro + "</p><p><b>" + esc(name) + "</b> · delivery " + esc(h.deliver_on || "") + " · order " + h.id + "</p><ul>" + list + '</ul><p>Open Meat Billing → Dashboard → <b>Waiting for price</b>, type the price and press <b>Invoice &amp; send</b>.</p><p><a href="' + link + '">' + link + "</a></p></div>";
          try { await tr.sendMail({ from, to, subject: subject.slice(0, 200), html, text: intro + "\n\n" + name + " · delivery " + (h.deliver_on || "") + " · order " + h.id + "\n" + txt + "\n\n" + link }); mail[k] = new Date().toISOString(); k == "dov" ? dov++ : moshe++; }
          catch (e) { errs.push(String((e as Error).message || e).slice(0, 120)); }
        }
        if (jobs.length) await sb.from("meat_invoices").update({ hold_mail: mail }).eq("id", h.id);
      }
      return json({ ok: !errs.length, waiting: (H || []).length, dov, moshe, error: errs[0] || undefined });
    }

    // ---- modes "gsheetset" / "sheets" (b949): new delivery tabs into the Labels and BP Google Sheets through the owner's Apps Script web app.
    //      The script URL and its secret live only in private_keys (never in the website). The script only adds tabs. ----
    if (body.mode === "gsheetset") {
      if (!me.owner) return json({ ok: false, error: "Owner only." });
      const url = String(body.url || "").trim(), sec = String(body.secret || "").trim();
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url) || sec.length < 20) return json({ ok: false, error: "That does not look like the script link and key." });
      const now = new Date().toISOString();
      const e1 = (await sb.from("private_keys").upsert({ name: "gsheet_url", value: url, updated_at: now })).error, e2 = (await sb.from("private_keys").upsert({ name: "gsheet_secret", value: sec, updated_at: now })).error;
      if (e1 || e2) return json({ ok: false, error: (e1 || e2)!.message });
      return json({ ok: true });
    }
    if (body.mode === "sheets") {
      if (!(me as any).delivery && !me.owner) return json({ ok: false, error: "Only people with the Delivery page can do this." });
      const g = async (n: string) => (await sb.from("private_keys").select("value").eq("name", n).maybeSingle()).data?.value as string | undefined;
      const url = await g("gsheet_url"), sec = await g("gsheet_secret");
      if (!url || !sec) return json({ ok: false, error: "The Google Sheets connection is not set up yet." });
      const book = String(body.book || ""); if (!["labels", "bp"].includes(book) && !body.ping) return json({ ok: false, error: "Unknown sheet." });
      const tabs = (Array.isArray(body.tabs) ? body.tabs : []).slice(0, 6);
      try {
        const r = await fetch(url, { method: "POST", headers: { "content-type": "text/plain;charset=utf-8" }, body: JSON.stringify({ secret: sec, ping: !!body.ping, book, tabs, replace: !!body.replace }), redirect: "follow" });
        const t = await r.text(); let j: any = null; try { j = JSON.parse(t); } catch (_) { /* not JSON */ }
        if (!j) return json({ ok: false, error: "Google answered " + r.status + " without a result (" + t.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 160) + ")" });
        return json(j);
      } catch (e) { return json({ ok: false, error: "Could not reach Google: " + String((e as Error).message || e).slice(0, 200) }); }
    }

    // ---- mode "grocerymail" (b948): the weekly BG labels email to the grocery, from the regular mailbox (meals@). Delivery page users. ----
    if (body.mode === "grocerymail") {
      if (!(me as any).delivery && !me.owner) return json({ ok: false, error: "Only people with the Delivery page can send this." });
      const okMail = (e: string) => /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(e);
      const clean = (a: unknown) => (Array.isArray(a) ? a : []).map((x) => String(x).trim()).filter(Boolean);
      const to = clean(body.to), cc = clean(body.cc);
      if (!to.length) return json({ ok: false, error: "Add at least one email address." });
      const bad = to.concat(cc).filter((e) => !okMail(e));
      if (bad.length) return json({ ok: false, error: "These do not look like email addresses: " + bad.join(", ") });
      if (to.length + cc.length > 10) return json({ ok: false, error: "Too many addresses." });
      const xl = String(body.xlsx_b64 || ""), xlName = String(body.xlsx_name || "Labels.xlsx").replace(/[^A-Za-z0-9._ &-]/g, "_").slice(0, 80);
      if (!xl || xl.length > 6_000_000) return json({ ok: false, error: "The file is missing or too large." });
      const subject = String(body.subject || "Labels").slice(0, 200), text = String(body.text || "").slice(0, 8000);
      // b969 (owner): Outlook dropped the line breaks (white-space:pre-wrap). Same look as the satmarmeatai email: one block per paragraph, <br> inside.
      const escH = (v: string) => v.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" } as any)[c]);
      const html = text.replace(/\r/g, "").trim().split(/\n\s*\n/).map((p) => "<p>" + escH(p).replace(/\n/g, "<br>") + "</p>").join("\n");
      if (!Deno.env.get("SMTP_USER") || !Deno.env.get("SMTP_PASS")) return json({ ok: false, error: "The mailbox password is not set in Supabase (SMTP_USER / SMTP_PASS)." });
      try {
        const nm = (await import("npm:nodemailer@6.9.14")).default;
        const tr = nm.createTransport({ host: Deno.env.get("SMTP_HOST") || "smtp.office365.com", port: Number(Deno.env.get("SMTP_PORT") || 587), secure: false, requireTLS: true, auth: { user: Deno.env.get("SMTP_USER"), pass: Deno.env.get("SMTP_PASS") }, connectionTimeout: 15000, socketTimeout: 30000 });
        await tr.sendMail({ from: '"Satmar Meat" <' + Deno.env.get("SMTP_USER") + ">", to: to.join(", "), cc: cc.join(", ") || undefined, subject, text, html, attachments: [{ filename: xlName, content: xl, encoding: "base64" }] });
        return json({ ok: true });
      } catch (e) { return json({ ok: false, error: String((e as Error).message || e).slice(0, 300) }); }
    }

    // ---- b1006 (owner, Dec 30): Raw menu "By place" email. Each place gets only its own part, at the emails saved in Settings (app_settings raw_place_emails).
    if (body.mode === "placemail") {
      if (!(me as any).menu && !me.owner) return json({ ok: false, error: "Only people with the Menu page can send this." });
      const okMail = (e: string) => /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(e);
      const map = ((await sb.from("app_settings").select("value").eq("key", "raw_place_emails").maybeSingle()).data?.value || {}) as Record<string, string>;
      const addr = (pl: string) => String(map[pl] || "").split(/[,;\s]+/).map((x) => x.trim()).filter(okMail).slice(0, 8);
      const items = (Array.isArray(body.items) ? body.items : []).slice(0, 10) as any[];
      if (body.dry) return json({ ok: true, to: Object.fromEntries(items.map((x) => [String(x.place), addr(String(x.place))])) });
      if (!Deno.env.get("SMTP_USER") || !Deno.env.get("SMTP_PASS")) return json({ ok: false, error: "The mailbox password is not set in Supabase (SMTP_USER / SMTP_PASS)." });
      const nm = (await import("npm:nodemailer@6.9.14")).default;
      const tr = nm.createTransport({ host: Deno.env.get("SMTP_HOST") || "smtp.office365.com", port: Number(Deno.env.get("SMTP_PORT") || 587), secure: false, requireTLS: true, auth: { user: Deno.env.get("SMTP_USER"), pass: Deno.env.get("SMTP_PASS") } });
      const escH = (v: string) => v.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" } as any)[c]);
      const res: any[] = [];
      for (const x of items) {
        const pl = String(x.place || ""), to = addr(pl), subject = String(x.subject || pl).slice(0, 200), text = String(x.text || "").slice(0, 20000);
        if (!to.length) { res.push({ place: pl, ok: false, error: "no email in Settings" }); continue; }
        const html = '<div style="font-family:Arial,sans-serif;font-size:14px">' + text.replace(/\r/g, "").trim().split(/\n\s*\n/).map((p) => "<p>" + escH(p).replace(/\n/g, "<br>") + "</p>").join("\n") + "</div>";
        try { await tr.sendMail({ from: '"Satmar Meat" <' + Deno.env.get("SMTP_USER") + ">", to: to.join(", "), subject, text, html }); res.push({ place: pl, ok: true, to }); }
        catch (e) { res.push({ place: pl, ok: false, error: String((e as Error).message || e).slice(0, 200) }); }
      }
      return json({ ok: res.some((r) => r.ok), res });
    }

    // ---- mode "sendinvoice": owner or billing. Emails an invoice (PDF attached) and records it. ----
    if (body.mode === "sendinvoice") {
      if (!me.billing) return json({ ok: false, error: "Only the admin or billing can send invoices." });
      const okMail = (e: string) => /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(e);
      const clean = (a: unknown) => (Array.isArray(a) ? a : []).map((x) => String(x).trim()).filter(Boolean);
      const to = clean(body.to), cc = clean(body.cc);
      if (!to.length) return json({ ok: false, error: "Add at least one email address to send to." });
      const bad = to.concat(cc).filter((e) => !okMail(e));
      if (bad.length) return json({ ok: false, error: "These do not look like email addresses: " + bad.join(", ") });
      if (to.length + cc.length > 20) return json({ ok: false, error: "Too many addresses." });
      const subject = String(body.subject || "Invoice").slice(0, 200), html = String(body.html || "").slice(0, 400000), text = String(body.text || "").slice(0, 20000);
      const xl = String(body.xlsx_b64 || ""), xlName = String(body.xlsx_name || "Billing.xlsx").replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 80);
      const pdf = String(body.pdf_b64 || ""), fname = String(body.filename || "Invoice.pdf").replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 80);
      if (pdf.length > 6_000_000) return json({ ok: false, error: "The attachment is too large." });
      const fromAddr = Deno.env.get("SMTP_USER") || Deno.env.get("INVOICE_FROM") || "";
      const fromName = String(body.from_name || "Satmar Meat").replace(/[<>"\r\n]/g, "").slice(0, 60);
      let sent = false, err = "";
      try {
        if (Deno.env.get("RESEND_API_KEY")) {
          const r = await fetch("https://api.resend.com/emails", {
            method: "POST", headers: { Authorization: "Bearer " + Deno.env.get("RESEND_API_KEY"), "content-type": "application/json" },
            body: JSON.stringify({ from: fromName + " <" + (Deno.env.get("INVOICE_FROM") || fromAddr) + ">", to, cc, subject, html, text, attachments: [...(pdf ? [{ filename: fname, content: pdf }] : []), ...(xl ? [{ filename: xlName, content: xl }] : [])] }),
          });
          if (!r.ok) throw new Error("Mail service said: " + (await r.text()).slice(0, 200));
          sent = true;
        } else {
          if (!Deno.env.get("SMTP_USER") || !Deno.env.get("SMTP_PASS")) return json({ ok: false, error: "Email sending is not switched on yet: the mailbox password has not been added in Supabase (Edge Functions → Secrets: SMTP_USER and SMTP_PASS)." });
          const nm = (await import("npm:nodemailer@6.9.14")).default;
          const tr = nm.createTransport({ host: Deno.env.get("SMTP_HOST") || "smtp.office365.com", port: Number(Deno.env.get("SMTP_PORT") || 587), secure: false, requireTLS: true, auth: { user: Deno.env.get("SMTP_USER"), pass: Deno.env.get("SMTP_PASS") }, connectionTimeout: 15000, socketTimeout: 30000 });
          await tr.sendMail({ from: '"' + fromName + '" <' + fromAddr + '>', to: to.join(", "), cc: cc.join(", ") || undefined, subject, html, text, attachments: [...(pdf ? [{ filename: fname, content: pdf, encoding: "base64" }] : []), ...(xl ? [{ filename: xlName, content: xl, encoding: "base64" }] : [])] });
          sent = true;
        }
      } catch (e) { err = String((e as Error).message || e).slice(0, 300); }
      await sb.from("invoice_emails").insert({ company: String(body.company || ""), week: String(body.week || ""), inv_no: String(body.inv_no || ""), amount: Number(body.amount) || null, to_list: to, cc_list: cc, subject, ok: sent, error: err || null, sent_by: me.id ?? null });
      return sent ? json({ ok: true }) : json({ ok: false, error: "Not sent: " + err });
    }

    if (body.mode === "removeuser") {
      // Owner removes a person completely: their login and their access row. Customer data is not touched.
      const uid = String(body.id || "");
      if (!/^[0-9a-f-]{36}$/i.test(uid)) return json({ ok: false, error: "No person selected." });
      if (uid === me.id) return json({ ok: false, error: "You cannot remove yourself." });
      const { error: de } = await sb.auth.admin.deleteUser(uid);
      if (de && !/not found/i.test(de.message || "")) return json({ ok: false, error: de.message || "Could not remove." });
      await sb.from("profiles").delete().eq("id", uid);
      return json({ ok: true });
    }
    if (body.mode === "useremail") {
      // b979 (owner): change a person's sign-in email. Name, role, pages and password stay.
      const uid = String(body.id || ""), email = String(body.email || "").trim().toLowerCase();
      if (!/^[0-9a-f-]{36}$/i.test(uid)) return json({ ok: false, error: "No person selected." });
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ ok: false, error: "That email does not look right." });
      const { data: ex } = await sb.from("profiles").select("id").ilike("email", email).neq("id", uid).limit(1);
      if (ex && ex.length) return json({ ok: false, error: "Someone else already uses this email." });
      const { error: ue } = await sb.auth.admin.updateUserById(uid, { email, email_confirm: true });
      if (ue) return json({ ok: false, error: ue.message || "Could not change the email." });
      const { error: pe } = await sb.from("profiles").update({ email }).eq("id", uid);
      if (pe) return json({ ok: true, warning: "Sign-in email changed, but the list was not updated (" + pe.message + ")." });
      return json({ ok: true });
    }
    if (body.mode === "invite") {
      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim();
      const role = ["owner", "admin", "manager", "secretary", "billing", "demo", "employee"].includes(body.role) ? body.role : "secretary";
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ ok: false, error: "That email does not look right." });
      const ALLP = ["dashboard", "customers", "changes", "delivery", "delivery_prev", "menu", "raw", "kitchen", "meat", "chat", "menuchat", "billing"];
      const pages = role === "admin" ? ALLP : role === "manager" ? ["dashboard", "customers", "changes", "delivery", "menu"] : role === "secretary" ? ["customers", "changes", "delivery", "menu"] : role === "billing" ? ["billing"] : [];
      const { data, error } = await sb.auth.admin.inviteUserByEmail(email, {
        data: { name: name || email.split("@")[0] },
        redirectTo: String(body.redirect || "https://dovyhoffman.github.io/Satmar-Meat-SCN/"),
      });
      if (error) return json({ ok: false, error: error.message });
      const id = data?.user?.id;
      if (id) {
        const { error: pe } = await sb.from("profiles").upsert({ id, email, name: name || email.split("@")[0], role, pages, active: true }, { onConflict: "id" });
        if (pe) return json({ ok: true, warning: "Invitation sent, but the access settings were not saved (" + pe.message + "). Set them in the table above." });
      }
      return json({ ok: true });
    }
    for (const k of ["SCANOVATOR_TOKEN", "SCANOVATOR_STORE_ID", "SCANOVATOR_STORE_CODE"])
      if (!Deno.env.get(k)) return json({ ok: false, error: `Secret ${k} is not set in Supabase.` }, 500);
    if (!Number.isInteger(STORE_ID))
      return json({ ok: false, error: "SCANOVATOR_STORE_ID must be a whole number (digits only). Fix it in Supabase > Edge Functions > Secrets." }, 500);
    if (!STORE_CODE) return json({ ok: false, error: "SCANOVATOR_STORE_CODE is empty." }, 500);

    // ---- mode "getone": owner only. Reads one order by its order_id and returns every field (used to check what an API-created order looks like). ----
    if (body.mode === "getone") {
      const r = await fetch(API, { method: "POST", headers: { Authorization: "Bearer " + Deno.env.get("SCANOVATOR_TOKEN"), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ store_id: STORE_ID, store_code: STORE_CODE, order_id: String(body.order_id || "") }) });
      const j = await r.json().catch(() => ({}));
      return json({ ok: true, status: r.status, message: j?.message, errors: j?.errors, data: (Array.isArray(j?.data) ? j.data : []).slice(0, 2) });
    }
    // ---- mode "apijob" (b960): sends a confirmed delivery list to Scanovator ON THE SERVER, so closing the page does not stop it.
    //      Reads the list's saved lines (delivery_sends), sends one order at a time (sorted by address, then case description) for ~100 s,
    //      saves progress in app_settings "delivery_api" and then calls itself to go on. Order numbers = same as the page made them. ----
    if (body.mode === "apijob") {
      if (!(me as any).delivery && !me.owner) return json({ ok: false, error: "Only people with the Delivery page can send lists." });
      const batch = String(body.batch || ""); if (!/^[a-z0-9]{6,24}$/.test(batch)) return json({ ok: false, error: "Unknown list." });
      const rows: any[] = [];
      for (let f = 0; ; f += 1000) { const { data, error } = await sb.from("delivery_sends").select("id,delivery_date,letters,line").eq("batch", batch).order("id").range(f, f + 999); if (error) return json({ ok: false, error: error.message }); rows.push(...(data || [])); if ((data || []).length < 1000) break; }
      if (!rows.length) return json({ ok: false, error: "This list has no saved rows." });
      const ms = parseInt(batch.slice(0, -4), 36), base = isNaN(ms) ? 0 : ms % 1e8;
      const getSt = async () => ((await sb.from("app_settings").select("value").eq("key", "delivery_api").maybeSingle()).data?.value || {}) as any;
      let cur = (await getSt())[batch] || {};
      if (body.start && cur.running && Date.now() - Date.parse(cur.beat || "1970") < 150000) return json({ ok: true, running: true });
      const okSet = new Set<string>(cur.ok || []), fail: Record<string, string> = {}, bad: string[] = (body.start ? [] : (cur.bad || [])).slice(0, 200);
      const fn = String(body.fn || cur.fn || "");
      const save = async (running: boolean) => {
        const st = await getSt();
        st[batch] = { v: v2 ? 2 : 1, n: all.length, ok: [...okSet], fail: Object.keys(fail), errs: Object.values(fail).slice(0, 3), bad: bad.slice(0, 50), fn, at: new Date().toISOString(), beat: new Date().toISOString(), running, done: !running };
        Object.keys(st).sort((a, b) => String(st[b].at || "").localeCompare(String(st[a].at || ""))).slice(60).forEach((k) => delete st[k]);
        await sb.from("app_settings").upsert({ key: "delivery_api", value: st, updated_at: new Date().toISOString() });
      };
      const n0 = (v: any) => (v == null ? "" : v);
      const street = (o: any) => { const st = String(o["Street Address"] || "").trim(), m = st.match(/^(\d+)\s*([A-Za-z]?)\b[\s,-]*(.*)$/); return { s: (m ? m[3] : st).toLowerCase().replace(/[.,#]/g, " ").replace(/\bstreet\b/g, "st").replace(/\bavenue\b/g, "ave").replace(/\bav\b/g, "ave").replace(/\broad\b/g, "rd").replace(/\bplace\b/g, "pl").replace(/\bboulevard\b/g, "blvd").replace(/\b(\d+)(st|nd|rd|th)\b/g, "$1").replace(/\s+/g, " ").trim(), n: m ? +m[1] : 1e12, x: m ? m[2].toLowerCase() : "", u: String(o.AptNum || ""), cd: String(o["case description"] || "") }; };
      // b962 (owner, as in his A_12_22 tab): grouped by case description (the last sort), inside it by the Street Address text
      const cmp = (a: any, b: any) => { const o = a.line || {}, q = b.line || {}, c = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0); return c(String(o["case description"] || "").toUpperCase(), String(q["case description"] || "").toUpperCase()) || c(String(o["Street Address"] || "").trim().toUpperCase(), String(q["Street Address"] || "").trim().toUpperCase()) || c(String(o.AptNum || "").toUpperCase(), String(q.AptNum || "").toUpperCase()); };
      const order = (r: any) => {
        const o = r.line || {}, cs = Number(o.Cases) || 1, L = String(o["case description"] || "").split(",").map((x: string) => x.trim()).filter(Boolean), mn = L.length > 0 && L.every((x: string) => /^MN/i.test(x));
        return { order_id: r.oid, online_order_id: n0(o.online_order_id), fname: n0(o["First Name"]), lname: n0(o["last name"]), street_address: n0(o["Street Address"]), unit: n0(o.AptNum), city: n0(o.City), state: n0(o.State), zip: n0(o.Zip), phone: n0(o.PHONE), cell1: n0(o.Cell1), total_boxes: cs, cases: cs, deliveryAt: r.delivery_date, picture_required: true, case_descriptions: L, notes: mn ? "" : n0(o["Notes "]), admin_notes: n0(o.admin_notes),
          custom_fields: { "Total Family": n0(o["Total Family"]), "Cases": cs, "case description": n0(o["case description"]), "Notes 2": n0(o["Notes 2"]), "Application ID": n0(o["Application ID"]), "Mothers DOB": n0(o["Mothers DOB"]), "Food Type": n0(o["Food Type"]), "admin_notes": n0(o.admin_notes), "Type food": n0(o["Type food"]), "Company": n0(o.Company), "#cin": n0(o["#cin"]), "online_order_id": n0(o.online_order_id) } };
      };
      // b961 (owner): order numbers follow the address order (so Scanovator's list by order number is by address, then case description).
      // Lists sent before b961 (E_12_28, MN_12_30) keep their numbers (row order), so a resend never makes second orders.
      const v2 = !cur.n || cur.v === 2;
      const all = (v2 ? rows.slice().sort(cmp) : rows).map((r: any, i: number) => ({ ...r, oid: "7" + String(base).padStart(8, "0") + String(i + 1).padStart(4, "0") }));
      const todo = all.filter((r) => !okSet.has(r.oid)).sort(cmp);
      const t0 = Date.now(); let k = 0;
      await save(true);
      for (const r of todo) {
        if (Date.now() - t0 > 95000) break;
        let ok = false, msg = "";
        try {
          for (let tr = 0; ; tr++) {
            const res = await fetch("https://api.scanovator.com/v2/orders/create", { method: "POST", headers: { Authorization: "Bearer " + Deno.env.get("SCANOVATOR_TOKEN"), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ store_id: STORE_ID, store_code: STORE_CODE, ...order(r) }) });
            const t = await res.text();
            if ((res.status === 429 || /too many attempts/i.test(t)) && tr < 4) { await new Promise((z) => setTimeout(z, Math.max((Number(res.headers.get("retry-after")) || 0) * 1000, 3000 * (tr + 1)))); continue; }
            let j: any = null; try { j = JSON.parse(t); } catch (_) { /* text */ }
            ok = res.ok && j && (j.success === true || j.accepted === true); msg = j?.message || (ok ? "" : t.slice(0, 160));
            break;
          }
        } catch (e) { msg = String((e as Error).message || e).slice(0, 160); }
        if (ok) { okSet.add(r.oid); delete fail[r.oid]; if (/bad address/i.test(msg)) { const o = r.line || {}; bad.push(String(o["last name"] || "") + " " + String(o["First Name"] || "") + ", " + String(o["Street Address"] || "")); } }
        else fail[r.oid] = msg || "failed";
        if (++k % 25 === 0) await save(true);
        await new Promise((z) => setTimeout(z, 250));
      }
      const left = all.filter((r) => !okSet.has(r.oid) && !fail[r.oid]).length;
      if (left > 0) {
        await save(true);
        let ikey = (await sb.from("private_keys").select("value").eq("name", "internal_key").maybeSingle()).data?.value as string | undefined;
        if (!ikey) { ikey = Array.from(crypto.getRandomValues(new Uint8Array(24))).map((b) => b.toString(16).padStart(2, "0")).join(""); await sb.from("private_keys").upsert({ name: "internal_key", value: ikey, updated_at: new Date().toISOString() }); }
        const next = fetch(Deno.env.get("SUPABASE_URL") + "/functions/v1/scanovator-sync", { method: "POST", headers: { "content-type": "application/json", "x-internal-key": ikey }, body: JSON.stringify({ mode: "apijob", batch, fn }) }).catch(() => {});
        // @ts-ignore EdgeRuntime is provided by Supabase
        if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(next); else await next;
        return json({ ok: true, more: true, sent: okSet.size, n: all.length });
      }
      await save(false);
      return json({ ok: true, done: true, sent: okSet.size, n: all.length, failed: Object.keys(fail).length });
    }

    if (body.mode === "create") {
      // b950: creates orders in Scanovator through its API (people with the Delivery page). Up to 25 per call, one at a time (b955).
      // Same order_id again = Scanovator updates that order (no duplicate), so a retry is safe. Field names checked with test orders on 12/27:
      // fname/lname/street_address/unit/city/state/zip/phone/cell1/total_boxes/cases/notes/admin_notes/deliveryAt (YYYY-MM-DD)/picture_required/online_order_id + custom_fields.
      if (!(me as any).delivery && !me.owner) return json({ ok: false, error: "Only people with the Delivery page can create orders." });
      const list = (Array.isArray(body.orders) ? body.orders : []).slice(0, 25);
      const results: any[] = new Array(list.length);
      const one = async (o: any, n: number) => {
        try {
          // b955: Scanovator answers "Too Many Attempts" (429) when orders come too fast: one at a time, and wait and try again on 429
          let r: Response, t = "";
          for (let tr = 0; ; tr++) {
            r = await fetch("https://api.scanovator.com/v2/orders/create", {
              method: "POST",
              headers: { Authorization: "Bearer " + Deno.env.get("SCANOVATOR_TOKEN"), "Content-Type": "application/json", Accept: "application/json" },
              body: JSON.stringify({ store_id: STORE_ID, store_code: STORE_CODE, ...o }),
            });
            t = await r.text();
            if ((r.status !== 429 && !/too many attempts/i.test(t)) || tr >= 4) break;
            const ra = Number(r.headers.get("retry-after")) || 0;
            await new Promise((z) => setTimeout(z, Math.max(ra * 1000, 3000 * (tr + 1))));
          }
          let j: any = null; try { j = JSON.parse(t); } catch (_) { /* text */ }
          const ok = r.ok && j && (j.success === true || j.accepted === true);
          results[n] = { order_id: o.order_id, ok, status: r.status, message: j?.message || (ok ? "" : t.slice(0, 200)) };
        } catch (e) { results[n] = { order_id: o.order_id, ok: false, error: String((e as Error).message || e).slice(0, 200) }; }
      };
      for (let k = 0; k < list.length; k++) { await one(list[k], k); await new Promise((z) => setTimeout(z, 250)); }
      return json({ ok: true, results });
    }

    const mode = body.mode === "photos" ? "photos" : "orders";

    if (mode === "photos") {
      const { data: recent } = await sb.from("deliveries").select("order_id,photo_urls,photo_paths").order("synced_at", { ascending: false }).limit(400);
      const todo: any[] = (recent || []).filter((d: any) => (d.photo_urls || []).some((_: string, n: number) => !(d.photo_paths || [])[n]));
      let copied = 0, tried = 0;
      for (const d of todo) {
        if (tried >= PHOTOS_PER_CALL) break;
        const paths: string[] = [...(d.photo_paths || [])];
        for (let n = 0; n < d.photo_urls.length && tried < PHOTOS_PER_CALL; n++) {
          if (paths[n]) continue;
          tried++;
          const p = await savePhoto(d.order_id, n, d.photo_urls[n]);
          paths[n] = p || "-";            // "-" = could not copy (kept so we do not retry forever)
          if (p) copied++;
        }
        await sb.from("deliveries").update({ photo_paths: paths }).eq("order_id", d.order_id);
      }
      return json({ ok: true, mode, copied, tried, waiting: Math.max(0, todo.length - (tried ? 1 : 0)), info: copied ? "" : photoInfo });
    }

    // ---- mode "orders": one group of 100 customers ----
    const offset = Math.max(0, Number(body.offset) || 0);
    const cust: any[] = [];
    for (let f = 0; ; f += 1000) {
      const { data, error } = await sb.from("customers").select("id,agency_ref,phone,cell,street,apt,name,food,hh,area,middleton,base").eq("active", true).order("id").range(f, f + 999);
      if (error) throw error;
      cust.push(...data!);
      if (data!.length < 1000) break;
    }
    const idKey = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const byId = new Map<string, any>();
    const ambiguous = new Set<string>();
    // two customers with the same ID text (e.g. bare numbers in different agencies) are never guessed: they are skipped
    for (const c of cust) { const k = idKey(c.agency_ref); if (!k) continue; if (byId.has(k)) ambiguous.add(k); else byId.set(k, c); }
    for (const k of ambiguous) byId.delete(k);
    // b783: exact ID first ("UJO - 1235" and "UJO1235#" are two different customers that strip to the same text; both were skipped).
    const exKey = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    const byEx = new Map<string, any>(), exDup = new Set<string>();
    for (const c of cust) { const k = exKey(c.agency_ref); if (!k) continue; if (byEx.has(k)) exDup.add(k); else byEx.set(k, c); }
    for (const k of exDup) byEx.delete(k);
    const findId = (v: unknown) => { const e = byEx.get(exKey(v)); if (e) return e; const k = idKey(v); return k ? byId.get(k) : undefined; };

    // ---- mode "byorder": for every order in the uploaded Scanovator export (order_map), ask Scanovator for THAT order number: delivery time, driver, receipt, pictures ----
    if (body.mode === "byorder") {
      const BATCH = 30;
      const since = body.since ? String(body.since) : "";   // only orders saved from the export after this time (e.g. today's upload)
      let q1 = sb.from("order_map").select("order_id,app_id,letters").order("order_id"); if (since) q1 = q1.gte("updated_at", since);
      const { data: allMap, error: me } = await q1.range(offset, offset + BATCH - 1);
      if (me) throw me;
      const map = allMap || [];
      let q2 = sb.from("order_map").select("order_id", { count: "exact", head: true }); if (since) q2 = q2.gte("updated_at", since);
      const { count: total } = await q2;
      const ids = map.map((m: any) => String(m.order_id));
      const have = new Map<string, any>();
      if (ids.length) { const { data: ex } = await sb.from("deliveries").select("order_id,photo_paths,snap,delivered_at,customer_id").in("order_id", ids); (ex || []).forEach((x: any) => have.set(String(x.order_id), x)); }
      let saved = 0, undelivered = 0, nocust = 0, failed = 0, skippedDone = 0;
      const rows: any[] = [];
      const one = async (m: any) => {
        const oid = String(m.order_id);
        const h = have.get(oid);
        if (h && h.delivered_at && h.customer_id) { skippedDone++; return; }
        for (let t = 0; t < 3; t++) {
          try {
            const r = await fetch(API, { method: "POST", headers: { Authorization: "Bearer " + Deno.env.get("SCANOVATOR_TOKEN"), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ store_id: STORE_ID, store_code: STORE_CODE, order_id: oid, page: 1, limit: 5 }) });
            if (r.status === 429 || r.status >= 500) { await wait(1500 * (t + 1)); continue; }
            const j = await r.json().catch(() => ({}));
            const o = (j.data || []).find((x: any) => String(x.order_id) === oid) || (j.data || [])[0];
            if (!o) { failed++; return; }
            const c = findId(m.app_id);
            if (!c) { nocust++; return; }
            const delivered = nyIso(o.actually_delivered) || ((o.photos || []).length && o.createdAtIso ? new Date(o.createdAtIso).toISOString() : null);   // pictures but no time: counts as delivered (shown at the order's creation time)
            if (!delivered) { undelivered++; return; }
            const letters = m.letters ? String(m.letters).split(/[^A-Za-z0-9]+/).filter(Boolean).map((x: string) => x.toUpperCase()).join(" ") : "";
            const urls = (o.photos || []).map(String).filter(Boolean).map(https);
            const row: any = {
              order_id: oid, customer_id: c.id, week_label: label(delivered),
              driver: String(o.driver_name || o.driver_string || ""), delivered_at: delivered, route_started: nyIso(o.route_started),
              receipt_url: o.receipt_url ? https(o.receipt_url) : "", driver_note: String(o.driver_notes || "").trim().slice(0, 500), photo_urls: urls, synced_at: new Date().toISOString(),
              photo_paths: ((h && h.photo_paths) || []).slice(0, urls.length),
              snap: h && h.snap ? h.snap : { food: c.food, hh: c.hh, area: c.area, mid: c.middleton, base: c.base, boxes: letters ? letters.split(" ").length : (Number(o.total_boxes) || 0), ...(letters ? { letters } : {}) },
            };
            rows.push(row);
            return;
          } catch { await wait(1000 * (t + 1)); }
        }
        failed++;
      };
      for (let i = 0; i < map.length; i += 6) await Promise.all(map.slice(i, i + 6).map(one));
      if (rows.length) { const { error: e2 } = await sb.from("deliveries").upsert(rows, { onConflict: "order_id" }); if (e2) throw e2; saved = rows.length; }
      const next = offset + BATCH < (total || 0) ? offset + BATCH : null;
      return json({ ok: true, mode: "byorder", offset, next, total, saved, undelivered, nocust, failed, skipped_done: skippedDone });
    }
    const wkStart = (() => {   // last Monday 00:00 New York (the delivery week is Monday to Friday)
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
      const g = (t: string) => parts.find((x) => x.type === t)!.value;
      const back = ({ Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 } as Record<string, number>)[g("weekday")];
      const d = new Date(Date.UTC(Number(g("year")), Number(g("month")) - 1, Number(g("day")) - back, 12));
      return new Date(nyIso(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")} 00:00:00`)!).getTime();
    })();
    const thisWeek = (o: any) => { const d = nyIso(o.actually_delivered); return !!d && new Date(d).getTime() >= wkStart; };
    const haveWeek = new Set<string>();   // customers that already have a delivery this week
    const owner = new Map<string, string>();   // order -> customer it is already attached to this week (so a second run keeps the same link)
    { for (let f = 0; ; f += 1000) { const { data } = await sb.from("deliveries").select("customer_id,order_id").gte("delivered_at", new Date(wkStart).toISOString()).not("customer_id", "is", null).range(f, f + 999); (data || []).forEach((x: any) => { haveWeek.add(x.customer_id); owner.set(String(x.order_id), x.customer_id); }); if ((data || []).length < 1000) break; } }   // customers that already have a delivery this week
    const byPhone = new Map<string, any[]>();
    for (const c of cust) {
      // the main phone AND the second (cell) number: an order may carry either one
      for (const k of new Set([digits(c.phone), digits(c.cell)])) {
        if (/^[2-9]\d\d[2-9]\d{6}$/.test(k)) { if (!byPhone.has(k)) byPhone.set(k, []); byPhone.get(k)!.push(c); }
      }
    }
    // once an hour every customer is checked again (extra boxes, late pictures); in between only customers that still wait for their delivery
    const fullPass = new Date().getUTCMinutes() < 15 || body.full === true;
    const phones = [...byPhone.entries()].filter(([, cs]) => fullPass || cs.some((c) => !haveWeek.has(c.id))).map(([k]) => k).sort();
    const chunk = phones.slice(offset, offset + CHUNK);
    const daysBack = Math.min(DAYS_BACK, Math.max(1, Number(body.days) || DAYS_BACK));   // quick runs ask for only the last few days
    const delivered0 = (o: any) => { const d = nyIso(o.actually_delivered); return !!d && new Date(d).getTime() > Date.now() - 6 * 864e5; };
    const since = Math.max(Date.now() - daysBack * 864e5, wkStart - 3 * 864e5);   // only this delivery week (Monday to Friday) plus 3 days for orders placed just before it
    let viaCf = 0, notInExport = 0, seen = 0, saved = 0, viaId = 0, viaPhone = 0, noMatch = 0, viaName = 0;
    const loose = body.loose === true;
    const word = body.word === true;
    const dbg = { try: 0, hit: 0, many: 0, none: 0, wk: "" };
    dbg.wk = new Date(wkStart).toISOString();
    const words = (t: unknown) => String(t ?? "").toLowerCase().split(/[^a-z\u0590-\u05ff]+/).filter(Boolean).sort().join(" ");
    const last10 = (v: unknown) => digits(v).slice(-10);
    // strict: the phone AND every word of the name must agree, and exactly ONE customer may fit
    const byNamePhone = (o: any): any => {
      const ow = words(`${o.fname || ""} ${o.lname || ""}`); if (!ow) return null;
      const hits = new Map<string, any>();
      for (const ph of [o.phone, o.cell1, o.cell2]) { const k = last10(ph); for (const c of byPhone.get(k) || []) if (words(c.name) === ow) hits.set(c.id, c); }
      return hits.size === 1 ? [...hits.values()][0] : null;
    };
    const examples: string[] = [];
    const found: any[] = [];
    // diagnostics (numbers only): skipped orders that were delivered in the last 6 days, and why they did not match
    const diag: Record<string, number> = { delivered_skipped: 0, name_unique: 0, name_several: 0, phone_only: 0, nothing: 0, no_code: 0 };
    const nameMap = new Map<string, any[]>();
    for (const c of cust) { const w = words(c.name); if (w) { if (!nameMap.has(w)) nameMap.set(w, []); nameMap.get(w)!.push(c); } }
    let withCode = 0, withOnline = 0, deliveredN = 0; const codeEx = new Set<string>(); let deliveredSample: string[] = [];
    // diagnostics: where on an order does Scanovator keep our customer ID?
    const caseKeys: string[] = [];
    const idPaths: Record<string, number> = {}; let samplePaths: string[] = []; let diagN = 0;
    const flat = (v: any, path: string, out: [string, string][], d = 0) => {
      if (v === null || v === undefined) return;
      if (typeof v === "object") { if (d >= 3) return; const ent = Array.isArray(v) ? v.slice(0, 3).map((x, i) => [String(i), x]) : Object.entries(v); for (const [k, x] of ent as any[]) flat(x, path ? path + "." + k : String(k), out, d + 1); return; }
      const t = String(v); if (t !== "") out.push([path, t]);
    };
    // Custom fields of an order (Application ID, Case description, Total Family, Food Type ...). They may be flat keys, a nested object, or a list of {name, value}.
    const cfAll = (o: any): Map<string, string> => {
      const m = new Map<string, string>(); const nk = (x: unknown) => String(x ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const walk = (v: any, d: number) => {
        if (v === null || v === undefined || d > 5) return;
        if (Array.isArray(v)) { for (const x of v.slice(0, 80)) { if (x && typeof x === "object" && !Array.isArray(x)) { const nm = x.name ?? x.label ?? x.key ?? x.field ?? x.title; const val = x.value ?? x.val ?? x.answer ?? x.text; if (nm !== undefined && val !== undefined && typeof val !== "object") { const t = String(val).trim(); if (t && !m.has(nk(nm))) m.set(nk(nm), t); continue; } } walk(x, d + 1); } return; }
        if (typeof v === "object") { for (const [k, x] of Object.entries(v)) { if (x !== null && x !== undefined && typeof x !== "object") { const t = String(x).trim(); if (t && !m.has(nk(k))) m.set(nk(k), t); } else walk(x, d + 1); } }
      };
      walk(o, 0); return m;
    };
    if (chunk.length) {
      for (let page = 1; page <= 6; page++) {
        const j = await search(chunk, page);
        if (body.find) {   // read-only search: which order holds this text (e.g. a photo file name)?
          for (const o of j.data || []) if (JSON.stringify(o).includes(String(body.find))) { const r: Record<string, string> = {}; for (const [k, v] of Object.entries(o)) { if (v === null || v === undefined || typeof v === "object") continue; const t = String(v); if (t !== "") r[k] = t.slice(0, 60); } found.push(r); }
          if (!j.pagination?.has_more || page >= 3) break; await wait(300); continue;
        }
        const rows: any[] = [];
        let oldest = Infinity;
        const unmatched: string[] = [];
        const om = new Map<string, any>();   // order number -> Application ID + box letters (uploaded from the Scanovator export)
        { const ids = (j.data || []).map((o: any) => String(o.order_id)); if (ids.length) { const r: any = await sb.from("order_map").select("order_id,app_id,letters").in("order_id", ids); if (!r.error) (r.data || []).forEach((x: any) => om.set(String(x.order_id), x)); } }
        // Our uploaded orders always carry a case description (the box letters); regular point-of-sale orders never do. When this page of results shows case descriptions at all, an order without one is skipped.
        const cfWorks = (j.data || []).some((o: any) => cfAll(o).has("casedescription"));
        for (const o of j.data || []) {
          seen++;
          const created = new Date(o.createdAtIso).getTime();
          if (created < oldest) oldest = created;
          if (created < since && !thisWeek(o)) continue;   // an order created earlier but delivered this week still counts
          // ONLY orders that were uploaded in the Scanovator export (order_map). Point-of-sale orders are never saved.
          const cf = cfAll(o), cfId = cf.get("applicationid") || cf.get("applicationidcustom") || cf.get("onlineorderid") || String(o.online_order_id ?? "").trim() || "";
          if (cfWorks && !cf.get("casedescription") && !String(om.get(String(o.order_id))?.letters ?? "").trim()) { diag.no_case = (diag.no_case || 0) + 1; continue; }
          if (body.mapOnly !== false && !(cfId && findId(cfId)) && !findId(o.customercode) && !findId(o.online_order_id)) { notInExport++; continue; }   // only UPLOADED orders (they carry our Application ID, or are in the export). Point-of-sale orders are never saved.
          if (String(o.customercode ?? "").trim()) { withCode++; if (codeEx.size < 6) codeEx.add(String(o.customercode).slice(0, 24)); }
          if (String(o.online_order_id ?? "").trim()) { withOnline++; if (codeEx.size < 6) codeEx.add("online:" + String(o.online_order_id).slice(0, 24)); }
          if (String(o.actually_delivered ?? "").trim()) { deliveredN++; if (!deliveredSample.length) { const fl2: [string, string][] = []; flat(o, "", fl2); deliveredSample = fl2.map(([pa, va]) => /^(fname|lname|phone|cell1|cell2|address|street_address|unit|city|state|zip)$/.test(pa) ? pa + "=(hidden)" : pa + "=" + va.slice(0, 18)).slice(0, 40); } }
          // match ONLY by the customer ID Scanovator keeps on the order (customer code). The phone is used just to find the orders.
          let c: any = null;
          const mp = om.get(String(o.order_id));   // used only for the box letters, never to find the customer
          if (!c && cfId) { const hit = findId(cfId); if (hit) { c = hit; viaId++; viaCf++; } }
          if (!c) for (const f of [o.customercode, o.online_order_id]) { const hit = findId(f); if (hit && idKey(f)) { c = hit; viaId++; break; } }
                    if (!c && diagN < 40) { diagN++; const fl: [string, string][] = []; flat(o, "", fl);
            const PII = /^(fname|lname|phone|cell1|cell2|address|street_address|unit|city|state|zip)$/;
            for (const [pa, va] of fl) {
              const k = idKey(va); if (k && byId.has(k)) idPaths[pa] = (idPaths[pa] || 0) + 1;
              for (const tk of va.match(/[A-Za-z]{1,4}[\s-]*\d{2,6}/g) || []) { const k2 = idKey(tk); if (k2 && byId.has(k2)) idPaths[pa + " (inside text)"] = (idPaths[pa + " (inside text)"] || 0) + 1; }
            }
            if (samplePaths.length < 60 && diagN <= 2) for (const [pa, va] of fl) samplePaths.push(PII.test(pa) ? pa + "=(hidden)" : pa + "=" + va.slice(0, 18)); }
          if (!c && delivered0(o)) {
            diag.delivered_skipped++;
            if (!String(o.customercode ?? "").trim() && !String(o.online_order_id ?? "").trim()) diag.no_code++;
            const ow = words(`${o.fname || ""} ${o.lname || ""}`); const nm = ow ? (nameMap.get(ow) || []) : [];
            if (nm.length === 1) diag.name_unique++; else if (nm.length > 1) diag.name_several++;
            else if ([o.phone, o.cell1, o.cell2].some((p: any) => byPhone.has(last10(p)))) diag.phone_only++; else diag.nothing++;
          }
          if (!c) { noMatch++; unmatched.push(String(o.order_id)); if (examples.length < 3) examples.push(String(o.customercode || o.online_order_id || "(none)").slice(0, 20)); continue; }  // only match by customer ID
          // an order with pictures but no delivery time (driver took the picture without completing the stop, e.g. BP) counts as delivered; the time shown is when the order was created
          const delivered = nyIso(o.actually_delivered) || ((o.photos || []).length && o.createdAtIso ? new Date(o.createdAtIso).toISOString() : null);
          // "Case description" (Scanovator column AI) holds the box letters of this delivery, e.g. "B" or "A,S"
          let caseRaw: any = null, caseKey = "";
          for (const [k, v] of Object.entries(o)) { if (/case/i.test(k) && v !== null && v !== undefined && typeof v !== "object" && String(v).trim()) { caseRaw = v; caseKey = k; break; } }
          if (caseKey && caseKeys.length < 3 && !caseKeys.includes(caseKey + "=" + String(caseRaw).slice(0, 12))) caseKeys.push(caseKey + "=" + String(caseRaw).slice(0, 12));
          const letters0 = caseRaw ? String(caseRaw).split(/[^A-Za-z0-9]+/).filter(Boolean).map((x) => x.toUpperCase()).join(" ") : "";
          const letters = mp && mp.letters ? String(mp.letters).split(/[^A-Za-z0-9]+/).filter(Boolean).map((x) => x.toUpperCase()).join(" ") : letters0;
          rows.push({
            order_id: String(o.order_id), customer_id: c.id,
            week_label: label(delivered || o.createdAtIso),
            driver: String(o.driver_name || o.driver_string || ""),
            delivered_at: delivered, route_started: nyIso(o.route_started),
            receipt_url: o.receipt_url ? https(o.receipt_url) : "", driver_note: String(o.driver_notes || "").trim().slice(0, 500),
            photo_urls: (o.photos || []).map(String).filter(Boolean).map(https), synced_at: new Date().toISOString(),
            snap: { food: c.food, hh: c.hh, area: c.area, mid: c.middleton, base: c.base, boxes: letters ? letters.split(" ").length : (Number(o.total_boxes) || 0), ...(letters ? { letters } : {}) },   // what the customer had when it was delivered
          });
        }
        // an order that does not match by ID must not stay attached to anybody (older syncs matched by phone)
        if (unmatched.length) { const { error: e3 } = await sb.from("deliveries").update({ customer_id: null }).in("order_id", unmatched); if (e3) throw e3; }
        if (rows.length) {
          const ids = rows.map((r) => r.order_id);
          let snapOk = true;
          let hr: any = await sb.from("deliveries").select("order_id,photo_paths,snap").in("order_id", ids);
          if (hr.error) { snapOk = false; hr = await sb.from("deliveries").select("order_id,photo_paths").in("order_id", ids); }
          const hv = new Map((hr.data || []).map((h: any) => [h.order_id, h]));
          for (const r of rows) {
            const h: any = hv.get(r.order_id);
            r.photo_paths = ((h && h.photo_paths) || []).slice(0, r.photo_urls.length);
            if (snapOk) { if (h && h.snap) r.snap = { ...h.snap, boxes: r.snap.boxes, ...(r.snap.letters ? { letters: r.snap.letters } : {}) }; } else delete r.snap;   // first food/household snapshot stays; the box count is refreshed   // keep the first snapshot; no column yet = skip it
          }
          const { error: e2 } = await sb.from("deliveries").upsert(rows, { onConflict: "order_id" });
          if (e2) throw e2;
          saved += rows.length;
        }
        if (!j.pagination?.has_more || oldest < since) break;
        await wait(500);
      }
    }
    const next = offset + CHUNK < phones.length ? offset + CHUNK : null;
    return json({ ok: true, mode, offset, next, total: phones.length, orders_seen: seen, not_in_export: notInExport, deliveries_saved: saved, via_id: viaId, via_custom_id: viaCf, via_phone: viaPhone, via_name: viaName, with_code: withCode, with_online: withOnline, delivered_n: deliveredN, code_examples: [...codeEx], delivered_sample: deliveredSample, in_window: 0, no_match: noMatch, diag, found, dbg, have_week: haveWeek.size, phone_match_codes: examples, case_keys: caseKeys, id_paths: idPaths, sample_paths: samplePaths });
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message || e) }, 500);
  }
});
