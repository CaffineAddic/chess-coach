// Legend match: measures 24 habits in the player's games and finds the famous player who is unusual in the same ways.
// The player is compared with what is normal at their own rating and speed, each legend with the other legends.
// src/legends.json holds the measured profiles; python/legend_match/ builds them and has the same method in Python.
import { esc } from "./report.js";
import DATA from "./legends.json";

const NAMES = DATA.features.map((f) => f[0]), MORE = DATA.features.map((f) => f[2]), LESS = DATA.features.map((f) => f[3]), MORE3 = DATA.features.map((f) => f[4]), LESS3 = DATA.features.map((f) => f[5]), WHAT = DATA.features.map((f) => f[1]);
const AREAS = DATA.areas.map(([key, title, fs]) => ({ key, title, ix: fs.map((f) => NAMES.indexOf(f)) }));
export const PLAYERS = DATA.legends;
export const MIN_GAMES = 40;
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

// ---- habits of one game ----------------------------------------------------
// Board: 64 cells, a8 = 0, h1 = 63. White pieces are upper case.
function board(fen) {
  const b = [];
  for (const ch of fen.split(" ")[0]) { if (ch === "/") continue; if (/\d/.test(ch)) for (let i = 0; i < +ch; i++) b.push(""); else b.push(ch); }
  return b;
}
const isW = (p) => p !== "" && p === p.toUpperCase(), type = (p) => p.toLowerCase();
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]], LINE = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const JUMP = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
function hits(b, i, zone) {   // how many zone squares the piece on i attacks
  const p = type(b[i]), r = i >> 3, f = i & 7; let n = 0;
  if (p === "n") { for (const [a, c] of JUMP) { const x = r + a, y = f + c; if (x >= 0 && x < 8 && y >= 0 && y < 8 && zone.has(x * 8 + y)) n++; } return n; }
  for (const [a, c] of p === "b" ? DIAG : p === "r" ? LINE : [...DIAG, ...LINE]) for (let x = r + a, y = f + c; x >= 0 && x < 8 && y >= 0 && y < 8; x += a, y += c) { if (zone.has(x * 8 + y)) n++; if (b[x * 8 + y]) break; }
  return n;
}
function around(k) { const z = new Set(); for (let a = -1; a < 2; a++) for (let c = -1; c < 2; c++) { const x = (k >> 3) + a, y = (k & 7) + c; if ((a || c) && x >= 0 && x < 8 && y >= 0 && y < 8) z.add(x * 8 + y); } return z; }
function attacked(b, k, byWhite) {   // is square k attacked by that side?
  const z = new Set([k]);
  for (let j = 0; j < 64; j++) {
    const p = b[j]; if (!p || isW(p) !== byWhite) continue; const t = type(p);
    if (t === "p") { if (j + (byWhite ? -8 : 8) + (k & 7) - (j & 7) === k && Math.abs((k & 7) - (j & 7)) === 1) return true; }
    else if (t === "k") { if (Math.max(Math.abs((k >> 3) - (j >> 3)), Math.abs((k & 7) - (j & 7))) === 1) return true; }
    else if (hits(b, j, z)) return true;
  }
  return false;
}
// Number of legal captures for the side to move (each promotion choice counts, as move generators do).
function captures(fen) {
  const b = board(fen), [, side, , ep] = fen.split(" "), w = side === "w", foe = (p) => p !== "" && isW(p) !== w; let n = 0;
  const epSq = ep && ep !== "-" ? (8 - +ep[1]) * 8 + ep.charCodeAt(0) - 97 : -1, targets = b.map((p, i) => (foe(p) ? i : -1)).filter((i) => i >= 0);
  const legal = (i, t) => { const c = b.slice(); if (t === epSq && type(b[i]) === "p") c[(i >> 3) * 8 + (t & 7)] = ""; c[t] = c[i]; c[i] = ""; return !attacked(c, c.indexOf(w ? "K" : "k"), !w); };
  b.forEach((p, i) => {
    if (!p || isW(p) !== w) return; const t = type(p);
    if (t === "p") { for (const d of [-1, 1]) { const f = (i & 7) + d, q = i + (w ? -8 : 8) + d; if (f >= 0 && f < 8 && (foe(b[q] || "") || q === epSq) && legal(i, q)) n += q < 8 || q > 55 ? 4 : 1; } }
    else if (t === "k") { const z = around(i); for (const q of targets) if (z.has(q) && legal(i, q)) n++; }
    else for (const q of targets) if (hits(b, i, new Set([q])) && legal(i, q)) n++;
  });
  return n;
}

