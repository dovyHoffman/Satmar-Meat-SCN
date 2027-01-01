// Email alerts for the phone queues (owner, Dec 31 2026). Decides only; no network here, so it can be tested alone.
import type { parseLive } from "./parse.ts";
type Live = ReturnType<typeof parseLive>;
// a holiday is: off (no alerts), fri / sun (that day's hours), reg (a regular day), or its own hours
export type Hol = "off" | "fri" | "sun" | "reg" | [string, string];
export type Al = { on: boolean; to: string; every: number; pauseMin: number; wait: Record<string, number>; hours: Record<string, [string, string] | null>; quiet: { on: boolean; d: number; from: string; to: string }; hol: Record<string, Hol> };
export type St = { since?: Record<string, number>; tx?: Record<string, number>; txNote?: string; txAt?: number; mail?: number; at?: number; err?: string; note?: string };
// Jewish holidays (Hebrew calendar, outside Israel). The third value is what he chose on Dec 31. The same list is in calls.js.
const HM = (ms: number): [string, number] => { const p: any = Object.fromEntries(new Intl.DateTimeFormat("en-u-ca-hebrew", { timeZone: "America/New_York", day: "numeric", month: "long" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return [String(p.month), Number(p.day)]; };
const HOLS: [string, string, Hol, (m: string, d: number, y: () => boolean) => boolean][] = [
  ["erh", "Erev Rosh Hashana", "fri", (m, d) => m === "Elul" && d === 29], ["rh", "Rosh Hashana", "off", (m, d) => m === "Tishri" && d <= 2], ["eyk", "Erev Yom Kippur", "fri", (m, d) => m === "Tishri" && d === 9], ["yk", "Yom Kippur", "off", (m, d) => m === "Tishri" && d === 10],
  ["esuk", "Erev Sukkos", "fri", (m, d) => m === "Tishri" && d === 14], ["suk", "Sukkos, first days", "off", (m, d) => m === "Tishri" && (d === 15 || d === 16)], ["csuk", "Chol Hamoed Sukkos", "off", (m, d) => m === "Tishri" && d >= 17 && d <= 20], ["hosh", "Hoshana Rabba (erev Shmini Atzeres)", "fri", (m, d) => m === "Tishri" && d === 21], ["sa", "Shmini Atzeres and Simchas Torah", "off", (m, d) => m === "Tishri" && (d === 22 || d === 23)],
  ["chan", "Chanukah", "reg", (m, d, y) => (m === "Kislev" && d >= 25) || (m === "Tevet" && y())], ["epur", "Erev Purim", "fri", (m, d) => (m === "Adar" || m === "Adar II") && d === 13], ["pur", "Purim", "off", (m, d) => (m === "Adar" || m === "Adar II") && d === 14], ["shp", "Shushan Purim", "sun", (m, d) => (m === "Adar" || m === "Adar II") && d === 15],
  ["epes", "Erev Pesach", "fri", (m, d) => m === "Nisan" && d === 14], ["pes", "Pesach, first days", "off", (m, d) => m === "Nisan" && (d === 15 || d === 16)], ["cpes", "Chol Hamoed Pesach", "off", (m, d) => m === "Nisan" && d >= 17 && d <= 19], ["epes2", "Erev last days of Pesach", "fri", (m, d) => m === "Nisan" && d === 20], ["pes2", "Pesach, last days", "off", (m, d) => m === "Nisan" && (d === 21 || d === 22)],
  ["lag", "Lag Baomer", "reg", (m, d) => m === "Iyar" && d === 18], ["eshv", "Erev Shavuos", "fri", (m, d) => m === "Sivan" && d === 5], ["shv", "Shavuos", "off", (m, d) => m === "Sivan" && (d === 6 || d === 7)], ["tb", "Tisha B'Av", "reg", (m, d) => m === "Av" && d === 9],
];
// the holiday keys of the day that ms falls on (daytime, New York)
export const holOf = (ms: number): string[] => { const [m, d] = HM(ms), near = () => { for (let i = 1; i < 8; i++) { const x = HM(ms - i * 864e5); if (x[0] === "Kislev" && x[1] === 25) return true; } return false; }; return HOLS.filter((h) => h[3](m, d, near)).map((h) => h[0]); };
export const AL_DEF: Al = { on: true, to: "office@satmarmeat.com", every: 15, pauseMin: 2, wait: { "168": 5, "189": 3 },
  hours: { "0": ["11:00", "17:00"], "1": ["09:00", "17:00"], "2": ["09:00", "17:00"], "3": ["09:00", "17:00"], "4": ["09:00", "17:00"], "5": ["09:00", "12:00"], "6": null }, quiet: { on: true, d: 4, from: "09:00", to: "10:30" }, hol: Object.fromEntries(HOLS.map((h) => [h[0], h[2]])) };
const T = /^([01]\d|2[0-3]):[0-5]\d$/, mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5), num = (x: unknown, a: number, b: number, d: number) => { const n = Math.round(Number(x)); return x !== "" && x != null && n >= a && n <= b ? n : d; };
const okHol = (v: any) => ["off", "fri", "sun", "reg"].includes(v) || (Array.isArray(v) && v.length === 2 && T.test(v[0]) && T.test(v[1]) && v[0] < v[1]);
export function cleanAl(n: any, old: Al): Al {
  n = n || {}; const hours: Al["hours"] = {};
  for (let d = 0; d < 7; d++) { const h = n.hours && String(d) in n.hours ? n.hours[d] : old.hours[d]; hours[d] = Array.isArray(h) && T.test(h[0]) && T.test(h[1]) && h[0] < h[1] ? [h[0], h[1]] : null; }
  const to = String(n.to ?? old.to).split(/[,;\s]+/).filter((x) => /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(x)).slice(0, 5).join(", ") || old.to, q = { ...old.quiet, ...(n.quiet || {}) };
  return { on: n.on !== false, to, every: num(n.every, 5, 120, old.every), pauseMin: num(n.pauseMin, 1, 60, old.pauseMin), wait: { "168": num(n.wait?.["168"], 1, 60, old.wait["168"]), "189": num(n.wait?.["189"], 1, 60, old.wait["189"]) }, hours,
    quiet: T.test(q.from) && T.test(q.to) && q.from < q.to ? { on: q.on !== false, d: num(q.d, 0, 6, 4), from: q.from, to: q.to } : old.quiet,
    hol: Object.fromEntries(HOLS.map((h) => [h[0], okHol(n.hol?.[h[0]]) ? n.hol[h[0]] : old.hol[h[0]]])) };
}
export function nyNow(ms: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { d: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday), m: +p.hour * 60 + +p.minute, s: +p.second };
}
// the alert hours of that day. Shabbos (a day with no hours) stays off whatever the holiday is; a holiday "like Sunday" on a Friday keeps Friday's hours.
export function hoursOf(a: Al, ms: number): [string, string] | null {
  const d = nyNow(ms).d, base = a.hours[d]; if (!base) return null;
  const H = holOf(ms).map((k) => a.hol[k]); if (H.includes("off")) return null;
  const own = H.find((x) => Array.isArray(x)) as [string, string] | undefined; if (own) return own;
  return H.includes("fri") ? a.hours[5] : H.includes("sun") && d !== 5 ? a.hours[0] : base;
}
export const isOpen = (a: Al, ms: number) => { const n = nyNow(ms), h = hoursOf(a, ms); return !!h && n.m >= mins(h[0]) && n.m < mins(h[1]); };
const clk = (s: number) => Math.floor(s / 60) + ":" + String(Math.round(s) % 60).padStart(2, "0");
const fph = (n: string) => { const d = n.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""); return d.length === 10 ? d.slice(0, 3) + "-" + d.slice(3, 6) + "-" + d.slice(6) : n || "no number"; };
const online = (s: string) => !/unavail|invalid|logged|unknown/i.test(s);

