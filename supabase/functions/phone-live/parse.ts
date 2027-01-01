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
// Staff time from the agent detail (Date, Queue(s), Agent, Event, Data, Duration). Pauses are logged per queue.
// available = not paused (on calls counts too). A break = paused and back the same day, or paused right now.
// rang = the phone rang the full time (15 s) and was not picked up. REJECT is not counted: it is the system trying a phone that is already on a call.
// Someone who was never paused the evening before has no "END PAUSE": then the first call or ring of the day is used, and carry is set.
export type Seg = [number, number];
export type Staff = { days: number; first: number; carry: boolean; onNow: boolean; avail: number; n: number; paused: number; rang: number; breaks: [number, number, number][]; segs: Seg[]; q: Record<string, { avail: number; n: number; paused: number; rang: number; onNow: boolean; days: number; first: number; carry: boolean; segs: Seg[]; breaks: [number, number, number][] }> };
const SQ = ["168", "189", "177"], tsec = (d: string) => secs(d.slice(11));
function gaps(S: Seg[], end: number, live: boolean) { const b: [number, number, number][] = []; for (let i = 1; i < S.length; i++) b.push([S[i - 1][1], S[i][0], 0]); if (live && S.length && S[S.length - 1][1] < end) b.push([S[S.length - 1][1], end, 1]); return b; }
// closeSec: after closing time, someone who is paused has gone home, so that last pause is not counted (the same as on past days)
export function staffOf(ag: string[][], today: string, nowSec: number, closeSec = 86400) {
  const seen = new Set<string>(), by: Record<string, Record<string, { t: number; q: string[]; e: string }[]>> = {}, out: Record<string, Staff> = {};
  for (const r of ag) { if (!/^\d{2}-\d{2}-\d{4} /.test(r[0]) || !r[2] || r[2] === "NONE") continue; const k = r.join("|"); if (seen.has(k)) continue; seen.add(k); ((by[r[2]] ||= {})[day(r[0])] ||= []).push({ t: tsec(r[0]), q: r[1].split(/\s*,\s*/), e: r[3] || "" }); }
  for (const name of Object.keys(by)) for (const d of Object.keys(by[name]).sort()) {
    const E = by[name][d].map((x, i) => ({ ...x, i })).sort((a, b) => a.t - b.t || a.i - b.i), live = d === today, end = live ? Math.max(nowSec, E[E.length - 1].t) : E[E.length - 1].t, all: Seg[] = [], cat: Seg[] = [], O = out[name] ||= { days: 0, first: -1, carry: false, onNow: false, avail: 0, n: 0, paused: 0, rang: 0, breaks: [], segs: [], q: {} };
    let carry = false;
    for (const q of SQ) {
      const Q = E.filter((x) => x.q.includes(q)); if (!Q.length) continue;
      const S: Seg[] = []; let on = -1, known = false, rang = 0, off = -1, qc = false;
      for (const x of Q) {
        if (/^END PAUSE/.test(x.e)) { if (on < 0) on = x.t; known = true; }
        else if (/^START PAUSE/.test(x.e)) { if (on >= 0) { S.push([on, x.t]); off = x.t; } on = -1; known = true; } // "pause all" is logged on queues the person was never on: that alone never means they were on
        else { // a call or ring proves they were on: never paused since yesterday, or an unpause the phone system did not log (30 s after a pause, so a call already ringing does not count)
          if (!known) { on = x.t; known = true; carry = true; qc = true; }
          else if (on < 0 && /^(START CALL|FAILED)/.test(x.e) && (off < 0 || x.t - off > 30)) on = x.t;
          if (/^FAILED/.test(x.e)) rang++;
        }
      }
      const onNow = live && on >= 0; if (on >= 0) S.push([on, end]);
      if (!S.length) continue;
      const g = gaps(S, end, live && nowSec < closeSec), T = O.q[q] ||= { avail: 0, n: 0, paused: 0, rang: 0, onNow: false, days: 0, first: -1, carry: false, segs: [], breaks: [] };
      T.avail += S.reduce((a, x) => a + x[1] - x[0], 0); T.n += g.length; T.paused += g.reduce((a, x) => a + x[1] - x[0], 0); T.rang += rang; T.onNow = onNow; T.days++; T.first = S[0][0]; T.carry = qc; T.segs = S; T.breaks = g; O.rang += rang; (q === "177" ? cat : all).push(...S);
    }
    // Catering is often never paused, so it would hide a real pause: the totals use 168 and 189, and 177 only for someone who was on nothing else
    const only = !all.length; if (only) all.push(...cat); if (!all.length) continue;
    all.sort((a, b) => a[0] - b[0]); const U: Seg[] = []; for (const x of all) { const l = U[U.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else U.push([x[0], x[1]]); }
    const g = gaps(U, end, live && nowSec < closeSec); O.days++; O.first = U[0][0]; O.carry = carry && !E.some((x) => /^END PAUSE/.test(x.e) && x.t === U[0][0]); O.onNow = SQ.some((q) => (only || q !== "177") && O.q[q]?.onNow);
    O.avail += U.reduce((a, x) => a + x[1] - x[0], 0); O.n += g.length; O.paused += g.reduce((a, x) => a + x[1] - x[0], 0); O.breaks = g; O.segs = U;
  }
  for (const n of Object.keys(out)) if (!out[n].days) delete out[n];
  return out;
}
// detail: Date, Queue, Agent, Number, Event, Wait, Talk, id · agent detail (one day only): Date, Queue, Agent, Event, Data, Duration
export function buildReport(det: string[][], ag: string[][] | null, today = "", nowSec = 0, closeSec = 86400) {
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
  return { users, queues, hours, missed: missed.slice(0, 500), missedAll: missed.length, staff: ag ? staffOf(ag, today, nowSec, closeSec) : null };
}
