// Homepage hero: a board that replays famous games with sliding pieces,
// and the deck of legends built from the measured profiles.
import { playGame } from "./animboard.js";
import { PLAYERS, cardBars, cardFacts } from "./style.js";
import { LOOK, portrait, fitBig } from "./look.js";
import { lookCss } from "./stories.js";
import { esc } from "./report.js";
import { demoHtml, startDemo } from "./odds-demo.js";

const GAMES = [
  { title: "The Opera Game", who: "Paul Morphy vs Duke Karl & Count Isouard", where: "Paris 1858",
    pgn: "e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#" },
  { title: "The Immortal Game", who: "Adolf Anderssen vs Lionel Kieseritzky", where: "London 1851",
    pgn: "e4 e5 f4 exf4 Bc4 Qh4+ Kf1 b5 Bxb5 Nf6 Nf3 Qh6 d3 Nh5 Nh4 Qg5 Nf5 c6 g4 Nf6 Rg1 cxb5 h4 Qg6 h5 Qg5 Qf3 Ng8 Bxf4 Qf6 Nc3 Bc5 Nd5 Qxb2 Bd6 Bxg1 e5 Qxa1+ Ke2 Na6 Nxg7+ Kd8 Qf6+ Nxf6 Be7#" },
  { title: "Réti's queen sacrifice", who: "Richard Réti vs Savielly Tartakower", where: "Vienna 1910",
    pgn: "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Qd3 e5 dxe5 Qa5+ Bd2 Qxe5 O-O-O Nxe4 Qd8+ Kxd8 Bg5+ Kc7 Bd8#" },
];

function startBoard(el, caption) {
  let gi = 0, stop = null;
  const next = () => { stop = playGame(el, caption, GAMES[gi++ % GAMES.length], { onEnd: next }); };
  next();
  return () => stop && stop();
}

function showcase(root) {
  lookCss();
  root.innerHTML = demoHtml() + `<h2 class="show-h">Sixteen legends. One plays like you.</h2><p class="show-sub">We measure 24 habits in your games, from how early you castle to how often you attack the king, and compare them with up to 500 real games from each of these players. Tap a card to see what makes each one different.</p>`
    + `<div class="deck">${PLAYERS.map((p) => `<button type="button" class="pc-card" aria-pressed="false" style="--c:${LOOK[p.name][2]}"><span class="pc-front">${portrait(p.name)}<span class="pc-cap"><small>${esc(LOOK[p.name][1])}</small><span class="lv-big">${esc(p.name.split(" ").at(-1))}</span></span></span>`
      + `<span class="pc-back"><b>${esc(p.name)}</b><span class="pc-facts">${cardFacts(p).map((t) => `<span>${esc(t)}</span>`).join("")}</span><span class="pc-bars">${cardBars(p).map(([lab, w]) => `<span>${esc(lab)}<i><i style="width:${w}%"></i></i></span>`).join("")}</span></span></button>`).join("")}</div>`
    + `<div class="sample-match sample-link"><b>“You attack like Alekhine and defend like Lasker. Overall you play most like Bobby Fischer.”</b> <a href="/sample">See the full sample report</a></div>`;
  startDemo(root);
  document.fonts?.ready.then(() => fitBig(root));
  root.addEventListener("click", (e) => { const c = e.target.closest(".pc-card"); if (c) c.setAttribute("aria-pressed", c.getAttribute("aria-pressed") !== "true"); });
}

export function initHero() {
  const b = document.getElementById("hero-board"), cap = document.getElementById("hero-caption"), sc = document.getElementById("showcase");
  if (b && cap) startBoard(b, cap);
  const fan = document.getElementById("hero-fan");
  if (fan) { lookCss(); fan.innerHTML = ["Mikhail Tal", "Bobby Fischer", "Judit Polgar"].map((n) => portrait(n)).join(""); }
  if (sc) showcase(sc);
  // Self-hosted copies may not ship a sample report: hide its links if there is none.
  fetch("/sample", { method: "HEAD" }).then((r) => { if (!r.ok) throw 0; }).catch(() => document.querySelectorAll(".sample-link").forEach((e) => e.remove()));
}
