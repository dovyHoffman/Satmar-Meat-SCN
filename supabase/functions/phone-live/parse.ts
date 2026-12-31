// Turns the phone dashboard's pages and CSV files into plain data. No network here, so it can be tested alone.
const txt = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
export const secs = (t: string) => { const m = /(\d+):(\d{2}):(\d{2})/.exec(t || ""); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0; };
const num = (t: string) => Number((/-?[\d.]+/.exec(t || "") || ["0"])[0]) || 0;
export type Q = { waiting: number; answered: number; noans: number; abandoned: number; avgWait: number; avgTalk: number; maxWait: number };
export type Phone = { name: string; ext: string; state: string; paused: boolean; dur: number; caller: string; on: string; queues: Record<string, { calls: number; paused: boolean }>; last: number | null };
export type Wait = { q: string; pos: number; num: string; name: string; wait: number };

export function parseLive(h: string) {
  const queues: Record<string, Q> = {}, v = (q: string, k: string) => { const m = new RegExp("id=['\"]" + q + "_" + k + "['\"][^>]*>([^<]*)<").exec(h); return m ? m[1] : ""; };
  for (const m of h.matchAll(/id=['"](\d+)_Waiting['"]/g)) {
    const q = m[1]; if (q === "0") continue;
    queues[q] = { waiting: num(v(q, "Waiting")), answered: num(v(q, "Answered")), noans: num(v(q, "Unanswered")), abandoned: num(v(q, "Abandoned")), avgWait: secs(v(q, "AvgWait")), avgTalk: secs(v(q, "AvgDuration")), maxWait: secs(v(q, "Maxwaittime")) };
  }
  const phones: Record<string, Phone> = {}, waiting: Wait[] = [];
  for (const r of h.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const raw = [...r[1].matchAll(/<td[^>]*>([\s\S]*?)(?=<\/td>|<td[\s>]|$)/gi)].map((c) => c[1]), c = raw.map(txt);
    if (raw.length >= 9 && /^\d+$/.test(c[0]) && queues[c[0]] && /[A-Za-z]/.test(c[2]) && !/_Waiting/.test(r[1])) {
      const act = raw.slice(9).join(" "), paused = /unpauseagent\s*\(/.test(act) || /^paused$/i.test(c[2]), ago = /(\d+)\s*min/.exec(c[7]);
      const p = phones[c[1]] ||= { name: c[1], ext: (/(?:Local|SIP|PJSIP|Agent)\/(\d+)/i.exec(raw[1]) || ["", ""])[1], state: c[2], paused, dur: 0, caller: "", on: "", queues: {}, last: null };
      p.queues[c[0]] = { calls: num(c[8]), paused };
      if (!/^paused$/i.test(c[2])) p.state = c[2];
      p.paused = p.paused && paused; p.dur = Math.max(p.dur, secs(c[3])); p.caller ||= c[4]; p.on ||= c[5]; if (ago) p.last = p.last === null ? +ago[1] : Math.min(p.last, +ago[1]);
    } else if (raw.length === 4 && queues[c[0]] && /^\d+$/.test(c[1]) && /\d+:\d{2}:\d{2}/.test(c[3])) {
      const m = /^(\+?[\d#*]*)\s*-?\s*(.*)$/.exec(c[2]); waiting.push({ q: c[0], pos: +c[1], num: m ? m[1] : "", name: m ? m[2] : c[2], wait: secs(c[3]) });
    }
  }
  return { queues, phones: Object.values(phones), waiting };
}

export function parseCsv(t: string) {
  const out: string[][] = []; let row: string[] = [], f = "", q = false;
  for (let i = 0; i < t.length; i++) { const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(f); f = ""; } else if (c === "\n") { row.push(f.replace(/\r$/, "")); out.push(row); row = []; f = ""; } else f += c; }
  if (f || row.length) { row.push(f); out.push(row); }
  return out.filter((r) => r.length > 1);
}
const day = (d: string) => d.replace(/^(\d{2})-(\d{2})-(\d{4}).*$/, "$3-$1-$2");
// detail: Date, Queue, Agent, Number, Event, Wait, Talk, id · agent detail (one day only): Date, Queue, Agent, Event, Data, Duration
export function buildReport(det: string[][], ag: string[][] | null) {
  type S = { n: number; talk: number; wait: number };
  const users: Record<string, { q: Record<string, S>; days: Record<string, number> }> = {}, queues: Record<string, { rec: number; ans: number; hung: number; noans: number; wait: number; talk: number }> = {};
  const hours: Record<string, Record<string, [number, number]>> = {}, missed: { at: string; q: string; num: string; wait: number; why: string; later: string }[] = [], ansAt: Record<string, string[]> = {};
  const rows = det.filter((r) => /^\d{2}-\d{2}-\d{4} /.test(r[0]));
  for (const r of rows) {
    const [d, q, a, n, ev] = r, w = secs(r[5]), t = secs(r[6]), at = day(d) + " " + d.slice(11), h = d.slice(11, 13), ans = !!a && a !== "NONE" && !/ABANDON|EXIT|TIMEOUT|FULL/i.test(ev);
    const Q = queues[q] ||= { rec: 0, ans: 0, hung: 0, noans: 0, wait: 0, talk: 0 }; Q.rec++; Q.wait += w;
    const H = (hours[q] ||= {})[h] ||= [0, 0];
    if (ans) { Q.ans++; Q.talk += t; H[0]++; const U = users[a] ||= { q: {}, days: {} }, s = U.q[q] ||= { n: 0, talk: 0, wait: 0 }; s.n++; s.talk += t; s.wait += w; U.days[day(d)] = (U.days[day(d)] || 0) + 1; if (n) (ansAt[n] ||= []).push(at); }
    else { H[1]++; const hung = /ABANDON/i.test(ev); if (hung) Q.hung++; else Q.noans++; missed.push({ at, q, num: n, wait: w, why: hung ? "Hung up" : "No answer", later: "" }); }
  }
  for (const m of missed) m.later = m.num ? (ansAt[m.num] || []).find((x) => x > m.at && x.slice(0, 10) === m.at.slice(0, 10))?.slice(11, 16) || "" : "";
  missed.sort((a, b) => a.at < b.at ? 1 : -1);
  const first: { name: string; at: string; q: string }[] = [];
  if (ag) for (const r of ag) if (/^END PAUSE/.test(r[3] || "") && !first.some((x) => x.name === r[2])) first.push({ name: r[2], at: r[0].slice(11, 16), q: r[1] });
  first.sort((a, b) => a.at < b.at ? -1 : 1);
  return { users, queues, hours, missed: missed.slice(0, 500), missedAll: missed.length, first: ag ? first : null };
}