export function gameFeatures(g) {
  const n = g.ucis.length, w = g.white; if (n < 30) return null;
  const f = {}, sq = (s) => (8 - +s[1]) * 8 + s.charCodeAt(0) - 97, rank = (i) => 7 - (i >> 3), mineP = (p) => p !== "" && isW(p) === w;
  let q10 = 0, checks = 0, caps = 0, mine = 0, castled = null, oppCastled = null, castleNo = null, qOff = null, end = false, fian = 0, storm = 0, back = 0, pm = 0, kw = 0;
  const ka = [], adv = [], ten = [], pa = [], de = [];
  let b = board(g.fens[0]);
  f.e4 = w ? +(g.ucis[0] === "e2e4") : null;
  for (let i = 0; i < n; i++) {
    const no = (i >> 1) + 1, turn = i % 2 === 0, me = turn === w, u = g.ucis[i], san = g.sans[i], from = sq(u), to = sq(u.slice(2)), pt = type(b[from]), cst = san.startsWith("O-O");
    if (me) {
      mine++; const cap = san.includes("x"); caps += cap;
      if (no <= 10 && pt === "q") q10++;
      if (pt === "k") kw += no <= 30 && !cst;
      else if (pt !== "p") { pm++; const d = rank(to) - rank(from); back += w ? d < 0 : d > 0; }
      if (no >= 8 && no <= 25) ten.push(captures(g.fens[i]) - cap);
    }
    if (cst) { const s = san.startsWith("O-O-O") ? "q" : "k"; if (me) { castled = s; castleNo = no; } else oppCastled = s; }
    b = board(i + 1 < n ? g.fens[i + 1] : g.finalFen);
    const heavy = b.filter((p) => p && !/[pk]/i.test(p)), queens = heavy.filter((p) => /q/i.test(p)).length;
    if (me) {
      checks += /[+#]/.test(san);
      if (no <= 12 && pt === "b" && (w ? ["b2", "g2"] : ["b7", "g7"]).includes(u.slice(2, 4))) fian = 1;
      const ek = b.indexOf(w ? "k" : "K"), ef = ek & 7, r = rank(to);
      if (no <= 25 && pt === "p" && Math.abs((to & 7) - ef) <= 1 && (w ? r : 7 - r) >= 3 && ef !== 3 && ef !== 4) storm++;
      if (no >= 10 && no <= 30) {
        const own = [], opp = []; b.forEach((p, j) => { if (p && !/[pk]/i.test(p)) (mineP(p) ? own : opp).push(j); });
        const ez = around(ek), mz = around(b.indexOf(w ? "K" : "k"));
        ka.push(own.reduce((s, j) => s + hits(b, j, ez), 0) / Math.max(1, own.length));
        pa.push(opp.reduce((s, j) => s + hits(b, j, mz), 0) / Math.max(1, opp.length));
        de.push(own.filter((j) => hits(b, j, mz)).length / Math.max(1, own.length));
        if (no <= 25) adv.push(own.filter((j) => (w ? rank(j) > 3 : rank(j) < 4)).length / Math.max(1, own.length));
      }
    }
    if (i === 19) { let d = 0; for (const p of b) if (p && type(p) !== "k") d += (mineP(p) ? 1 : -1) * VAL[type(p)]; f.gambit = +(d === -1 || d === -2); }
    if (i === 29) { const ps = []; b.forEach((p, j) => { if (p && type(p) === "p" && mineP(p)) ps.push(w ? rank(j) : 7 - rank(j)); }); f.space = mean(ps) ?? 0; }
    if (i === 39) {
      f.pieces_left = heavy.length;
      const mk = b.indexOf(w ? "K" : "k"), fw = w ? 1 : -1; let sh = 0;
      b.forEach((p, j) => { if (p && type(p) === "p" && mineP(p)) { const d = (rank(j) - rank(mk)) * fw; if (Math.abs((j & 7) - (mk & 7)) <= 1 && d >= 1 && d <= 2) sh++; } });
      f.shield = sh;
      const bp = (own) => +(b.filter((p) => p && type(p) === "b" && mineP(p) === own).length >= 2);
      f.bishop_pair = bp(true) - bp(false);
    }
    if (qOff == null && !queens) qOff = no;
    if (heavy.length <= 6 && queens <= 1) end = true;
  }
  Object.assign(f, { early_queen: q10, fianchetto: fian, castle_early: +(castleNo != null && castleNo <= 10), castle_long: +(castled === "q"), opposite: +!!(castled && oppCastled && castled !== oppCastled),
    pawn_storm: storm, king_attack: mean(ka), advance: mean(adv), tension: mean(ten), pressure_allowed: mean(pa), defenders: mean(de), retreats: pm ? back / pm : null, king_walks: kw,
    checks: checks / mine, captures: caps / mine, queens_off: +(qOff != null && qOff <= 20), endgame: +end, length: Math.min(n / 2, 80) });
  return NAMES.map((k) => f[k] ?? null);
}

// ---- comparing players -----------------------------------------------------
const POP = DATA.population;
function normalAt(rating, speed) {
  const pts = POP.bands.map((b, i) => [b, (POP.center[speed] || POP.center.rapid)[i]]).filter((p) => p[1]);
  const r = Math.min(Math.max(rating || 1500, pts[0][0]), pts.at(-1)[0]);
  for (let i = 1; i < pts.length; i++) if (r <= pts[i][0]) { const t = (r - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]); return pts[i][1].map((c, k) => pts[i - 1][1][k] * (1 - t) + c * t); }
}
// Chess.com ratings run lower than Lichess ratings for the same strength; this is a rough shift.
const lichessRating = (g) => (g.rating ? g.rating + (g.site === "chesscom" ? 250 : 0) : null);
const paceOf = (g) => { const s = g.base + 40 * (g.inc || 0); return s < 180 ? "bullet" : s < 480 ? "blitz" : "rapid"; };

