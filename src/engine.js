// Stockfish (WASM, lite, single-threaded) in a pool of web workers.
import { Chess } from "chess.js";
import { MATE_CP } from "./analysis.js";

class Engine {
  constructor(url) {
    this.w = new Worker(url);
    this.queue = null;
    this.lines = [];
    this.w.onmessage = (e) => this.onLine(String(e.data));
    this.ready = this.cmd("uci", (l) => l === "uciok").then(() => this.cmd("isready", (l) => l === "readyok"));
  }
  onLine(l) {
    if (!this.queue) return;
    this.lines.push(l);
    if (this.queue.done(l)) { const q = this.queue; this.queue = null; q.resolve(this.lines); }
  }
  cmd(c, done) {
    return new Promise((resolve) => { this.lines = []; this.queue = { done, resolve }; this.w.postMessage(c); });
  }
  async evaluate(fen, depth) {
    await this.ready;
    this.w.postMessage("position fen " + fen);
    const lines = await this.cmd(`go depth ${depth}`, (l) => l.startsWith("bestmove"));
    let cp = 0, pv = null;
    for (const l of lines) {
      if (!l.startsWith("info") || !l.includes(" score ")) continue;
      const m = l.match(/score (cp|mate) (-?\d+)/);
      if (m) cp = m[1] === "cp" ? +m[2] : (+m[2] > 0 ? MATE_CP - +m[2] : -MATE_CP - +m[2]);
      const p = l.match(/ pv (.+)$/); if (p) pv = p[1].split(" ");
    }
    const white = fen.split(" ")[1] === "w";
    return { cp: white ? cp : -cp, best: pv ? pv[0] : null };
  }
  terminate() { this.w.terminate(); }
}

// Analyse games without Lichess evals. onProgress(doneGames, total)
export async function analyseWithStockfish(games, { depth = 10, workers = 2, url = "/engine/stockfish-19-lite-single.js", onProgress, signal } = {}) {
  const pool = Array.from({ length: workers }, () => new Engine(url));
  let next = 0, done = 0;
  async function run(engine) {
    while (next < games.length) {
      if (signal?.aborted) return;
      const g = games[next++];
      const fens = [...g.fens.slice(1), g.finalFen]; // positions after each ply
      const evals = [], best = [null];
      for (let i = 0; i < fens.length; i++) {
        const c = new Chess(fens[i]);
        if (c.isCheckmate()) { evals.push(c.turn() === "w" ? -MATE_CP : MATE_CP); best.push(null); continue; }
        if (c.isGameOver()) { evals.push(0); best.push(null); continue; }
        const r = await engine.evaluate(fens[i], depth);
        evals.push(r.cp); best.push(r.best);
      }
      g.evals = evals; g.best = best.slice(0, g.sans.length + 1); g.evalSource = "stockfish";
      onProgress?.(++done, games.length);
    }
  }
  try { await Promise.all(pool.map(run)); } finally { pool.forEach((e) => e.terminate()); }
}

// One engine for single-position questions (used by the agents' analyse_position tool).
let solo = null;
export function evaluatePosition(fen, depth = 14, url = "/engine/stockfish-19-lite-single.js") {
  if (!solo) solo = new Engine(url);
  const run = (solo.chain || Promise.resolve()).then(() => solo.evaluate(fen, depth));
  solo.chain = run.catch(() => {});
  return run;
}
