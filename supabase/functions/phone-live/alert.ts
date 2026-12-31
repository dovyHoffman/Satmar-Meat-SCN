// Email alerts for the phone queues (owner, Dec 31 2026). Decides only; no network here, so it can be tested alone.
import type { parseLive } from "./parse.ts";
type Live = ReturnType<typeof parseLive>;
export type Al = { on: boolean; to: string; every: number; pauseMin: number; wait: Record<string, number>; hours: Record<string, [string, string] | null>; quiet: { on: boolean; d: number; from: string; to: string }; hol: Record<string, boolean> };
export type St = { since?: Record<string, number>; mail?: number; at?: number; err?: string; note?: string };
// Jewish holidays (Hebrew calendar, outside Israel). 1 = no alerts unless he changes it. The same list is in calls.js.
const HM = (ms: number): [string, number] => { const p: any = Object.fromEntries(new Intl.DateTimeFormat("en-u-ca-hebrew", { timeZone: "America/New_York", day: "numeric", month: "long" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return [String(p.month), Number(p.day)]; };
const HOLS: [string, string, number, (m: string, d: number, y: () => boolean) => boolean][] = [
  ["erh", "Erev Rosh Hashana", 1, (m, d) => m === "Elul" && d === 29], ["rh", "Rosh Hashana", 1, (m, d) => m === "Tishri" && d <= 2], ["eyk", "Erev Yom Kippur", 1, (m, d) => m === "Tishri" && d === 9], ["yk", "Yom Kippur", 1, (m, d) => m === "Tishri" && d === 10],
  ["esuk", "Erev Sukkos", 1, (m, d) => m === "Tishri" && d === 14], ["suk", "Sukkos, first days", 1, (m, d) => m === "Tishri" && (d === 15 || d === 16)], ["csuk", "Chol Hamoed Sukkos", 0, (m, d) => m === "Tishri" && d >= 17 && d <= 20], ["hosh", "Hoshana Rabba (erev Shmini Atzeres)", 1, (m, d) => m === "Tishri" && d === 21], ["sa", "Shmini Atzeres and Simchas Torah", 1, (m, d) => m === "Tishri" && (d === 22 || d === 23)],
  ["chan", "Chanukah", 0, (m, d, y) => (m === "Kislev" && d >= 25) || (m === "Tevet" && y())], ["epur", "Erev Purim", 0, (m, d) => (m === "Adar" || m === "Adar II") && d === 13], ["pur", "Purim", 1, (m, d) => (m === "Adar" || m === "Adar II") && d === 14], ["shp", "Shushan Purim", 0, (m, d) => (m === "Adar" || m === "Adar II") && d === 15],
  ["epes", "Erev Pesach", 1, (m, d) => m === "Nisan" && d === 14], ["pes", "Pesach, first days", 1, (m, d) => m === "Nisan" && (d === 15 || d === 16)], ["cpes", "Chol Hamoed Pesach", 0, (m, d) => m === "Nisan" && d >= 17 && d <= 19], ["epes2", "Erev last days of Pesach", 1, (m, d) => m === "Nisan" && d === 20], ["pes2", "Pesach, last days", 1, (m, d) => m === "Nisan" && (d === 21 || d === 22)],
  ["lag", "Lag Baomer", 0, (m, d) => m === "Iyar" && d === 18], ["eshv", "Erev Shavuos", 1, (m, d) => m === "Sivan" && d === 5], ["shv", "Shavuos", 1, (m, d) => m === "Sivan" && (d === 6 || d === 7)], ["tb", "Tisha B'Av", 0, (m, d) => m === "Av" && d === 9],
];
// the holiday keys of the day that ms falls on (daytime, New York)
export const holOf = (ms: number): string[] => { const [m, d] = HM(ms), near = () => { for (let i = 1; i < 8; i++) { const x = HM(ms - i * 864e5); if (x[0] === "Kislev" && x[1] === 25) return true; } return false; }; return HOLS.filter((h) => h[3](m, d, near)).map((h) => h[0]); };
export const AL_DEF: Al = { on: true, to: "office@satmarmeat.com", every: 15, pauseMin: 2, wait: { "168": 5, "189": 3 },
  hours: { "0": ["11:00", "17:00"], "1": ["09:00", "17:00"], "2": ["09:00", "17:00"], "3": ["09:00", "17:00"], "4": ["09:00", "17:00"], "5": ["09:00", "12:00"], "6": null }, quiet: { on: true, d: 4, from: "09:00", to: "10:30" }, hol: Object.fromEntries(HOLS.map((h) => [h[0], !!h[2]])) };
const T = /^([01]\d|2[0-3]):[0-5]\d$/, mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5), num = (x: unknown, a: number, b: number, d: number) => { const n = Math.round(Number(x)); return x !== "" && x != null && n >= a && n <= b ? n : d; };
export function cleanAl(n: any, old: Al): Al {
  n = n || {}; const hours: Al["hours"] = {};
  for (let d = 0; d < 7; d++) { const h = n.hours && String(d) in n.hours ? n.hours[d] : old.hours[d]; hours[d] = Array.isArray(h) && T.test(h[0]) && T.test(h[1]) && h[0] < h[1] ? [h[0], h[1]] : null; }
  const to = String(n.to ?? old.to).split(/[,;\s]+/).filter((x) => /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(x)).slice(0, 5).join(", ") || old.to, q = { ...old.quiet, ...(n.quiet || {}) };
  return { on: n.on !== false, to, every: num(n.every, 5, 120, old.every), pauseMin: num(n.pauseMin, 1, 60, old.pauseMin), wait: { "168": num(n.wait?.["168"], 1, 60, old.wait["168"]), "189": num(n.wait?.["189"], 1, 60, old.wait["189"]) }, hours,
    quiet: T.test(q.from) && T.test(q.to) && q.from < q.to ? { on: q.on !== false, d: num(q.d, 0, 6, 4), from: q.from, to: q.to } : old.quiet,
    hol: Object.fromEntries(HOLS.map((h) => [h[0], typeof n.hol?.[h[0]] === "boolean" ? n.hol[h[0]] : old.hol[h[0]]])) };
}
export function nyNow(ms: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { d: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday), m: +p.hour * 60 + +p.minute, s: +p.second };
}
export const isOpen = (a: Al, ms: number) => { const n = nyNow(ms), h = a.hours[n.d]; return !!h && n.m >= mins(h[0]) && n.m < mins(h[1]) && !holOf(ms).some((k) => a.hol[k]); };
const clk = (s: number) => Math.floor(s / 60) + ":" + String(Math.round(s) % 60).padStart(2, "0");
const fph = (n: string) => { const d = n.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""); return d.length === 10 ? d.slice(0, 3) + "-" + d.slice(3, 6) + "-" + d.slice(6) : n || "no number"; };
const online = (s: string) => !/unavail|invalid|logged|unknown/i.test(s);

