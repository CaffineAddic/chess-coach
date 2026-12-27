// Data layer: everything the Python lichess_coach.py does, in the browser.
import { Chess } from "chess.js";

export const MATE_CP = 10000;
const START_EVAL = 20;
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const PHASES = ["opening", "middlegame", "endgame"];

export const winPct = (cp) => { cp = Math.max(-MATE_CP, Math.min(MATE_CP, cp)); return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1); };
export const moveAccuracy = (b, a) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, b - a)) - 3.1669 + 1));
export const classify = (drop) => drop >= 15 ? "blunder" : drop >= 10 ? "mistake" : drop >= 5 ? "inaccuracy" : null;
const mean = (xs) => { xs = xs.filter((x) => x != null && !Number.isNaN(x)); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
const pct = (a, b) => (b ? (100 * a) / b : 0);
const median = (xs) => { xs = xs.filter((x) => x != null).sort((a, b) => a - b); if (!xs.length) return null; const m = xs.length >> 1; return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2; };
const pstdev = (xs) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); };
const counter = () => new Map();
const inc = (m, k, v = 1) => m.set(k, (m.get(k) || 0) + v);

export function mateToCp(n) { return n > 0 ? MATE_CP - n : -MATE_CP - n; }

export function gameAccuracy(wps, white) {
  const n = wps.length - 1; if (n < 2) return null;
  const window = Math.max(2, Math.min(8, Math.floor(wps.length / 10)));
  const windows = [];
  for (let i = 0; i < Math.max(0, window - 2); i++) windows.push(wps.slice(0, window));
  for (let i = 0; i <= wps.length - window; i++) windows.push(wps.slice(i, i + window));
  const weights = windows.map((w) => Math.max(0.5, Math.min(12, pstdev(w))));
  const accs = [], ws = [];
  for (let i = 0; i < n; i++) {
    if ((i % 2 === 0) !== white) continue;
    let b = wps[i], a = wps[i + 1]; if (!white) { b = 100 - b; a = 100 - a; }
    accs.push(moveAccuracy(b, a)); ws.push(weights[i] ?? 1);
  }
  if (!accs.length) return null;
  const weighted = accs.reduce((s, a, i) => s + a * ws[i], 0) / ws.reduce((a, b) => a + b, 0);
  const harmonic = accs.length / accs.reduce((s, a) => s + 1 / Math.max(a, 1), 0);
  return (weighted + harmonic) / 2;
}

// ---------------------------------------------------------------------------
// Lichess game JSON -> normalised record
// ---------------------------------------------------------------------------
// Link to a game (and a move) on the site it was played on.
export function gameUrl(g, ply) {
  if (g.site === "chesscom") return g.url ? g.url + (ply ? `?move=${ply}` : "") : "https://www.chess.com/";
  return `https://lichess.org/${g.id}/${g.white ? "white" : "black"}${ply ? "#" + ply : ""}`;
}

export function normaliseGame(j, username) {
  if (j.variant !== "standard" || !j.moves || !j.clock) return null;
  if (["aborted", "noStart", "unknownFinish", "created", "started"].includes(j.status)) return null;
  const u = username.toLowerCase();
  const wn = j.players?.white?.user?.name?.toLowerCase(), bn = j.players?.black?.user?.name?.toLowerCase();
  let white;
  if (wn === u) white = true; else if (bn === u) white = false; else return null;
  const sans = j.moves.split(" ").filter(Boolean);
  if (sans.length < 2) return null;
  const chess = new Chess();
  const fens = [], ucis = [];
  for (const s of sans) {
    fens.push(chess.fen());
    let mv; try { mv = chess.move(s); } catch { return null; }
    ucis.push(mv.from + mv.to + (mv.promotion || ""));
  }
  const finalFen = chess.fen();
  const score = j.winner ? ((j.winner === "white") === white ? 1 : 0) : 0.5;
  let evals = null, best = null, judg = null;
  if (Array.isArray(j.analysis) && j.analysis.length >= sans.length - 1) {
    evals = []; best = []; judg = [];
    for (let i = 0; i < sans.length; i++) {
      const a = j.analysis[i];
      if (!a) {
        // last move often has no entry; use terminal state
        if (chess.isCheckmate()) evals.push(chess.turn() === "w" ? -MATE_CP : MATE_CP);
        else evals.push(i > 0 ? evals[i - 1] : 0);
        best.push(null); judg.push(null); continue;
      }
      evals.push(a.mate != null ? mateToCp(a.mate) : a.eval ?? (i > 0 ? evals[i - 1] : 0));
      best.push(a.best || null); judg.push(a.judgment?.name || null);
    }
  }
  const me = white ? j.players.white : j.players.black, opp = white ? j.players.black : j.players.white;
  const opening = j.opening?.name || "Unknown";
  return {
    id: j.id, site: j.site || "lichess", url: j.url || null, date: new Date(j.createdAt).toISOString(), rated: !!j.rated, speed: j.speed,
    base: j.clock.initial, inc: j.clock.increment, white,
    opponent: opp?.user?.name || (opp?.aiLevel ? `Stockfish level ${opp.aiLevel}` : "Anonymous"),
    rating: me?.rating ?? null, ratingDiff: me?.ratingDiff ?? 0, oppRating: opp?.rating ?? null, score,
    status: j.status, opening, family: opening.split(":")[0].trim(), eco: j.opening?.eco || "?",
    sans, ucis, fens, finalFen,
    clocks: Array.isArray(j.clocks) && j.clocks.length >= sans.length ? j.clocks.map((c) => c / 100) : null,
    evals, best, judg, evalSource: evals ? "lichess" : null,
    division: j.division || null,
    lichessAccuracy: me?.analysis?.accuracy ?? null,
  };
}

