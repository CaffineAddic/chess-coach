// Fills in, under each blunder in the report, how likely a player at this level was to blunder there.
import { Chess } from "chess.js";
import { loadModel, blunderChance, canJudge } from "./blunder.js";

const STRONGER = 500;
const lift = (g) => (g.site === "chesscom" ? 250 : 0);   // Chess.com ratings run lower; the legend match uses the same guess
export const percent = (p) => (p < 0.01 ? "under 1%" : `${Math.round(p * 100)}%`);

export function judge(model, g, m) {
  const i = m.ply - 1;
  if (!canJudge(g, i)) return null;
  const check = new Chess(m.fen).inCheck(), me = g.rating + lift(g), opp = g.oppRating + lift(g);
  return { same: blunderChance(model, g, i, check, me, opp), stronger: blunderChance(model, g, i, check, me + STRONGER, opp + STRONGER) };
}

const verdict = (p) => (p >= 0.25 ? "Hard spot" : p < 0.1 ? "Usually avoided" : "Common slip");
export const oddsHtml = ({ same, stronger }) => `<div class="odds-top"><b>${percent(same)}</b><span>of players at your level would blunder here</span></div>`
  + `<div class="odds-bar" aria-hidden="true"><i style="width:${Math.min(100, same * 100).toFixed(1)}%"></i></div>`
  + `<div class="odds-sub"><b>${verdict(same)}.</b> Among players rated ${STRONGER} higher: ${percent(stronger)}.</div>`;

export function noteHtml(list) {
  const easy = list.filter((o) => o.same < 0.1).length;
  return `<div><b>How likely was each blunder?</b> The percentage is our estimate for players with your rating and time left, in the same position. A low one means most of them get it right, so fix those first${easy ? `: you have ${easy} here` : ""}.</div>`
    + `<details><summary>How it's worked out</summary><div class="small">A small neural network looks at the board, both ratings and both clocks, and the evaluation before the move is added at the end. It learned from 4.1 million positions in 138,000 Lichess games and runs in your browser. Tested on 282,000 moves by players it had never seen, it picked the blunder over a normal move 83% of the time (guessing: 50%). When it said about 29%, a blunder followed 31% of the time.</div></details>`;
}

const breathe = () => new Promise((r) => setTimeout(r, 0));   // keep the page responsive between boards
export async function showOdds(root, d) {
  const slots = [...root.querySelectorAll(".odds[data-k]")];
  if (!slots.length || !d.review.some(([g, m]) => canJudge(g, m.ply - 1))) return;
  const model = await loadModel(), done = [];
  for (const el of slots) {
    await breathe();
    if (!el.isConnected) return;   // another report was started
    const o = judge(model, ...d.review[+el.dataset.k]);
    if (o) { el.innerHTML = oddsHtml(o); done.push(o); }
  }
  const note = root.querySelector("#odds-note"); if (note && done.length) note.innerHTML = noteHtml(done);
}
