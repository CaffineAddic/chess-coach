// Front page: one position, and how likely players of each rating are to blunder in it.
import { boardSvg } from "./board.js";
import { percent } from "./odds.js";

// The site's own model (network plus evaluation) for this position: both players at that rating, 3 minutes left in a 5-minute game.
const FEN = "rnbqk2r/pppp1ppp/5n2/4P3/1bB5/2N5/PB3PPP/R2QK1NR b KQkq - 2 7", LAST = ["b1", "c3"];
const CHANCE = { 800: 37, 1000: 34, 1200: 32, 1400: 29, 1600: 27, 1800: 23, 2000: 19, 2200: 16, 2400: 13 };

export const demoHtml = () => `<section class="odds-demo"><div class="odds-demo-board" role="img" aria-label="Black to move. White's pawn on e5 attacks the knight on f6.">${boardSvg(FEN, false, [], LAST)}</div>`
  + `<div><h2 class="show-h">Would you blunder here?</h2><p class="show-sub">Black to move, 3 minutes left in a 5-minute game. Our neural network learned from 4.1 million Lichess positions how often players at each level go wrong.</p>`
  + `<label for="odds-rating">Rating <b id="odds-rating-now"></b></label><input id="odds-rating" type="range" min="800" max="2400" step="200" value="1200">`
  + `<div class="odds-top" aria-live="polite"><b id="odds-chance"></b><span>of players at this level would blunder</span></div><div class="odds-bar" aria-hidden="true"><i id="odds-fill"></i></div>`
  + `<details><summary>Show the best move</summary><p>d5, hitting the bishop. Castling looks natural but just loses the knight on f6.</p></details>`
  + `<p class="odds-demo-more">Your report shows this for your own blunders, so you know which ones to fix first.<span class="sample-link"> <a href="/sample#blunders">See it in a sample report</a>.</span></p>`
  + `<p class="small sub">For developers: <a href="https://github.com/CaffineAddic/blunder-predictor">how it was trained and tested</a>, and a <a href="https://blunder-predictor.onrender.com/">free API</a> (it can take a minute to wake).</p></div></section>`;

export function startDemo(root) {
  const input = root.querySelector("#odds-rating"), set = (id, text) => { root.querySelector(id).textContent = text; };
  const show = () => {
    const p = CHANCE[input.value];
    set("#odds-rating-now", input.value); set("#odds-chance", percent(p / 100));
    root.querySelector("#odds-fill").style.width = `${p}%`;
  };
  input.addEventListener("input", show); show();
}