// ---------------------------------------------------------------------------
// Per-game analysis
// ---------------------------------------------------------------------------
function phaseBoundaries(g) {
  if (g.division && (g.division.middle || g.division.end)) return [g.division.middle || g.sans.length + 1, g.division.end || g.sans.length + 1];
  let mid = null, end = null;
  for (let i = 0; i < g.fens.length; i++) {
    const ply = i + 1;
    const fen = i + 1 < g.fens.length ? g.fens[i + 1] : g.finalFen;
    const board = fen.split(" ")[0];
    const mm = (board.match(/[nbrqNBRQ]/g) || []).length;
    const rows = board.split("/");
    const back = (row, isWhite) => { let n = 0; for (const ch of row) if (/[a-zA-Z]/.test(ch) && (ch === ch.toUpperCase()) === isWhite) n++; return n; };
    if (mid == null && (mm <= 10 || back(rows[7], true) < 4 || back(rows[0], false) < 4 || ply >= 30)) mid = ply;
    if (end == null && mm <= 6) { end = ply; break; }
  }
  return [mid ?? g.sans.length + 1, end ?? g.sans.length + 1];
}
const phaseOf = (ply, mid, end) => (ply >= end ? "endgame" : ply >= mid ? "middlegame" : "opening");

export function analyseGame(g) {
  const cps = [START_EVAL, ...g.evals];
  const wps = cps.map(winPct);
  const [mid, end] = phaseBoundaries(g);
  const moves = [];
  for (let i = 0; i < g.ucis.length; i++) {
    const moverWhite = i % 2 === 0;
    if (moverWhite !== g.white) continue;
    const sgn = g.white ? 1 : -1;
    const before = sgn * cps[i], after = sgn * cps[i + 1];
    const wb = g.white ? wps[i] : 100 - wps[i], wa = g.white ? wps[i + 1] : 100 - wps[i + 1];
    const drop = Math.max(0, wb - wa);
    const clamp = (x) => Math.max(-1000, Math.min(1000, x));
    const cpl = Math.max(0, clamp(before) - clamp(after));
    let clock = null;
    if (g.clocks) clock = i < 2 ? g.base : g.clocks[i - 2];
    const tt = clock != null && g.base > 0 && clock < Math.max(0.1 * g.base, 10);
    moves.push({ ply: i + 1, san: g.sans[i], uci: g.ucis[i], fen: g.fens[i], phase: phaseOf(i + 1, mid, end),
      before, after, wpBefore: wb, wpAfter: wa, drop, cpl, acc: moveAccuracy(wb, wa), cls: classify(drop), clock, tt,
      bestUci: g.best?.[i] || null, replyUci: g.best?.[i + 1] || g.ucis[i + 1] || null });
  }
  g.moves = moves;
  g.accuracy = g.lichessAccuracy ?? gameAccuracy(wps, g.white);
  g.acpl = mean(moves.map((m) => m.cpl));
  g.wasWinning = moves.some((m) => m.wpBefore >= 80);
  g.wasLosing = moves.some((m) => m.wpBefore <= 20);
  g.lostOnTime = g.score === 0 && g.status === "outoftime";
  g.wonOnTime = g.score === 1 && g.status === "outoftime";
  g.month = g.date.slice(0, 7);
  tagGame(g);
}

