// Live calls (owner, Dec 31): reads the office phone dashboard (Asternic) for the Live calls page. Read only.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type, apikey, x-client-info" };
const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "content-type": "application/json" } });
const BASE = "http://80lee.ddns.net:30081/stats/";
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u?.user) return j({ error: "Sign in first." }, 401);
    const { data: p } = await sb.from("profiles").select("role,active").eq("id", u.user.id).single();
    if (!p || !p.active || p.role !== "owner") return j({ error: "Not allowed." }, 403);
    const body = await req.json().catch(() => ({}));
    if (body.action === "ping") {
      const t = Date.now();
      try {
        const r = await fetch(BASE + "index.php", { signal: AbortSignal.timeout(15000) }), h = await r.text();
        return j({ status: r.status, ms: Date.now() - t, asternic: /Asternic/i.test(h), login: /name=.?password/i.test(h) });
      } catch (e) { return j({ unreachable: String((e as Error).message || e), ms: Date.now() - t }); }
    }
    return j({ error: "Unknown action." }, 400);
  } catch (e) { return j({ error: String((e as Error).message || e) }, 500); }
});