function zscores(rows, center) {
  return NAMES.map((_, k) => {
    const v = rows.map((r) => r[k]).filter((x) => x != null); if (v.length < 2) return 0;
    const m = mean(v), se2 = v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1) / v.length, s = DATA.scale[k];
    return Math.max(-3, Math.min(3, ((m - center[k]) / s) * (s * s) / (s * s + se2)));   // pulled toward 0 when there is little evidence
  });
}
// Cosine similarity in the metric (C + I)^-1, C being the legends' covariance: overlapping habits aren't counted twice.
function inverse(M) {
  const n = M.length, A = M.map((r, i) => [...r, ...r.map((_, j) => +(i === j))]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; const d = A[c][c]; A[c] = A[c].map((x) => x / d);
    for (let r = 0; r < n; r++) if (r !== c && A[r][c]) { const k = A[r][c]; A[r] = A[r].map((x, j) => x - k * A[c][j]); }
  }
  return A.map((r) => r.slice(n));
}
for (const a of AREAS) {
  a.Z = PLAYERS.map((p) => a.ix.map((i) => p.z[i]));
  const n = a.ix.length, mu = a.ix.map((_, j) => mean(a.Z.map((z) => z[j])));
  a.P = inverse(a.ix.map((_, i) => a.ix.map((__, j) => a.Z.reduce((s, z) => s + (z[i] - mu[i]) * (z[j] - mu[j]), 0) / (a.Z.length - 1) + (i === j))));
  a.dot = (x, y) => { let s = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) s += x[i] * a.P[i][j] * y[j]; return s; };
  a.norm = a.Z.map((z) => Math.sqrt(a.dot(z, z)));
}
const partSim = (z, a) => { const v = a.ix.map((i) => z[i]), n = Math.sqrt(a.dot(v, v)); return a.Z.map((y, i) => a.dot(v, y) / (n * a.norm[i] + 1e-9)); };
const best = (s) => s.indexOf(Math.max(...s));