// ---- text alerts: one line per person, with what and when each one gets (owner, Dec 31) ----
export type What = "w168" | "p168" | "w189" | "p189";
export type Tx = { id: string; name: string; num: string; on: boolean; what: Record<What, boolean>; every: number; hours: Al["hours"] | null; also168?: boolean };
const WH: What[] = ["w168", "p168", "w189", "p189"];
export function cleanTx(L: any, old: Tx[], al: Al): Tx[] {
  if (!Array.isArray(L)) return old; const out: Tx[] = [], seen = new Set<string>();
  for (const x of L.slice(0, 20)) {
    const num10 = String(x?.num || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""); if (!/^[2-9]\d{9}$/.test(num10) || seen.has(num10)) continue; seen.add(num10);
    const h = x.hours && typeof x.hours === "object" ? cleanAl({ hours: { ...x.hours, "6": null } }, { ...al, hours: { "6": null } } as Al).hours : null;
    out.push({ id: num10, name: String(x.name || "").trim().slice(0, 40), num: num10, on: x.on !== false, what: Object.fromEntries(WH.map((k) => [k, x.what?.[k] !== false])) as Tx["what"], every: num(x.every, 5, 240, 15), hours: h, also168: x.also168 === true });
  }
  return out;
}
type Issue = { q: string; up: string[]; cnt: number; longest: number; long: number; pausedMs: number; nums: { num: string; wait: number }[] };
function look(L: Live, a: Al, since0: Record<string, number>, now: number) {
  const since = { ...since0 }, I: Issue[] = [];
  for (const q of ["168", "189"]) {
    if (!L.queues[q]) continue;
    const up = L.phones.filter((p) => p.queues[q] && !p.queues[q].paused && online(p.state)), W = L.waiting.filter((w) => w.q === q).sort((x, y) => y.wait - x.wait);
    if (up.length) delete since[q]; else since[q] ||= now;
    I.push({ q, cnt: Math.max(W.length, L.queues[q].waiting), longest: W.length ? W[0].wait : 0, long: W.filter((w) => w.wait >= a.wait[q] * 60).length, pausedMs: up.length ? -1 : now - since[q], nums: W.map((w) => ({ num: w.num, wait: w.wait })),
      up: up.map((p) => p.name + (/^not in use$/i.test(p.state) ? " (free)" : /ring/i.test(p.state) ? " (ringing)" : " (on a call)")) });
  }
  return { since, I };
}
// what is wrong right now inside someone's hours; the paused time counts only from when their hours started that day
function wrong(I: Issue[], a: Al, now: number) {
  const n = nyNow(now), h = hoursOf(a, now); if (!h || !isOpen(a, now)) return null;
  const open = ((n.m - mins(h[0])) * 60 + n.s) * 1000, quiet = a.quiet.on && n.d === a.quiet.d && n.m >= mins(a.quiet.from) && n.m < mins(a.quiet.to);
  return I.map((x) => ({ ...x, none: x.pausedMs >= 0 && Math.min(x.pausedMs, open) >= a.pauseMin * 60e3 - 5e3, long: quiet ? 0 : x.long }));
}
const calls = (n: number) => n + (n === 1 ? " call" : " calls");
export type Bad = Issue & { none: boolean };
const lab = (names: Record<string, string>, q: string) => (names[q] ? names[q] + " " : "Queue ") + q;
export function mailOf(X: Bad[], a: Al, names: Record<string, string>) {
  const head: string[] = [], lines: string[] = [];
  for (const x of X) {
    if (!x.none && !x.long) continue; // a queue that is OK is not mentioned (owner, Jan 1)
    const l = lab(names, x.q); if (x.none) head.push("everyone is paused on " + l); if (x.long) head.push(calls(x.long) + " waiting over " + a.wait[x.q] + " min on " + l);
    lines.push("**" + l + ": " + calls(x.cnt) + " waiting" + (x.long ? ", " + x.long + " over " + a.wait[x.q] + " minutes" : "") + (x.longest ? ", longest " + clk(x.longest) : "") + "**");
    lines.push(x.up.length ? "On the queue: " + x.up.join(", ") : "Nobody is on this queue. Everyone is paused or offline.");
    if (x.nums.length) lines.push(x.nums.slice(0, 15).map((w) => fph(w.num) + " - " + clk(w.wait)).join("\n") + (x.nums.length > 15 ? "\nand " + (x.nums.length - 15) + " more" : ""));
  }
  return { subject: "Phone alert: " + head.join("; "), lines };
}
export function textOf(X: Bad[], a: Al, names: Record<string, string>, w: Tx["what"], also168 = false) {
  const P = X.map((x) => { const none = x.none && w[("p" + x.q) as What], long = x.long && w[("w" + x.q) as What]; if (!none && !long) return "";
    return lab(names, x.q) + ": " + [none ? "everyone is paused" : "", long ? calls(x.long) + " waiting over " + a.wait[x.q] + " min" : none ? calls(x.cnt) + " waiting" : "", x.longest ? "longest " + clk(x.longest) : ""].filter(Boolean).join(", "); }).filter(Boolean);
  // also168 (the owner's text): say how Orders is doing even when it is OK
  const o = also168 && P.length && !P.some((t) => t.startsWith(lab(names, "168"))) ? X.find((x) => x.q === "168") : null;
  if (o) P.push(lab(names, "168") + ": " + [calls(o.cnt) + " waiting", o.longest ? "longest " + clk(o.longest) : "", o.up.length ? "on: " + o.up.join(", ") : "nobody is on"].filter(Boolean).join(", "));
  return P.length ? "Phone alert. " + P.join(". ") + "." : "";
}
// returns the new state, the email when one is due (one for both queues, at most one every a.every minutes) and the texts that are due
export function decide(L: Live, a: Al, tx: Tx[], names: Record<string, string>, st: St, now: number) {
  const { since, I } = look(L, a, st.since || {}, now), out: St = { ...st, since, tx: { ...(st.tx || {}) } }, due = (last: number | undefined, every: number) => !last || now - last >= every * 60e3 - 20e3;
  let mail: { subject: string; lines: string[] } | null = null; const texts: { id: string; num: string; text: string }[] = [];
  const M = a.on ? wrong(I, a, now) : null; if (M && M.some((x) => x.none || x.long) && due(st.mail, a.every)) { mail = mailOf(M, a, names); out.mail = now; }
  for (const p of tx) { if (!p.on || !due(st.tx?.[p.id], p.every)) continue; const X = wrong(I, p.hours ? { ...a, hours: p.hours } : a, now), t = X ? textOf(X, a, names, p.what, p.also168) : ""; if (t) { texts.push({ id: p.id, num: p.num, text: t }); out.tx![p.id] = now; } }
  return { st: out, mail, texts };
}
export const anyOpen = (a: Al, tx: Tx[], ms: number) => (a.on && isOpen(a, ms)) || tx.some((p) => p.on && isOpen(p.hours ? { ...a, hours: p.hours } : a, ms));