// returns the new state and, when one is due, the email. One general email for both queues, then at most one every a.every minutes.
export function decide(L: Live, a: Al, names: Record<string, string>, st: St, now: number): { st: St; mail: { subject: string; lines: string[] } | null } {
  const n = nyNow(now), h = a.hours[n.d], since: Record<string, number> = { ...(st.since || {}) };
  if (!a.on || !h || !isOpen(a, now)) return { st: { ...st, since: {} }, mail: null };
  const opened = now - ((n.m - mins(h[0])) * 60 + n.s) * 1000, quiet = a.quiet.on && n.d === a.quiet.d && n.m >= mins(a.quiet.from) && n.m < mins(a.quiet.to);
  const lab = (q: string) => (names[q] ? names[q] + " " : "Queue ") + q, bad: string[] = [], lines: string[] = [], head: string[] = [];
  for (const q of ["168", "189"]) {
    if (!L.queues[q]) continue;
    const P = L.phones.filter((p) => p.queues[q]), up = P.filter((p) => !p.queues[q].paused && online(p.state)), W = L.waiting.filter((w) => w.q === q).sort((x, y) => y.wait - x.wait);
    if (up.length) delete since[q]; else since[q] = Math.max(since[q] || now, opened);
    const none = !up.length && now - since[q] >= a.pauseMin * 60e3 - 5e3, long = quiet ? [] : W.filter((w) => w.wait >= a.wait[q] * 60), cnt = Math.max(W.length, L.queues[q].waiting);
    if (none) { bad.push(q); head.push("everyone is paused on " + lab(q)); }
    if (long.length) { bad.push(q); head.push(long.length + (long.length === 1 ? " call" : " calls") + " waiting over " + a.wait[q] + " min on " + lab(q)); }
    lines.push("**" + lab(q) + ": " + cnt + (cnt === 1 ? " call" : " calls") + " waiting" + (long.length ? ", " + long.length + " over " + a.wait[q] + " minutes" : "") + (W.length ? ", longest " + clk(W[0].wait) : "") + "**");
    lines.push(up.length ? "On the queue: " + up.map((p) => p.name + (/^not in use$/i.test(p.state) ? " (free)" : /ring/i.test(p.state) ? " (ringing)" : " (on a call)")).join(", ") : "Nobody is on this queue. Everyone is paused or offline.");
    if (W.length) lines.push(W.slice(0, 15).map((w) => fph(w.num) + " - " + clk(w.wait)).join("\n") + (W.length > 15 ? "\nand " + (W.length - 15) + " more" : ""));
  }
  const out: St = { ...st, since };
  if (!bad.length || (st.mail && now - st.mail < a.every * 60e3 - 20e3)) return { st: out, mail: null };
  return { st: { ...out, mail: now }, mail: { subject: "Phone alert: " + head.join("; "), lines } };
}
