// Phone menu -> ElevenLabs recording. The ElevenLabs key lives ONLY in the server table private_keys
// (no policy: the website cannot read it). Deploy with "Verify JWT" OFF (the function checks the user itself).
//
// Calls (POST, signed-in user):
//   {action:"status"}                      -> {hasKey, voice}              owner / admin / manager
//   {action:"setkey", key:"..."}           -> {ok:true}                    OWNER only
//   {action:"speak", menu:"supper", text}  -> {url, dl, name, voice} (mp3 saved in private bucket menu-recordings)
//   {action:"get", menu}                   -> {url, dl, name} or {none:true}  owner / admin / manager,
//        and only if that menu is APPROVED for this week and the text is exactly the approved text.
//   {action:"pbxtoken"}                    -> {token} OWNER only: makes the key for the office phone helper (shown once)
//
// Office phone system (FreePBX at the office, b943). The helper on the phone system calls every minute with
// header x-pbx-token (no user sign-in). It can ONLY read the menu recordings marked "send to office phone":
//   {pbx:"next"}                           -> {jobs:[{menu, req, url, targets:[recording names]}]}
//   {pbx:"done", menu, req, ok, error}     -> {ok:true}
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, apikey, x-client-info, x-pbx-token",
};
const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "content-type": "application/json" } });
const VOICE_NAME = "Liam";

function weekLabel(): string {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
  d.setHours(12, 0, 0, 0); const w = d.getDay(); d.setDate(d.getDate() + (w === 0 ? 1 : 1 - w));
  return (d.getMonth() + 1) + "/" + d.getDate();
}

// Owner's file naming: week44 = the week of Monday 11/30/2026, +1 every week (week45 next week).
function weekNo(): number {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
  d.setHours(12, 0, 0, 0); const w = d.getDay(); d.setDate(d.getDate() + (w === 0 ? 1 : 1 - w));
  return 44 + Math.round((d.getTime() - new Date(2026, 10, 30, 12).getTime()) / (7 * 86400e3));
}
async function links(menu: string) {
  const path = weekLabel().replace("/", "-") + "/" + menu + ".mp3";
  const name = "week" + weekNo() + (menu === "supper" ? "suppers" : menu) + ".mp3";
  const a = await sb.storage.from("menu-recordings").createSignedUrl(path, 3600);
  const d = await sb.storage.from("menu-recordings").createSignedUrl(path, 3600, { download: name });
  return { url: a.data?.signedUrl || "", dl: d.data?.signedUrl || "", name };
}

const PBX_TARGETS: Record<string, string[]> = {
  supper: ["260420-500-meals-1-1"],
  shabbos: ["260420-500-meals-1-2"],
  raw: ["260420-500-meals-1-3", "260202-meals-2"],
};
// Fixed sound file on the phone system for each menu (custom/<name>), the same every week (owner, Dec 27).
const PBX_FILE: Record<string, string> = { supper: "supperMenu", shabbos: "shabbosMenu", raw: "rawMenu" };
const sha = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))).map((b) => b.toString(16).padStart(2, "0")).join("");
const nyNow = () => new Date().toLocaleString("en-US", { timeZone: "America/New_York" });

