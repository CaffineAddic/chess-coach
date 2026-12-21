// Homepage hero: a board that replays famous games with sliding pieces,
// and the "Which legend do you play like?" showcase built from the style profiles.
import { playGame } from "./animboard.js";
import { PLAYERS, TRAITS } from "./style.js";
import { esc } from "./report.js";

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

const ICON = { "Mikhail Tal": "♞", "Paul Morphy": "♝", "Magnus Carlsen": "♚", "Tigran Petrosian": "♜", "Bobby Fischer": "♛", "José Raúl Capablanca": "♔" };
const TEASE = {
  "Mikhail Tal": ["Sacrifices a piece in 1 game in 3", "Opposite-side castling, pawns flying", "Opponents run out of clock calculating"],
  "Paul Morphy": ["1.e4 and every piece out by move 10", "Attacks before the king has castled", "Short, brilliant wins"],
  "Magnus Carlsen": ["Plays on in 'dead equal' endgames", "Queens off early, then squeezes", "Long games, few blunders"],
  "Tigran Petrosian": ["Spots the threat before it exists", "Saves bad positions others resign", "Draws more than most, loses rarely"],
  "Bobby Fischer": ["1.e4 — best by test", "Clear plans, clean conversions", "Reaches endgames a pawn up"],
  "José Raúl Capablanca": ["Simple moves that just work", "Trades into won endgames", "Hardly ever blunders"],
};

function showcase(root) {
  const pick = Object.keys(ICON).map((n) => PLAYERS.find((p) => p.name === n)).filter(Boolean);
  root.innerHTML = `<h2 class="show-h">Which chess legend do you play like?</h2><div class="sub show-sub">Your report measures five style traits from your own games and matches you against ${PLAYERS.length} world-class players, from Morphy and Tal to Petrosian and Carlsen. A few of the profiles:</div>`
    + `<div class="legends">${pick.map((p) => `<div class="legend-card"><div class="lg-top"><span class="lg-icon">${ICON[p.name]}</span><div><h3>${esc(p.name)}</h3><div class="sub small">${esc(p.blurb[0].toUpperCase() + p.blurb.slice(1))}.</div></div></div>`
      + `<ul class="lg-tease">${TEASE[p.name].map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`
      + `<div class="lg-traits">${TRAITS.map(([, lab], i) => `<div class="lg-tr"><span>${esc(lab)}</span><div><i style="--w:${Math.round(p.t[i] * 100)}%"></i></div></div>`).join("")}</div></div>`).join("")}</div>`
    + `<div class="sample-match sample-link"><div class="sm-badge">Sample result</div><div><b>“You play most like Alexander Alekhine (69% match).”</b> <span class="sub">Runner-up: Alexei Shirov. Strong on sacrifices, open to gambits, room to grow in direct attack.</span> <a href="/sample">See the full sample report →</a></div></div>`;
  const io = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: 0.15 }) : null;
  root.querySelectorAll(".legend-card").forEach((c, i) => { c.style.transitionDelay = `${i * 70}ms`; io ? io.observe(c) : c.classList.add("in"); });
}

export function initHero() {
  const b = document.getElementById("hero-board"), cap = document.getElementById("hero-caption"), sc = document.getElementById("showcase");
  if (b && cap) startBoard(b, cap);
  if (sc) showcase(sc);
  // Self-hosted copies may not ship a sample report: hide its links if there is none.
  fetch("/sample", { method: "HEAD" }).then((r) => { if (!r.ok) throw 0; }).catch(() => document.querySelectorAll(".sample-link").forEach((e) => e.remove()));
}
