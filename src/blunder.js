// How likely was a player at this level to blunder here? A small neural network, run in plain JavaScript.
// Trained on 4.1 million positions from 138,000 Lichess games. The model file is public/model/blunder.bin.
import { winPct } from "./analysis.js";

const NONE = 64, KIND = { p: 1, n: 2, b: 3, r: 4, q: 5, k: 6 };
const sq = (s) => s.charCodeAt(0) - 97 + 8 * (s.charCodeAt(1) - 49);
const logit = (p) => Math.log(p / (1 - p)), sigmoid = (z) => 1 / (1 + Math.exp(-z));

// 69 small integers: the board, castling rights, en passant, last move and check, seen from the side to move.
export function encode(fen, lastUci, inCheck) {
  const [rows, turn, rights] = fen.split(" "), white = turn === "w", flip = white ? 0 : 56, x = new Uint8Array(69);
  rows.split("/").forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (ch >= "1" && ch <= "8") { f += +ch; continue; }
      const low = ch.toLowerCase();
      x[((7 - r) * 8 + f++) ^ flip] = KIND[low] + ((ch !== low) === white ? 0 : 6);
    }
  });
  const mine = white ? "KQ" : "kq", theirs = white ? "kq" : "KQ";
  [mine[0], mine[1], theirs[0], theirs[1]].forEach((c, i) => { if (rights.includes(c)) x[64] |= 1 << i; });
  x[65] = x[66] = x[67] = NONE;
  if (lastUci) {
    const a = sq(lastUci) ^ flip, b = sq(lastUci.slice(2)) ^ flip;
    x[66] = a; x[67] = b;
    if (x[b] === 7 && Math.abs(a - b) === 16) x[65] = (a + b) / 2;   // a pawn just moved two squares
  }
  x[68] = inCheck ? 1 : 0;
  return x;
}

// What the player knew: ratings and clocks, using only the clocks shown before this move.
export function scalars(g, i, rating, oppRating) {
  const at = (k) => (k >= 0 ? Math.round(g.clocks[k]) : g.base), mine = at(i - 2), theirs = at(i - 1);
  return [rating, oppRating, g.base, g.inc, mine, theirs, Math.max(0, at(i - 4) - mine + g.inc), Math.max(0, at(i - 3) - theirs + g.inc), i];
}

function context(x, s) {
  const [r, o, base, inc, c, oc, t, ot, ply] = s, l = Math.log1p;
  return Float32Array.of((r - 1500) / 400, (o - 1500) / 400, (r - o) / 200, l(base) / 3 - 2, l(inc) / 2, l(c) / 2 - 2, l(oc) / 2 - 2, l(c / 40 + inc) - 1.5,
    l(t) - 1.5, l(ot) - 1.5, ply / 40 - 1, x[64] & 1, (x[64] >> 1) & 1, (x[64] >> 2) & 1, (x[64] >> 3) & 1, x[68]);
}

function half(h) {   // 16-bit to ordinary float
  const e = (h >> 10) & 31, m = h & 1023, v = e === 0 ? m * 2 ** -24 : e === 31 ? NaN : (1 + m / 1024) * 2 ** (e - 15);
  return h & 32768 ? -v : v;
}

export function parseModel(buf) {
  const n = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const raw = new Uint16Array(buf, 4 + n), w = {};
  let at = 0;
  for (const [k, size] of Object.entries(head.sizes)) { const a = w[k] = new Float32Array(size); for (let i = 0; i < size; i++) a[i] = half(raw[at + i]); at += size; }
  if (at !== raw.length) throw new Error("The model file is incomplete.");
  return { ...head, w };
}

function dense(x, w, b, relu = true) {
  const n = b.length, m = x.length, out = new Float32Array(n);
  for (let o = 0, p = 0; o < n; o++) { let s = b[o]; for (let i = 0; i < m; i++) s += w[p++] * x[i]; out[o] = relu && s < 0 ? 0 : s; }
  return out;
}