export function matchStyle(games) {
  const rows = [], norms = [];
  for (const g of games) { const f = gameFeatures(g); if (f) { rows.push(f); norms.push(normalAt(lichessRating(g), paceOf(g))); } }
  if (rows.length < MIN_GAMES) return { games: rows.length, tooFew: true };
  const center = NAMES.map((_, k) => mean(norms.map((c) => c[k]))), score = (z) => { const parts = AREAS.map((a) => partSim(z, a)); return { parts, all: PLAYERS.map((_, i) => mean(parts.map((p) => p[i]))) }; };
  const z = zscores(rows, center), s = score(z), N = 300, wins = AREAS.map(() => PLAYERS.map(() => 0)), winsAll = PLAYERS.map(() => 0);
  let seed = 1; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let t = 0; t < N; t++) {   // how often does the same legend win when the games are redrawn at random?
    const r = score(zscores(rows.map(() => rows[Math.floor(rnd() * rows.length)]), center));
    winsAll[best(r.all)]++; r.parts.forEach((p, i) => wins[i][best(p)]++);
  }
  const rank = (sim, w) => PLAYERS.map((p, i) => ({ ...p, sim: sim[i], first: w[i] / N })).sort((a, b) => b.sim - a.sim);
  return { games: rows.length, z, center, means: NAMES.map((_, k) => mean(rows.map((r) => r[k]).filter((x) => x != null)) ?? 0), ranked: rank(s.all, winsAll), parts: AREAS.map((a, i) => ({ ...a, ranked: rank(s.parts[i], wins[i]) })) };
}

// ---- report ----------------------------------------------------------------
const last = (p) => p.name.split(" ").at(-1);
const shared = (z, p, ix, k) => ix.map((i) => [Math.min(Math.abs(z[i]), Math.abs(p.z[i])), i]).filter(([m, i]) => z[i] * p.z[i] > 0 && m >= 0.35).sort((a, b) => b[0] - a[0]).slice(0, k).map((x) => x[1]);
const say = (z, i) => (z[i] > 0 ? MORE[i] : LESS[i]);
const PCT = new Set(["gambit", "e4", "fianchetto", "castle_early", "castle_long", "opposite", "advance", "checks", "captures", "queens_off", "endgame", "defenders", "retreats"]);
const fmt = (i, v) => (PCT.has(NAMES[i]) ? `${Math.round(100 * v)}%` : NAMES[i] === "length" ? v.toFixed(0) : NAMES[i] === "pieces_left" ? v.toFixed(1) : v.toFixed(2));
const headline = (m) => { const [a, b] = m.ranked; return a.sim < 0.3 ? "You don't play much like any of the legends" : a.first < 0.7 ? `Overall you're between ${last(a)} and ${last(b)}` : `You play most like ${a.name}`; };
const partName = (p) => last(p.ranked[0]) + (p.ranked[0].first < 0.7 ? ` or ${last(p.ranked[1])}` : "");