// ---------------------------------------------------------------------------
// Tactical motifs (same rules as the Python version)
// ---------------------------------------------------------------------------
const SQUARES = []; for (const r of "87654321") for (const f of "abcdefgh") SQUARES.push(f + r);
function attackedBy(chess, sq) { // squares attacked by the piece on sq
  const p = chess.get(sq); if (!p) return [];
  const out = [];
  for (const t of SQUARES) if (t !== sq && chess.attackers(t, p.color).includes(sq)) out.push(t);
  return out;
}
function isFork(chess, sq) {
  const p = chess.get(sq); if (!p) return false;
  const victim = p.color === "w" ? "b" : "w", v = VAL[p.type];
  let targets = 0;
  for (const t of attackedBy(chess, sq)) {
    const q = chess.get(t); if (!q || q.color !== victim) continue;
    if (q.type === "k") targets++;
    else if (VAL[q.type] >= 3 && (VAL[q.type] > v || chess.attackers(t, victim).length === 0)) targets++;
  }
  return targets >= 2;
}
function winsMaterial(chess, uci) {
  const from = uci.slice(0, 2), to = uci.slice(2, 4);
  const cap = chess.get(to), mover = chess.get(from);
  if (!cap || !mover || cap.color === mover.color || VAL[cap.type] < 3) return false;
  if (VAL[cap.type] > VAL[mover.type]) return true;
  return chess.attackers(to, cap.color).length === 0;
}
function pinnedSet(chess, color) {
  const out = new Set();
  const king = SQUARES.find((s) => { const p = chess.get(s); return p && p.type === "k" && p.color === color; });
  if (!king) return out;
  const enemy = color === "w" ? "b" : "w";
  if (chess.isAttacked(king, enemy)) return out;
  for (const s of SQUARES) {
    const p = chess.get(s);
    if (!p || p.color !== color || p.type === "k" || VAL[p.type] < 3) continue;
    chess.remove(s);
    const exposed = chess.isAttacked(king, enemy);
    chess.put(p, s);
    if (exposed) out.add(s);
  }
  return out;
}
function load(fen) { const c = new Chess(); c.load(fen, { skipValidation: true }); return c; }
function tryMove(chess, uci) { try { return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" }); } catch { return null; } }

function tagError(g, m) {
  const tags = [];
  const sgn = g.white ? 1 : -1;
  const i = m.ply - 1;
  const bestCpBefore = sgn * (i === 0 ? START_EVAL : g.evals[i - 1]);
  if (bestCpBefore >= MATE_CP - 100 && !(m.after >= MATE_CP - 100)) tags.push("missed_mate");
  if (m.after <= -MATE_CP + 100) tags.push("allowed_mate");
  const me = g.white ? "w" : "b";
  const after = load(m.fen); if (!tryMove(after, m.uci)) { m.tags = tags; return; }
  const afterFen = after.fen();
  if (m.replyUci) {
    const c = load(afterFen);
    if (winsMaterial(c, m.replyUci)) tags.push("hung_piece");
    const pinsBefore = pinnedSet(load(afterFen), me);
    if (tryMove(c, m.replyUci)) {
      if (isFork(c, m.replyUci.slice(2, 4))) tags.push("allowed_fork");
      const pinsAfter = pinnedSet(c, me);
      if ([...pinsAfter].some((s) => !pinsBefore.has(s))) tags.push("allowed_pin");
    }
  }
  if (m.bestUci && m.bestUci !== m.uci) {
    const b = load(m.fen);
    if (winsMaterial(b, m.bestUci)) tags.push("missed_material");
    const opp = me === "w" ? "b" : "w";
    const pinsBefore = pinnedSet(load(m.fen), opp);
    const mv = tryMove(b, m.bestUci);
    if (mv) {
      m.bestSan = mv.san;
      if (isFork(b, m.bestUci.slice(2, 4))) tags.push("missed_fork");
      if ([...pinnedSet(b, opp)].some((s) => !pinsBefore.has(s))) tags.push("missed_pin");
    }
  }
  if (m.replyUci) { const c = load(afterFen); const mv = tryMove(c, m.replyUci); if (mv) m.replySan = mv.san; }
  m.tags = tags;
}
function tagGame(g) { for (const m of g.moves) if (m.cls === "mistake" || m.cls === "blunder") tagError(g, m); }

export const THEMES = {
  hung_piece: ["hangingPiece", "Leaving pieces hanging", "you moved into a position where the opponent could simply take a piece"],
  missed_material: ["hangingPiece", "Missing free material", "the opponent left something en prise and you didn't take it"],
  allowed_fork: ["fork", "Walking into forks", "your move let one enemy piece attack two of yours"],
  missed_fork: ["fork", "Missing forks", "a fork was available and you played something else"],
  allowed_pin: ["pin", "Getting pinned", "your move let the opponent pin a piece"],
  missed_pin: ["pin", "Missing pins", "a winning pin was available"],
  missed_mate: ["mateIn2", "Missing checkmates", "you had a forced mate and didn't play it"],
  allowed_mate: ["defensiveMove", "Allowing forced mates", "your move allowed a forced checkmate"],
};
export const THEME_NAMES = { hangingPiece: "Hanging piece", fork: "Fork", pin: "Pin", mateIn2: "Mate in 2", defensiveMove: "Defensive move",
  endgame: "Endgame", rookEndgame: "Rook endgame", pawnEndgame: "Pawn endgame", queenEndgame: "Queen endgame", bishopEndgame: "Bishop endgame",
  knightEndgame: "Knight endgame", opening: "Opening", middlegame: "Middlegame", advantage: "Advantage", crushing: "Crushing" };

function endgameKind(fen) {
  const b = fen.split(" ")[0].toLowerCase();
  const kinds = new Set([...b].filter((c) => "nbrq".includes(c)));
  if (!kinds.size) return "pawnEndgame";
  if (kinds.size === 1 && kinds.has("r")) return "rookEndgame";
  if (kinds.size === 1 && kinds.has("q")) return "queenEndgame";
  if (kinds.size === 1 && kinds.has("b")) return "bishopEndgame";
  if (kinds.size === 1 && kinds.has("n")) return "knightEndgame";
  return "endgame";
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------
export function summarise(games) {
  const n = games.length, moves = games.flatMap((g) => g.moves);
  const o = { n, score: pct(games.reduce((a, g) => a + g.score, 0), n), accuracy: mean(games.map((g) => g.accuracy)),
    acpl: mean(moves.map((m) => m.cpl)), blundersPg: moves.filter((m) => m.cls === "blunder").length / (n || 1),
    mistakesPg: moves.filter((m) => m.cls === "mistake").length / (n || 1) };
  for (const ph of PHASES) {
    const pm = moves.filter((m) => m.phase === ph), cm = pm.filter((m) => m.wpBefore >= 10 && m.wpBefore <= 90);
    o["acpl_" + ph] = mean(pm.map((m) => m.cpl)); o["acc_" + ph] = mean(pm.map((m) => m.acc));
    o["errors_" + ph] = pm.filter((m) => m.cls === "blunder" || m.cls === "mistake").length; o["moves_" + ph] = pm.length;
    o["cmoves_" + ph] = cm.length; o["cerrors_" + ph] = cm.filter((m) => m.cls === "blunder" || m.cls === "mistake").length;
  }
  const winning = games.filter((g) => g.wasWinning), losing = games.filter((g) => g.wasLosing);
  o.conversion = winning.length >= 3 ? pct(winning.filter((g) => g.score === 1).length, winning.length) : null; o.nWinning = winning.length;
  o.saveRate = losing.length >= 3 ? pct(losing.filter((g) => g.score >= 0.5).length, losing.length) : null; o.nLosing = losing.length;
  const errs = moves.filter((m) => m.cls === "blunder" || m.cls === "mistake"), clocked = errs.filter((m) => m.clock != null);
  o.ttErrorShare = clocked.length ? pct(clocked.filter((m) => m.tt).length, clocked.length) : null;
  o.timeLosses = games.filter((g) => g.lostOnTime).length;
  o.timeLossShare = pct(o.timeLosses, games.filter((g) => g.score === 0).length);
  return o;
}

function gameAtoms(g) {
  const a = counter();
  for (const m of g.moves) {
    for (const t of m.tags || []) inc(a, "tag_" + t);
    if (m.cls === "blunder") inc(a, "blunders");
    if (m.cls === "mistake") inc(a, "mistakes");
    if (m.wpBefore >= 10 && m.wpBefore <= 90) { inc(a, "cmov_" + m.phase); if (m.cls === "blunder" || m.cls === "mistake") inc(a, "cerr_" + m.phase); }
  }
  inc(a, "games"); inc(a, "score", g.score);
  if (g.accuracy != null) { inc(a, "acc", g.accuracy); inc(a, "has_acc"); }
  if (g.wasWinning) { inc(a, "winning"); inc(a, "converted", g.score === 1 ? 1 : 0); }
  if (g.wasLosing) { inc(a, "losing"); inc(a, "saved", g.score >= 0.5 ? 1 : 0); }
  inc(a, "lost_on_time", g.lostOnTime ? 1 : 0);
  return a;
}

// key -> [label, num, den, scale, lowerIsBetter, decimals, suffix]
export const TIME_METRICS = {};
for (const [t, [, title]] of Object.entries(THEMES)) TIME_METRICS["tag_" + t] = [title, "tag_" + t, "games", 1, true, 2, ""];
TIME_METRICS.blunders = ["Blunders per game", "blunders", "games", 1, true, 2, ""];
TIME_METRICS.mistakes = ["Mistakes per game", "mistakes", "games", 1, true, 2, ""];
for (const ph of PHASES) TIME_METRICS["err_" + ph] = [`Error rate in the ${ph}`, "cerr_" + ph, "cmov_" + ph, 100, true, 1, "%"];
TIME_METRICS.conversion = ["Winning positions converted", "converted", "winning", 100, false, 0, "%"];
TIME_METRICS.saves = ["Lost positions saved", "saved", "losing", 100, false, 0, "%"];
TIME_METRICS.accuracy = ["Average accuracy", "acc", "has_acc", 1, false, 1, "%"];
TIME_METRICS.score = ["Score", "score", "games", 100, false, 0, "%"];
TIME_METRICS.time_losses = ["Games lost on time", "lost_on_time", "games", 100, true, 1, "%"];
export const fmtMetric = (k, v) => (v == null ? "–" : v.toFixed(TIME_METRICS[k][5]) + TIME_METRICS[k][6]);

function aggMetric(atoms, key, weights) {
  const [, num, den, scale] = TIME_METRICS[key];
  let d = 0, nsum = 0, rawN = 0;
  atoms.forEach((a, i) => { const w = weights ? weights[i] : 1; d += w * (a.get(den) || 0); nsum += w * (a.get(num) || 0); rawN += a.get(num) || 0; });
  return [d ? (scale * nsum) / d : null, rawN];
}

function trendStatus(key, then, recent, thenN, recentN) {
  const lower = TIME_METRICS[key][4];
  if (then == null || recent == null) return "unknown";
  if (lower) {
    if (thenN < 5 && recentN < 5) return "rare";
    if (thenN < 3 && recentN >= 5) return "new";
    const ratio = then ? recent / then : 9;
    if (ratio <= 0.4) return "fixed"; if (ratio <= 0.8) return "improving"; if (ratio >= 1.25) return "worsening"; return "steady";
  }
  const step = key === "accuracy" ? 2 : 7;
  if (recent - then >= step) return "improving"; if (then - recent >= step) return "worsening"; return "steady";
}

function periodLabel(gs) {
  const d = (s) => new Date(s.slice(0, 7) + "-01T00:00:00Z");
  const a = d(gs[0].date), b = d(gs[gs.length - 1].date);
  const m = (x) => x.toLocaleString("en", { month: "short", timeZone: "UTC" }), y = (x) => String(x.getUTCFullYear()).slice(2);
  if (+a === +b) return `${m(a)} ${y(a)}`;
  if (a.getUTCFullYear() === b.getUTCFullYear()) return `${m(a)}–${m(b)} ${y(b)}`;
  return `${m(a)} ${y(a)}–${m(b)} ${y(b)}`;
}

export function buildTimeline(games) {
  const atoms = games.map(gameAtoms), n = games.length;
  const k = n >= 150 ? 5 : n >= 80 ? 4 : n >= 40 ? 3 : 2;
  const periods = Array.from({ length: k }, (_, i) => [Math.round((i * n) / k), Math.round(((i + 1) * n) / k)]);
  const halfLife = Math.max(20, n / 6);
  const weights = games.map((_, i) => 0.5 ** ((n - 1 - i) / halfLife));
  const early = atoms.slice(0, Math.max(1, Math.floor(n * 0.4)));
  const recentN = n >= 60 ? Math.max(30, Math.floor(n / 4)) : Math.max(1, Math.floor(n / 2));
  const recent = atoms.slice(-recentN);
  const rows = {};
  for (const key of Object.keys(TIME_METRICS)) {
    const [then, thenN] = aggMetric(early, key), [rec, recN] = aggMetric(recent, key), [now] = aggMetric(atoms, key, weights);
    rows[key] = { key, label: TIME_METRICS[key][0], periods: periods.map(([a, b]) => aggMetric(atoms.slice(a, b), key)[0]),
      then, recent: rec, now, thenN, recentN: recN, status: trendStatus(key, then, rec, thenN, recN) };
  }
  return { periods: periods.map(([a, b]) => ({ label: periodLabel(games.slice(a, b)), games: b - a, from: games[a].date.slice(0, 10), to: games[b - 1].date.slice(0, 10) })),
    rows, weights, halfLife, earlyGames: early.length, recentGames: recentN };
}

// ---------------------------------------------------------------------------
// Openings, deep dive, suggestions
// ---------------------------------------------------------------------------
function openingTable(games, weights) {
  const fam = new Map();
  games.forEach((g, i) => { const k = (g.white ? "W|" : "B|") + g.family; if (!fam.has(k)) fam.set(k, []); fam.get(k).push(i); });
  const cut = Math.floor(games.length * 0.6), out = [];
  for (const [k, idx] of fam) {
    const gs = idx.map((i) => games[i]), w = idx.map((i) => weights[i]), sw = w.reduce((a, b) => a + b, 0);
    const om = gs.flatMap((g) => g.moves.filter((m) => m.phase === "opening"));
    const old = idx.filter((i) => i < cut).map((i) => games[i].score), nw = idx.filter((i) => i >= cut).map((i) => games[i].score);
    out.push({ color: k[0] === "W" ? "White" : "Black", name: k.slice(2), n: gs.length,
      w: gs.filter((g) => g.score === 1).length, d: gs.filter((g) => g.score === 0.5).length, l: gs.filter((g) => g.score === 0).length,
      score: pct(gs.reduce((a, g) => a + g.score, 0), gs.length), acc: mean(gs.map((g) => g.accuracy)),
      openErrorsPg: om.filter((m) => m.cls === "blunder" || m.cls === "mistake").length / gs.length,
      evalAfterOpening: median(gs.map((g) => { const o = g.moves.filter((m) => m.phase === "opening"); return o.length ? Math.max(-1000, Math.min(1000, o[o.length - 1].after)) : null; })),
      wScore: (100 * idx.reduce((a, i, j) => a + w[j] * games[i].score, 0)) / sw, nEff: (sw * sw) / w.reduce((a, b) => a + b * b, 0),
      oldN: old.length, oldScore: old.length ? 100 * mean(old) : null, newN: nw.length, newScore: nw.length ? 100 * mean(nw) : null,
      example: gs[gs.length - 1].id, exampleUrl: gameUrl(gs[gs.length - 1]), exampleWhite: gs[gs.length - 1].white });
  }
  return out.sort((a, b) => b.n - a.n);
}

export function fmtLine(sans, startPly = 1) {
  return sans.map((s, j) => { const i = startPly + j; return i % 2 === 1 ? `${(i + 1) / 2}.${s}` : j === 0 ? `${i / 2}...${s}` : s; }).join(" ");
}

function openingDeepDive(games, perColor = 3, maxPly = 30) {
  const key = (fen) => fen.split(" ").slice(0, 4).join(" ");
  const fam = new Map();
  for (const g of games) { const k = (g.white ? "W|" : "B|") + g.family; if (!fam.has(k)) fam.set(k, []); fam.get(k).push(g); }
  const dives = [];
  for (const white of [true, false]) {
    const top = [...fam.entries()].filter(([k]) => (k[0] === "W") === white).sort((a, b) => b[1].length - a[1].length).slice(0, perColor);
    for (const [k, gs] of top) {
      if (gs.length < 5) continue;
      const pos = new Map(), firstErr = [], errByMove = counter(), lines = counter();
      for (const g of gs) {
        inc(lines, g.sans.slice(0, 6).join(" "));
        let fe = null;
        for (const m of g.moves) {
          if (m.ply > maxPly) break;
          const kk = key(m.fen);
          if (!pos.has(kk)) pos.set(kk, { fen: m.fen, games: new Set(), moves: counter(), errors: counter(), drop: counter(), ply: m.ply, line: g.sans.slice(0, m.ply - 1), examples: [], best: null });
          const p = pos.get(kk); p.games.add(g.id); inc(p.moves, m.san);
          if (m.cls === "mistake" || m.cls === "blunder") {
            inc(p.errors, m.san); inc(p.drop, m.san, m.drop);
            if (m.bestSan) p.best = m.bestSan;
            if (p.examples.length < 3) p.examples.push(gameUrl(g, m.ply));
            inc(errByMove, (m.ply + 1) >> 1); if (fe == null) fe = (m.ply + 1) >> 1;
          }
        }
        if (fe != null) firstErr.push(fe);
      }
      const spots = [];
      for (const p of pos.values()) {
        const nErr = [...p.errors.values()].reduce((a, b) => a + b, 0);
        if (p.games.size >= 3 && nErr >= 2) {
          const [bad, badN] = [...p.errors.entries()].sort((a, b) => b[1] - a[1])[0];
          spots.push({ fen: p.fen, ply: p.ply, reached: p.games.size, errors: nErr, badMove: bad, badCount: badN, avgDrop: p.drop.get(bad) / badN,
            moves: [...p.moves.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4), line: p.line, examples: p.examples, best: p.best });
        }
      }
      spots.sort((a, b) => b.errors * b.avgDrop - a.errors * a.avgDrop || a.ply - b.ply);
      const ml = [...lines.entries()].sort((a, b) => b[1] - a[1])[0];
      dives.push({ name: k.slice(2), color: white ? "White" : "Black", n: gs.length, score: pct(gs.reduce((a, g) => a + g.score, 0), gs.length),
        mainLine: ml[0], mainLineN: ml[1], firstErrorMedian: median(firstErr), firstErrorBy10: pct(firstErr.filter((x) => x <= 10).length, gs.length),
        errorsByMove: [...errByMove.entries()].sort((a, b) => a[0] - b[0]), spots: spots.slice(0, 3) });
    }
  }
  return dives;
}

export const NEW_OPENINGS = [
  { color: "White", against: ["Sicilian Defense"], name: "Smith-Morra Gambit", page: "Sicilian_Defense_Smith-Morra_Gambit",
    line: "1.e4 c5 2.d4 cxd4 3.c3 dxc3 4.Nxc3 Nc6 5.Nf3 d6 6.Bc4 e6 7.O-O Nf6 8.Qe2",
    fit: "A c3 pawn sacrifice for fast development and open lines, the same idea as the Danish.",
    ideas: ["Develop everything fast: Nc3, Nf3, Bc4, O-O, Qe2, then rooks to d1 and c1.", "Look for e4-e5 breaks and sacrifices on d5 and b5 while Black is undeveloped.", "If Black declines with 3...Nf6 or 3...d5, play 4.e5 or exd5 and you're in a c3-Sicilian."],
    alt: "Alapin (2.c3) if you want the same structure without the pawn sacrifice." },
  { color: "White", against: ["Caro-Kann Defense"], name: "Caro-Kann Advance Variation", page: "Caro-Kann_Defense_Advance_Variation",
    line: "1.e4 c6 2.d4 d5 3.e5 Bf5 4.Nf3 e6 5.Be2 c5 6.Be3", fit: "Gains space and gives you a clear plan.",
    ideas: ["Keep the e5 pawn and the c3-d4 chain; it cramps Black's kingside.", "Expand on the kingside with h4 or g4 when Black's bishop sits on f5 or g6.", "Meet ...c5 with Be3 and dxc5 when it wins time, or c3 to hold d4."],
    alt: "Fantasy Variation (3.f3) for a sharper, gambit-like game." },
  { color: "White", against: ["French Defense"], name: "French Advance Variation", page: "French_Defense_Advance_Variation",
    line: "1.e4 e6 2.d4 d5 3.e5 c5 4.c3 Nc6 5.Nf3 Qb6 6.a3", fit: "A space-gaining system with simple plans and less theory than 3.Nc3.",
    ideas: ["Defend d4 with c3, Nf3 and sometimes Be3.", "Watch ...Qb6 hitting b2 and d4; a3 and b4 are standard answers.", "Attack on the kingside: Bd3, O-O, later f4 or Qg4."], alt: "" },
  { color: "White", against: ["Pirc Defense", "Modern Defense"], name: "Austrian Attack", page: "Pirc_Defense_Austrian_Attack",
    line: "1.e4 d6 2.d4 Nf6 3.Nc3 g6 4.f4 Bg7 5.Nf3 O-O 6.Bd3", fit: "Aggressive and direct, close to the open attacking games you like.",
    ideas: ["Big centre with e4, d4 and f4; push e5 when it kicks the f6 knight.", "Castle short and attack with f5 or Qe1-h4.", "Keep d4 protected against ...c5."], alt: "150 Attack (Be3, Qd2, Bh6) for a simpler plan." },
  { color: "White", against: ["Scandinavian Defense"], name: "Scandinavian with 3.Nc3", page: "Scandinavian_Defense_Main_Line",
    line: "1.e4 d5 2.exd5 Qxd5 3.Nc3 Qa5 4.d4 Nf6 5.Nf3 c6 6.Bc4", fit: "You win time against Black's early queen.",
    ideas: ["Hit the queen with Nc3, then develop with tempo (Bd2, Bc4).", "Castle quickly and use your lead before Black untangles."], alt: "" },
  { color: "Black", against: ["London System"], name: "King's Indian setup against the London", page: "Queens_Pawn_Game_London_System",
    line: "1.d4 Nf6 2.Bf4 g6 3.e3 Bg7 4.Nf3 d6 5.h3 O-O 6.Be2 c5", fit: "Keeps your ...g6/...Bg7 setup with a concrete plan against Bf4.",
    ideas: ["Strike with ...c5 and ...Qb6 to hit b2 and d4.", "Or prepare ...e5 with ...Nbd7; ...Nh5 chases the f4 bishop.", "Without a pawn break the London player gets an easy game."], alt: "" },
  { color: "Black", against: ["Queen's Pawn Game", "Indian Defense", "Zukertort Opening", "Colle System"], name: "King's Indian main plan with ...e5", page: "Kings_Indian_Defense",
    line: "1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Nf3 O-O 6.Be2 e5", fit: "Adds the ...e5 break so the setup becomes a plan.",
    ideas: ["Castle, then break with ...e5 (or ...c5).", "If White closes the centre with d5, attack with ...Ne8, ...f5 and ...g5.", "Against quiet setups (e3, Bd3) play ...e5 early and take space."], alt: "" },
  { color: "Black", against: ["Sicilian Defense"], name: "Accelerated Dragon", page: "Sicilian_Defense_Accelerated_Dragon",
    line: "1.e4 c5 2.Nf3 Nc6 3.d4 cxd4 4.Nxd4 g6 5.Nc3 Bg7 6.Be3 Nf6 7.Bc4 O-O", fit: "Uses your ...g6/...Bg7 setup in a sound Sicilian.",
    ideas: ["Fianchetto and castle; the g7 bishop is your best piece.", "Look for ...d5 in one move when White allows it.", "Watch the Maroczy Bind (c4): play ...Nxd4 and ...Bxd4 ideas."], alt: "" },
];
export const LEARN_STEPS = [
  "Read the ideas, then open the Lichess opening page and play the main line to move 8 or 10.",
  "Make a Lichess study with the main line and the two replies you meet most often, and play through it from both sides.",
  "Play 15 to 20 rapid games with it (10+5 or 15+10 give you time to think).",
  "After each game, open it in the Lichess opening explorer and find the move where you or your opponent left the main line.",
  "After about 30 games, run this report again to see whether your score in that line went up.",
];
function openingSuggestions(openings, base) {
  const out = [];
  for (const s of NEW_OPENINGS) {
    const ops = openings.filter((o) => o.color === s.color && s.against.includes(o.name));
    const n = ops.reduce((a, o) => a + o.n, 0); if (n < 5) continue;
    const w = ops.reduce((a, o) => a + o.wScore * o.nEff, 0) / Math.max(1e-9, ops.reduce((a, o) => a + o.nEff, 0));
    if (w >= base - 5) continue;
    out.push({ ...s, games: n, yourScore: w, base, againstText: ops.map((o) => o.name).join(" / "), gap: (base - w) * n });
  }
  return out.sort((a, b) => b.gap - a.gap).slice(0, 4);
}

// ---------------------------------------------------------------------------
// Build everything
// ---------------------------------------------------------------------------
export function buildReport(allGames, username) {
  const games = allGames.filter((g) => g.evals).sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const g of games) analyseGame(g);
  const overall = summarise(games);
  const timeline = buildTimeline(games);
  const openings = openingTable(games, timeline.weights);
  const months = new Map();
  for (const g of games) { if (!months.has(g.month)) months.set(g.month, []); months.get(g.month).push(g); }
  const monthly = [...months.entries()].map(([mo, gs]) => {
    const s = summarise(gs); s.month = mo; s.ratingBySpeed = {};
    for (const g of gs) if (g.rated && g.rating) s.ratingBySpeed[g.speed] = g.rating;
    return s;
  });
  const tagsAll = counter(); for (const g of games) for (const m of g.moves) for (const t of m.tags || []) inc(tagsAll, t);
  const egKinds = counter(); for (const g of games) for (const m of g.moves) if (m.phase === "endgame" && (m.cls === "mistake" || m.cls === "blunder")) inc(egKinds, endgameKind(m.fen));
  const cands = [];
  for (const g of games) {
    const errs = g.moves.filter((m) => m.cls === "blunder" && m.bestSan); if (!errs.length) continue;
    const m = errs.reduce((a, b) => (b.drop > a.drop ? b : a)); if (m.wpBefore < 25) continue; cands.push([g, m]);
  }
  cands.sort((a, b) => (a[0].date < b[0].date ? 1 : -1));
  const review = [], seen = counter();
  for (const [g, m] of cands) { const k = (m.tags && m.tags[0]) || m.phase; if ((seen.get(k) || 0) >= 2) continue; inc(seen, k); review.push([g, m]); if (review.length >= 9) break; }
  const base = timeline.rows.score.now ?? overall.score;
  const d = { username, games, allGames, overall, timeline, openings, monthly, tagsAll, egKinds, review,
    dives: openingDeepDive(games), suggestions: openingSuggestions(openings, base) };
  d.coach = coachNotes(d);
  return d;
}

const STATUS_TEXT = { fixed: "mostly fixed", improving: "improving", steady: "no clear change", worsening: "getting worse", new: "new problem", rare: "rare", unknown: "not enough data" };
export { STATUS_TEXT };

function coachNotes(d) {
  const o = d.overall, n = o.n, rows = d.timeline.rows;
  const weaknesses = [], strengths = [], better = [], worse = [], fixed = [], recs = [];
  const change = (k) => `${fmtMetric(k, rows[k].then)} in your early games → ${fmtMetric(k, rows[k].recent)} recently`;
  const motif = [];
  for (const [t, [theme, title, why]] of Object.entries(THEMES)) {
    const r = rows["tag_" + t];
    if (r.status === "fixed") { fixed.push(`${title}: ${change("tag_" + t)}`); continue; }
    if (r.now && r.thenN + r.recentN >= 5) motif.push([r.now, t, theme, title, why, r]);
  }
  motif.sort((a, b) => b[0] - a[0]);
  for (const [now, t, theme, title, why, r] of motif.slice(0, 4)) {
    const trend = { improving: ` It's improving: ${change("tag_" + t)}, so keep going.`, worsening: ` It's getting worse: ${change("tag_" + t)}.`,
      new: ` This is new: ${change("tag_" + t)}.`, steady: ` No real change over time (${change("tag_" + t)}).` }[r.status] || "";
    weaknesses.push(`${title}: ${now.toFixed(2)} per game now (${STATUS_TEXT[r.status]})`);
    recs.push([now * n, title, `In your recent games, ${why} about ${now.toFixed(2)} times per game.${trend}`, [[theme, THEME_NAMES[theme]]]]);
  }
  const phaseNow = Object.fromEntries(PHASES.map((p) => [p, rows["err_" + p].now || 0]));
  const worst = PHASES.reduce((a, b) => (phaseNow[b] > phaseNow[a] ? b : a)), bestP = PHASES.reduce((a, b) => (phaseNow[b] < phaseNow[a] ? b : a));
  recs.push([phaseNow[worst] * n * 0.04, `Tighten up your ${worst}`, `While the game is still undecided, ${phaseNow[worst].toFixed(1)}% of your ${worst} moves are mistakes or blunders, against ${phaseNow[bestP].toFixed(1)}% in the ${bestP} (weighted toward recent games). Over time: ${change("err_" + worst)}.`, [[worst, THEME_NAMES[worst]]]]);
  weaknesses.push(`${worst[0].toUpperCase() + worst.slice(1)} is your weakest phase now (${phaseNow[worst].toFixed(1)}% of undecided moves are errors, ${STATUS_TEXT[rows["err_" + worst].status]})`);
  strengths.push(`${bestP[0].toUpperCase() + bestP.slice(1)} is your most solid phase now (${phaseNow[bestP].toFixed(1)}% error rate)`);
  const cv = rows.conversion;
  if (cv.now != null && cv.now < 75 && o.nWinning >= 5) {
    recs.push([((100 - cv.now) / 100) * o.nWinning * 1.5, "Convert winning positions", `Recently you win only about ${cv.now.toFixed(0)}% of the games where you get a clearly winning position (about +3 or better); over time: ${change("conversion")}. When you're ahead, trade pieces, remove counterplay and check every capture and check before moving.`, [["advantage", "Advantage"], ["crushing", "Crushing"]]]);
    weaknesses.push(`Converting won positions: ${cv.now.toFixed(0)}% now (${STATUS_TEXT[cv.status]})`);
  } else if (cv.now != null && cv.now >= 85) strengths.push(`You convert ${cv.now.toFixed(0)}% of clearly winning positions`);
  if (rows.saves.now != null && rows.saves.now >= 25) strengths.push(`You fight back: ${rows.saves.now.toFixed(0)}% of clearly lost positions end in a draw or win`);
  if (o.ttErrorShare != null && o.ttErrorShare >= 20) {
    recs.push([(o.ttErrorShare / 100) * n, "Manage the clock", `${o.ttErrorShare.toFixed(0)}% of your mistakes and blunders happen with under 10% of your time left, and ${o.timeLosses} games were lost on time.`, []]);
    weaknesses.push(`Time trouble: ${o.ttErrorShare.toFixed(0)}% of serious errors with under 10% of the clock left`);
  } else if (o.ttErrorShare != null && o.ttErrorShare < 10) strengths.push(`Good clock management: only ${o.ttErrorShare.toFixed(0)}% of serious errors come in time trouble`);
  for (const [k, r] of Object.entries(rows)) {
    if (k.startsWith("tag_") && r.status === "fixed") continue;
    if (r.status === "improving" || r.status === "fixed") better.push(`${r.label}: ${change(k)}`);
    else if (r.status === "worsening" || r.status === "new") worse.push(`${r.label}: ${change(k)}`);
  }
  const base = rows.score.now ?? o.score;
  const ops = d.openings.filter((x) => x.nEff >= 4);
  const leaks = ops.filter((x) => x.wScore < base - 10).sort((a, b) => (a.wScore - base) * a.nEff - (b.wScore - base) * b.nEff);
  const goods = ops.filter((x) => x.wScore > base + 10).sort((a, b) => (b.wScore - base) * b.nEff - (a.wScore - base) * a.nEff);
  for (const x of leaks.slice(0, 3)) weaknesses.push(`${x.name} as ${x.color}: about ${x.wScore.toFixed(0)}% recently (${x.n} games in all)`);
  for (const x of goods.slice(0, 2)) strengths.push(`${x.name} as ${x.color}: about ${x.wScore.toFixed(0)}% recently (${x.n} games in all)`);
  for (const x of d.openings) if (x.oldN >= 5 && x.newN >= 5) {
    if (x.newScore - x.oldScore >= 20) better.push(`${x.name} as ${x.color}: ${x.oldScore.toFixed(0)}% → ${x.newScore.toFixed(0)}%`);
    else if (x.oldScore - x.newScore >= 20) worse.push(`${x.name} as ${x.color}: ${x.oldScore.toFixed(0)}% → ${x.newScore.toFixed(0)}%`);
  }
  const ratingChange = {};
  for (const sp of new Set(d.allGames.filter((g) => g.rated).map((g) => g.speed))) {
    const rs = [...d.allGames].sort((a, b) => (a.date < b.date ? -1 : 1)).filter((g) => g.rated && g.speed === sp && g.rating);
    if (rs.length >= 10) ratingChange[sp] = [rs[0].rating, rs[rs.length - 1].rating + rs[rs.length - 1].ratingDiff, Math.max(...rs.map((g) => g.rating)), rs.length];
  }
  recs.sort((a, b) => b[0] - a[0]);
  const openingRecs = leaks.slice(0, 3).map((x) => {
    let why = `About ${x.wScore.toFixed(0)}% in recent games against your current average of ${base.toFixed(0)}% (${x.n} games in all`;
    if (x.oldScore != null && x.newScore != null) why += `; ${x.oldScore.toFixed(0)}% in older games, ${x.newScore.toFixed(0)}% in newer ones`;
    why += ")"; if (x.evalAfterOpening != null) why += `, and you typically leave the opening at ${(x.evalAfterOpening / 100 >= 0 ? "+" : "") + (x.evalAfterOpening / 100).toFixed(1)}`;
    return [x, why + "."];
  });
  return { weaknesses, strengths, better, worse, fixed, recs: recs.slice(0, 5), openingRecs, ratingChange, phaseNow };
}