const pad = new Float32Array(100);
function conv3(x, w, b) {   // 3x3 convolution on an 8x8 board, channel by channel
  const co = b.length, ci = x.length / 64, out = new Float32Array(co * 64);
  for (let i = 0; i < ci; i++) {
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) pad[(r + 1) * 10 + f + 1] = x[i * 64 + r * 8 + f];
    for (let o = 0; o < co; o++) {
      const k = (o * ci + i) * 9, a = w[k], c = w[k + 1], d = w[k + 2], e = w[k + 3], g = w[k + 4], h = w[k + 5], j = w[k + 6], l = w[k + 7], m = w[k + 8];
      for (let r = 0, q = o * 64, p = 0; r < 8; r++, p += 2) for (let f = 0; f < 8; f++, q++, p++)
        out[q] += a * pad[p] + c * pad[p + 1] + d * pad[p + 2] + e * pad[p + 10] + g * pad[p + 11] + h * pad[p + 12] + j * pad[p + 20] + l * pad[p + 21] + m * pad[p + 22];
    }
  }
  for (let o = 0; o < co; o++) for (let q = 0; q < 64; q++) out[o * 64 + q] += b[o];
  return out;
}
const relu = (x) => { for (let i = 0; i < x.length; i++) if (x[i] < 0) x[i] = 0; return x; };

// The network's own answer, before the engine evaluation is taken into account.
export function runNet(model, x, s) {
  const { w, channels: C, blocks } = model;
  let h = new Float32Array(C * 64);
  for (let q = 0; q < 64; q++) for (let c = 0; c < C; c++) h[c * 64 + q] = w.piece[x[q] * C + c] + w.square[c * 64 + q];
  for (let i = 0; i < 3; i++) { const q = x[65 + i]; if (q < 64) for (let c = 0; c < C; c++) h[c * 64 + q] += w.mark[i * C + c]; }
  const ctx = dense(dense(context(x, s), w.player0w, w.player0b), w.player1w, w.player1b);
  h = relu(conv3(h, w.stemw, w.stemb));
  for (let i = 0; i < blocks; i++) {
    const r = conv3(relu(conv3(h, w[`a${i}w`], w[`a${i}b`])), w[`b${i}w`], w[`b${i}b`]), film = dense(ctx, w[`f${i}w`], w[`f${i}b`], false);
    for (let c = 0; c < C; c++) for (let q = c * 64; q < c * 64 + 64; q++) h[q] = Math.max(0, h[q] + r[q] * (1 + film[c]) + film[C + c]);
  }
  const S = w.sqb.length, joined = new Float32Array(S * 64 + C + ctx.length);
  for (let o = 0; o < S; o++) for (let q = 0; q < 64; q++) { let v = w.sqb[o]; for (let c = 0; c < C; c++) v += w.sqw[o * C + c] * h[c * 64 + q]; joined[o * 64 + q] = Math.max(0, v); }
  for (let c = 0; c < C; c++) { let v = 0; for (let q = 0; q < 64; q++) v += h[c * 64 + q]; joined[S * 64 + c] = v / 64; }
  joined.set(ctx, S * 64 + C);
  const z = dense(dense(joined, w.head0w, w.head0b), w.head1w, w.head1b, false)[0], [shift, stretch] = model.recalibration;
  return sigmoid(shift + stretch * z);
}

// Adds what the report already knows: the win chance before the move, and how much the opponent had just given away.
export function withEvaluation(model, p, wp, swing) {
  const { knots, intercept, coef } = model.layer, L = logit(p), n = knots.length, hats = new Array(n).fill(0);
  let k = 0; while (k < n - 2 && wp > knots[k + 1]) k++;
  const t = Math.min(1, Math.max(0, (wp - knots[k]) / (knots[k + 1] - knots[k]))); hats[k] = 1 - t; hats[k + 1] = t;
  let z = intercept + coef[0] * L;
  hats.forEach((v, i) => { z += coef[1 + i] * v; if (i >= 2) z += coef[n - 1 + i] * L * v; });
  return sigmoid(z + coef[2 * n - 1] * Math.min(40, Math.max(0, swing)) / 10);
}

// Chance (0 to 1) that a player with these ratings loses 15 or more points of win chance on this move.
export function blunderChance(model, g, i, inCheck, rating, oppRating) {
  const side = (k) => { const v = winPct(k < 0 ? 20 : g.evals[k]); return i % 2 === 0 ? v : 100 - v; };
  return withEvaluation(model, runNet(model, encode(g.fens[i], g.ucis[i - 1], inCheck), scalars(g, i, rating, oppRating)), side(i - 1), side(i - 1) - side(i - 2));
}

let loading = null;
export const loadModel = () => (loading ??= fetch("/model/blunder.bin").then((r) => { if (!r.ok) throw new Error(`model: ${r.status}`); return r.arrayBuffer(); }).then(parseModel).catch((e) => { loading = null; throw e; }));

// Trained on bullet to classical games from move 6 on, with clocks and both ratings. Anything else gets no number.
export function canJudge(g, i) { return i >= 10 && !!g.clocks && !!g.evals && !!g.rating && !!g.oppRating && g.base + 40 * g.inc >= 30; }