async function pbx(req: Request, tok: string) {
  const want = (await sb.from("private_keys").select("value").eq("name", "pbx_token").maybeSingle()).data?.value;
  if (!want || (await sha(tok)) !== want) return j({ error: "Not allowed." }, 403);
  const body = await req.json().catch(() => ({}));
  await sb.from("app_settings").upsert({ key: "pbx_seen", value: { at: Date.now(), ny: nyNow() }, updated_at: new Date().toISOString() });
  const { data: row } = await sb.from("app_settings").select("value").eq("key", "phone_menus").maybeSingle();
  const v = (row?.value || {}) as any;
  if (v.week !== weekLabel()) return j({ jobs: [] });
  if (body.pbx === "next") {
    const jobs = [];
    for (const menu of Object.keys(PBX_TARGETS)) {
      const q = v[menu]?.pbx; if (!q || q.st !== "wait") continue;
      // copy: use the audio the recording already plays on the phone system (e.g. last week's Raw) under the fixed name
      if (q.copy) { jobs.push({ menu, req: q.req, copy: true, targets: PBX_TARGETS[menu], file: PBX_FILE[menu] }); continue; }
      const path = weekLabel().replace("/", "-") + "/" + menu + ".mp3";
      const a = await sb.storage.from("menu-recordings").createSignedUrl(path, 600);
      if (!a.data?.signedUrl) continue;
      jobs.push({ menu, req: q.req, url: a.data.signedUrl, targets: PBX_TARGETS[menu], file: PBX_FILE[menu] });
    }
    return j({ jobs, targets: PBX_TARGETS, files: PBX_FILE });
  }
  if (body.pbx === "done") {
    const menu = String(body.menu || ""), q = v[menu]?.pbx;
    if (!q || String(q.req) !== String(body.req)) return j({ ok: true, stale: true });
    q.st = body.ok ? "ok" : "err"; q.done = nyNow(); q.error = body.ok ? "" : String(body.error || "failed").slice(0, 300);
    const { error } = await sb.from("app_settings").upsert({ key: "phone_menus", value: v, updated_at: new Date().toISOString() });
    return error ? j({ error: error.message }, 500) : j({ ok: true });
  }
  return j({ error: "Unknown action." }, 400);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const ptok = req.headers.get("x-pbx-token");
    if (ptok) return await pbx(req, ptok);
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u?.user) return j({ error: "Sign in first." }, 401);
    const { data: p } = await sb.from("profiles").select("role,active,name").eq("id", u.user.id).single();
    if (!p || !p.active) return j({ error: "Not allowed." }, 403);
    const role = String(p.role);
    const body = await req.json().catch(() => ({}));
    // listening to a finished recording ("get") is open to every active user (the Menu page); everything else stays owner / admin / manager
    if (body.action !== "get" && !["owner", "admin", "manager"].includes(role)) return j({ error: "Not allowed." }, 403);
    const getKey = async () => (await sb.from("private_keys").select("value").eq("name", "elevenlabs").maybeSingle()).data?.value as string | undefined;

    if (body.action === "pbxtoken") {
      if (role !== "owner") return j({ error: "Only the owner can make the office phone key." }, 403);
      const t = Array.from(crypto.getRandomValues(new Uint8Array(24))).map((b) => b.toString(16).padStart(2, "0")).join("");
      const { error } = await sb.from("private_keys").upsert({ name: "pbx_token", value: await sha(t), updated_at: new Date().toISOString(), updated_by: p.name || "" });
      return error ? j({ error: "Not saved: " + error.message }, 500) : j({ token: t });
    }
    if (body.action === "status") return j({ hasKey: !!(await getKey()), voice: VOICE_NAME });

    if (body.action === "setkey") {
      if (role !== "owner") return j({ error: "Only the owner can set the key." }, 403);
      const k = String(body.key || "").trim();
      if (k.length < 20 || /\s/.test(k)) return j({ error: "That does not look like an ElevenLabs key." }, 400);
      const t = await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": k } });
      if (!t.ok) return j({ error: "ElevenLabs did not accept this key (" + t.status + "). Not saved." }, 400);
      const { error } = await sb.from("private_keys").upsert({ name: "elevenlabs", value: k, updated_at: new Date().toISOString(), updated_by: p.name || "" });
      if (error) return j({ error: "Not saved: " + error.message }, 500);
      return j({ ok: true });
    }

    if (body.action === "speak") {
      const key = await getKey(); if (!key) return j({ error: "The ElevenLabs key is not set yet." }, 400);
      const menu = String(body.menu || ""), text = String(body.text || "");
      if (!["supper", "shabbos", "raw"].includes(menu) || !text.trim()) return j({ error: "Nothing to record." }, 400);
      const { data: row } = await sb.from("app_settings").select("value").eq("key", "phone_menus").maybeSingle();
      const v = row?.value as any, m = v && v.week === weekLabel() ? v[menu] : null;
      if (!m || m.status !== "approved" || String(m.txt ?? "") !== text) return j({ error: "This menu is not approved (or the text changed). Approve it first." }, 409);
      const vs = await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": key } });
      if (!vs.ok) return j({ error: "ElevenLabs refused the key (" + vs.status + ")." }, 502);
      const list = ((await vs.json()).voices || []) as any[];
      const voice = list.find((x) => String(x.name).toLowerCase().startsWith(VOICE_NAME.toLowerCase()));
      if (!voice) return j({ error: "The voice " + VOICE_NAME + " is not in this ElevenLabs account." }, 404);
      const ms = await fetch("https://api.elevenlabs.io/v1/models", { headers: { "xi-api-key": key } });
      const models = ms.ok ? ((await ms.json()) as any[]) : [];
      const model = models.find((x) => /v4/i.test(String(x.name) + " " + String(x.model_id)) && x.can_do_text_to_speech !== false);
      if (!model) return j({ error: "The model Eleven v4 was not found in this ElevenLabs account (" + (ms.ok ? "models it offers: " + models.filter((x) => x.can_do_text_to_speech !== false).map((x) => x.name + " = " + x.model_id).join("; ") : "could not read the model list, " + ms.status) + "). Nothing was recorded." }, 404);
      const r = await fetch("https://api.elevenlabs.io/v1/text-to-speech/" + voice.voice_id + "?output_format=mp3_44100_128", {
        method: "POST", headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
        body: JSON.stringify({ text, model_id: model.model_id, voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
      });
      if (!r.ok) return j({ error: "ElevenLabs could not make the recording (" + r.status + "): " + (await r.text()).slice(0, 200) }, 502);
      const path = weekLabel().replace("/", "-") + "/" + menu + ".mp3";
      const up = await sb.storage.from("menu-recordings").upload(path, new Uint8Array(await r.arrayBuffer()), { contentType: "audio/mpeg", upsert: true });
      if (up.error) return j({ error: "Recording made but not saved: " + up.error.message }, 500);
      return j({ ...(await links(menu)), voice: voice.name });
    }
    if (body.action === "get") {
      const menu = String(body.menu || "");
      if (!["supper", "shabbos", "raw"].includes(menu)) return j({ error: "Unknown menu." }, 400);
      const l = await links(menu); return l.url ? j(l) : j({ none: true });
    }
    return j({ error: "Unknown action." }, 400);
  } catch (e) { return j({ error: String((e as Error).message || e) }, 500); }
});
