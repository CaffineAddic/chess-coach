// The moments the stories are made of: best win, biggest comeback, costliest move, best opening and so on.
// Works on normalised games (see normaliseGame) and only needs their evaluations for the last three.
import { winPct } from "./analysis.js";
import { gameLevel } from "./level.js";

const main = (xs) => { const n = {}; for (const x of xs) n[x] = (n[x] || 0) + 1; return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0]; };
const moment = (g, ply) => ({ id: g.id, white: g.white, date: g.date.slice(0, 10), opp: g.opponent, oppRating: g.oppRating, rating: g.rating, score: g.score, no: `${(ply + 1) >> 1}${ply % 2 ? "." : "…"}`, ply });

export function buildFacts(all) {
  const games = [...all].sort((a, b) => (a.date < b.date ? -1 : 1)), speed = main(games.map((g) => g.speed)), won = games.filter((g) => g.score === 1);
  const f = { n: games.length, from: games[0].date.slice(0, 10), to: games.at(-1).date.slice(0, 10), speed, wins: won.length, losses: games.filter((g) => g.score === 0).length,
    moves: games.reduce((s, g) => s + ((g.sans.length + (g.white ? 1 : 0)) >> 1), 0), mates: won.filter((g) => g.sans.at(-1).endsWith("#")).length };
  const rated = games.filter((g) => g.rated && g.rating && g.speed === speed);
  if (rated.length > 1) Object.assign(f, { rating: rated.at(-1).rating + (rated.at(-1).ratingDiff || 0), gain: rated.at(-1).rating + (rated.at(-1).ratingDiff || 0) - rated[0].rating, peak: Math.max(...rated.map((g) => g.rating)), line: rated.filter((_, i) => i % Math.ceil(rated.length / 60) === 0 || i === rated.length - 1).map((g) => g.rating) });

  // Biggest upset. A win by moves, not a game the other side left early.
  const up = won.filter((g) => g.oppRating && g.rating && g.sans.length >= 20 && g.status !== "outoftime").sort((a, b) => b.oppRating - b.rating - a.oppRating + a.rating)[0];
  if (up && up.oppRating - up.rating >= 20) f.giant = { ...moment(up, up.sans.length), fen: up.finalFen, last: up.ucis.at(-1), san: up.sans.at(-1), diff: up.oppRating - up.rating };

  const mine = (g, i) => { const w = winPct(i < 0 ? 20 : g.evals[i]); return g.white ? w : 100 - w; };
  let low = null, cost = null;
  for (const g of games) {
    if (!g.evals) continue;
    for (let i = 0; i < g.sans.length; i++) {
      const w = mine(g, i), me = (i % 2 === 0) === g.white;
      if (g.score === 1 && g.status !== "outoftime" && i < g.sans.length - 6 && (!low || w < low.w)) low = { w, g, i };
      if (me && g.best?.[i] && g.best[i] !== g.ucis[i]) { const d = mine(g, i - 1) - w; if (g.score < 1 && (!cost || d > cost.d)) cost = { d, g, i, from: mine(g, i - 1), to: w }; }
    }
  }
  if (low && low.w < 15) f.comeback = { ...moment(low.g, low.i + 1), low: Math.max(1, Math.round(low.w)), fen: low.g.fens[low.i + 1] || low.g.finalFen, last: low.g.ucis[low.i], end: low.g.sans.at(-1).endsWith("#") ? "checkmate" : "resignation" };
  if (cost && cost.d >= 20) f.costly = { ...moment(cost.g, cost.i + 1), san: cost.g.sans[cost.i], uci: cost.g.ucis[cost.i], best: cost.g.best[cost.i], fen: cost.g.fens[cost.i], from: Math.round(cost.from), to: Math.max(0, Math.round(cost.to)) };

  // How strong each game looked. One game swings a lot, so the usual level is the median of the last hundred.
  const lv = games.map((g) => [g, gameLevel(g)]).filter(([, l]) => l), mid = lv.slice(-100).map(([, l]) => l.level).sort((a, b) => a - b);
  if (lv.length >= 10) {
    const top = lv.filter(([g]) => g.sans.length >= 40).reduce((a, b) => (!a || b[1].level > a[1].level || (b[1].level === a[1].level && b[1].accuracy > a[1].accuracy) ? b : a), null);
    f.level = { usual: mid[mid.length >> 1], n: mid.length, last: lv.slice(-7).map(([g, l]) => ({ level: l.level, opp: g.opponent, score: g.score })) };
    if (top) f.level.best = { level: top[1].level, accuracy: top[1].accuracy, opp: top[0].opponent, date: top[0].date.slice(0, 10) };
  }

  const ops = {};
  for (const g of games) { const k = `${g.family}|${g.white ? "White" : "Black"}`; (ops[k] ||= []).push(g.score); }
  const min = Math.max(8, games.length * 0.03), best = Object.entries(ops).filter(([k, v]) => v.length >= min && !k.startsWith("Unknown")).map(([k, v]) => ({ name: k.split("|")[0], color: k.split("|")[1], n: v.length, score: Math.round((100 * v.reduce((a, b) => a + b, 0)) / v.length) })).sort((a, b) => b.score - a.score)[0];
  if (best && best.score > 50) f.opening = best;
  return f;
}
