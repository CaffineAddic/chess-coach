// "You played like a 1600": the rating whose players are typically this accurate in a game of this length and result.
// Fitted by python/level/ on about 100,000 player-games with computer analysis from Lichess's open database.
import { winPct, gameAccuracy } from "./analysis.js";

const FIT = { rapid: { acc: 2.2102, acpl: -169.7776, k0: -794.2427, rating: 0.115625, len: 8.7894, win: 95.9406 }, blitz: { acc: 0.8262, acpl: -220.2145, k0: -1047.1809, rating: 0.095654, len: -2.7601, win: 96.8285 } };
export const LOW = 600, HIGH = 2600;   // outside this range there were too few games to measure
const clamp = (x) => Math.max(-1000, Math.min(1000, x));

// Null for bullet, games without evaluations and games under ten moves of your own.
export function gameLevel(g) {
  const f = FIT[g.speed === "classical" ? "rapid" : g.speed]; if (!f || !g.evals) return null;
  const cps = [20, ...g.evals], s = g.white ? 1 : -1, cpl = [];
  for (let i = g.white ? 0 : 1; i < g.evals.length; i += 2) cpl.push(Math.max(0, clamp(s * cps[i]) - clamp(s * cps[i + 1])));
  if (cpl.length < 10) return null;
  const acpl = cpl.reduce((a, b) => a + b, 0) / cpl.length, acc = gameAccuracy(cps.map(winPct), g.white);
  const v = (f.acc * acc + f.acpl * Math.log(acpl + 5) - f.k0 - f.len * Math.log(cpl.length) - f.win * g.score) / f.rating;
  return { level: Math.round(Math.max(LOW, Math.min(HIGH, v)) / 50) * 50, accuracy: Math.round(acc) };
}
export const levelText = (n) => (n <= LOW ? `${LOW} or lower` : n >= HIGH ? `${HIGH}+` : String(n));
export const levelNote = (n, rating) => { const d = n - rating; return !rating ? "" : d >= 500 ? "far above your rating" : d >= 200 ? "above your rating" : d > -200 ? "about your usual level" : d > -500 ? "below your rating" : "far below your rating"; };