export function styleHtml(m, { withButton = false, explanation = "" } = {}) {
  if (m.tooFew) return `<h2>Which legend you play like</h2><div class="card">This needs at least ${MIN_GAMES} games of 15 moves or more, and ${m.games} of yours qualify. Download more games to see your match.</div>`;
  const [a, b] = m.ranked, all = NAMES.map((_, i) => i), by = (k) => partName(m.parts.find((p) => p.key === k)), mx = Math.max(a.sim, 0.01), v = DATA.validation;
  const why = shared(m.z, a, all, 5);
  return `<h2>Which legend you play like</h2><div class="card"><h3>${esc(headline(m))}</h3>`
    + `<div>You attack like ${esc(by("attack"))} and defend like ${esc(by("defence"))}. ${a.sim < 0.3 ? `Overall the nearest is ${esc(a.name)}, but the likeness is weak.` : a.first < 0.7 ? `Overall ${esc(a.name)} is just ahead of ${esc(b.name)}, too close to call.` : `Overall you are closest to ${esc(a.name)}. Runner-up: ${esc(b.name)}.`}</div>`
    + `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin:14px 0">${m.parts.map((p) => { const s = shared(m.z, p.ranked[0], p.ix, 2).map((i) => say(m.z, i)); return `<div><div class="small sub">${esc(p.title)}</div><b>${esc(partName(p))}</b><div class="small">${s.length ? `Like them, you ${esc(s.join(" and "))}.` : "No habit stands out. You are close to average for your rating."}</div></div>`; }).join("")}</div>`
    + m.ranked.slice(0, 6).map((p, i) => `<div class="small" style="display:grid;grid-template-columns:150px 1fr 40px;gap:10px;align-items:center;margin:5px 0"><span>${esc(p.name)}</span><div style="height:10px;background:var(--grid);border-radius:5px"><div style="width:${Math.max(0, Math.round((p.sim / mx) * 100))}%;height:100%;background:${i ? "var(--text2)" : "var(--s1)"};border-radius:5px"></div></div><span style="text-align:right">${p.sim.toFixed(2)}</span></div>`).join("")
    + `<div class="small sub">1 means the same unusual habits, 0 means nothing in common.</div>`
    + (why.length ? `<h3 style="margin-top:14px">What you share with ${esc(a.name)}</h3><ul>${why.map((i) => `<li><b>You ${esc(say(m.z, i))}.</b> ${esc(WHAT[i])}: you ${fmt(i, m.means[i])}, players at your rating ${fmt(i, m.center[i])}.</li>`).join("")}</ul>` : "")
    + `<details><summary>How sure is this, and how is it measured?</summary><ul><li>${esc(a.name)} comes first in ${Math.round(100 * a.first)}% of 300 reruns on a random redraw of your ${m.games} games, ${esc(b.name)} in ${Math.round(100 * b.first)}%.</li>`
    + `<li>The similarity is ${a.sim.toFixed(2)}. For a typical club player the nearest legend scores about ${DATA.typical_top.toFixed(2)}.</li>`
    + `<li>Your habits are compared with what is normal at your rating and speed on Lichess, and each legend's with the other ${PLAYERS.length - 1} legends. It measures style, not strength.</li>`
    + `<li>In tests on legends' own games that it hadn't seen, it named the right legend ${Math.round(100 * v["200"][0])}% of the time from 200 games and ${Math.round(100 * v["40"][0])}% from 40. Guessing would get 6%. Single parts are less reliable: attack alone gets ${Math.round(100 * v.attack[0])}%.</li>`
    + `<li>Speed is left out, because old games have no clock times. Sacrifices are left out, because in most amateur games a lost piece is an accident.</li></ul>`
    + `<div class="scroll" style="overflow-x:auto"><table><tr><th>Habit</th><th>You</th><th>Your rating</th><th>${esc(last(a))}</th></tr>${all.map((i) => `<tr><td>${esc(WHAT[i])}</td><td>${fmt(i, m.means[i])}</td><td>${fmt(i, m.center[i])}</td><td>${fmt(i, a.avg[i])}</td></tr>`).join("")}</table></div></details>`
    + `<div id="style-ai">${explanation ? `<div style="margin-top:10px">${explanation}</div>` : ""}</div>`
    + (withButton ? `<div style="margin-top:10px"><button id="style-explain" class="ghost" type="button">Explain my match with AI</button> <span class="small sub">One short AI call, under 1% of the site's daily allowance.</span></div>` : "")
    + `</div>`;
}

// Homepage cards: a legend's most unusual habits, and a few bars that rank them among the sixteen.
export const cardFacts = (p) => NAMES.map((_, i) => i).sort((x, y) => Math.abs(p.z[y]) - Math.abs(p.z[x])).slice(0, 3).map((i) => { const s = p.z[i] > 0 ? MORE3[i] : LESS3[i]; return s[0].toUpperCase() + s.slice(1); });
export const cardBars = (p) => [["1.e4", "e4"], ["Gambits", "gambit"], ["King attack", "king_attack"], ["Early queen trades", "queens_off"], ["Endgames", "endgame"]].map(([lab, k]) => { const i = NAMES.indexOf(k); return [lab, Math.round((100 * PLAYERS.filter((q) => q.z[i] <= p.z[i]).length) / PLAYERS.length)]; });

// Short AI explanation (one small call).
export function stylePrompt(m) {
  const [a, b] = m.ranked, top = NAMES.map((_, i) => i).sort((x, y) => Math.abs(m.z[y]) - Math.abs(m.z[x])).slice(0, 8);
  return [
    { role: "system", content: "You are a friendly chess coach. In 120 words or fewer, explain to a club player why their games resemble the named famous player's style, citing two or three of the habits and numbers given, and give two concrete tips: one way to lean into that style, and one habit to work on. Only use numbers that are given, and keep the stated certainty: if the match is close or weak, say so. Do not name specific games, tournaments or years. Plain text, no markdown, no headings." },
    { role: "user", content: `Result: ${headline(m)}.\nClosest: ${a.name} (similarity ${a.sim.toFixed(2)}, first in ${Math.round(100 * a.first)}% of reruns). Runner-up: ${b.name} (${b.sim.toFixed(2)}).\nBy part: ${m.parts.map((p) => `${p.title}: ${partName(p)}`).join("; ")}\nMost unusual habits compared with players at the same rating:\n${top.map((i) => `- ${WHAT[i]}: player ${fmt(i, m.means[i])}, normal ${fmt(i, m.center[i])}, ${a.name} ${fmt(i, a.avg[i])}`).join("\n")}` },
  ];
}
