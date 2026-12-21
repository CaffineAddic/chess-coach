// Hidden tribute. Type "fischer" anywhere (outside a text box), enter the Konami code,
// or tap a page's main heading seven times quickly.
import { playGame } from "./animboard.js";
import { boardSvg } from "./board.js";

const CENTURY = {
  title: "The Game of the Century", who: "Donald Byrne vs Bobby Fischer (age 13)", where: "New York 1956",
  pgn: "Nf3 Nf6 c4 g6 Nc3 Bg7 d4 O-O Bf4 d5 Qb3 dxc4 Qxc4 c6 e4 Nbd7 Rd1 Nb6 Qc5 Bg4 Bg5 Na4 Qa3 Nxc3 bxc3 Nxe4 Bxe7 Qb6 Bc4 Nxc3 Bc5 Rfe8+ Kf1 Be6 Bxb6 Bxc4+ Kg1 Ne2+ Kf1 Nxd4+ Kg1 Ne2+ Kf1 Nc3+ Kg1 axb6 Qb4 Ra4 Qxb6 Nxd1 h3 Rxa2 Kh2 Nxf2 Re1 Rxe1 Qd8+ Bf8 Nxe1 Bd5 Nf3 Ne4 Qb8 b5 h4 h5 Ne5 Kg7 Kg1 Bc5+ Kf1 Ng3+ Ke1 Bb4+ Kd1 Bb3+ Kc1 Ne2+ Kb1 Nc3+ Kc1 Rc2#",
};
const REYKJAVIK = {
  title: "World Championship, game 6", who: "Bobby Fischer vs Boris Spassky", where: "Reykjavík 1972",
  pgn: "c4 e6 Nf3 d5 d4 Nf6 Nc3 Be7 Bg5 O-O e3 h6 Bh4 b6 cxd5 Nxd5 Bxe7 Qxe7 Nxd5 exd5 Rc1 Be6 Qa4 c5 Qa3 Rc8 Bb5 a6 dxc5 bxc5 O-O Ra7 Be2 Nd7 Nd4 Qf8 Nxe6 fxe6 e4 d4 f4 Qe7 e5 Rb8 Bc4 Kh8 Qh3 Nf8 b3 a5 f5 exf5 Rxf5 Nh7 Rcf1 Qd8 Qg3 Re7 h4 Rbb7 e6 Rbc7 Qe5 Qe8 a4 Qd8 R1f2 Qe8 R2f3 Qd8 Bd3 Qe8 Qe4 Nf6 Rxf6 gxf6 Rxf6 Kg8 Bc4 Kh8 Qf4",
};
const BIO = `<div class="bf-years">1943 – 2008 · 11th World Champion</div>`;
// One tribute per page: homepage, report, sample, and anywhere else (such as a downloaded report).
const VARIANTS = {
  home: { game: CENTURY, flip: true, html: `<h2>Bobby Fischer</h2>${BIO}
    <p>At thirteen, Fischer played this game against Donald Byrne. On move 17 he left his queen hanging with 17…Be6!!, then used his minor pieces to hunt down White's king. It has been called the Game of the Century ever since.</p>
    <ul><li>US Champion eight times, including a perfect 11/11 in 1963–64.</li><li>Twenty straight wins against grandmasters in 1970–71, including 6–0 matches against Taimanov and Larsen.</li></ul>` },
  report: { game: REYKJAVIK, flip: false, html: `<h2>Reykjavík, 1972</h2>${BIO}
    <p>Fischer had played 1.e4 almost all his life. In game 6 of the World Championship match against Boris Spassky he opened 1.c4, transposed into a Queen's Gambit, and beat Spassky's favourite Tartakower defence with a clean positional squeeze.</p>
    <p>Spassky joined the audience in applauding the game. Fischer went on to win the match and became the first American-born World Champion.</p>` },
  sample: { shuffle: true, html: `<h2>Fischer Random</h2>${BIO}
    <p>Fischer worried that opening theory was turning chess into memorisation. In 1996 he introduced Fischer Random chess, now called Chess960: the back-rank pieces are shuffled into one of 960 starting positions, with the bishops on opposite colours and the king between the rooks.</p>
    <p>He also invented the increment clock, which adds a few seconds after every move so a player is never left with no time at all for a move. Every time control with a “+”, like 3+2 or 15+10, uses his idea, both online and over the board.</p>` },
  other: { fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", html: `<h2>“Best by test”</h2>${BIO}
    <p>That was Fischer's verdict on 1.e4 in <i>My 60 Memorable Games</i>, the book many players still learn from. He played it almost every time he had White.</p>
    <p>“Chess is life,” he once said. Keep reviewing your games; the positions in this report are where your next rating points are.</p>` },
};
function pageKind() {
  if (/^\/sample/.test(location.pathname)) return "sample";
  const r = document.getElementById("report");
  if (r && r.children.length) return "report";
  if (document.getElementById("hero-board")) return "home";
  return "other";
}

// Chess960 back rank (bishops on opposite colours, king between the rooks).
function chess960() {
  const r = Array(8).fill(null), free = () => r.map((x, i) => (x ? -1 : i)).filter((i) => i >= 0), pick = (a) => a[Math.floor(Math.random() * a.length)];
  r[pick([0, 2, 4, 6])] = "b"; r[pick([1, 3, 5, 7])] = "b"; r[pick(free())] = "q"; r[pick(free())] = "n"; r[pick(free())] = "n";
  const [a, k, c] = free(); r[a] = "r"; r[k] = "k"; r[c] = "r";
  const rank = r.join("");
  return `${rank}/pppppppp/8/8/8/8/PPPPPPPP/${rank.toUpperCase()} w - - 0 1`;
}

const CSS = `
.bf-veil{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:16px;background:rgba(8,8,14,.78);backdrop-filter:blur(6px);animation:bf-in .5s ease}
@keyframes bf-in{from{opacity:0}}
.bf-box{width:min(940px,100%);max-height:100%;overflow:auto;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:22px;align-items:center;padding:22px;border-radius:18px;color:#f4efe6;
  background:linear-gradient(160deg,#20160c,#0f0c08);border:1px solid #c9a227;box-shadow:0 0 0 1px rgba(201,162,39,.25),0 30px 90px -20px rgba(201,162,39,.45);animation:bf-rise .7s cubic-bezier(.2,.8,.2,1)}
@keyframes bf-rise{from{transform:translateY(30px) scale(.97);opacity:0}}
@media (max-width:760px){.bf-box{grid-template-columns:1fr}}
.bf-board{border-radius:10px;overflow:hidden;box-shadow:0 20px 50px -15px rgba(0,0,0,.8)}.bf-board svg{display:block;width:100%;height:auto}
.bf-board .pc{transition:transform .55s cubic-bezier(.3,.7,.2,1),opacity .4s}.bf-board .pc.gone{opacity:0}.bf-board.mate{box-shadow:0 0 0 3px #c9a227,0 0 60px rgba(201,162,39,.6)}
.bf-cap{display:flex;flex-direction:column;gap:2px;margin-top:10px;font-size:13px}.bf-cap span{opacity:.7}.bf-cap .hero-move{font-style:normal;font-weight:700;font-size:18px;color:#e9c46a;min-height:1.4em}
.bf-text h2{margin:0 0 2px;font:700 30px/1.1 Georgia,"Times New Roman",serif;color:#e9c46a;letter-spacing:.01em}
.bf-text .bf-years{opacity:.7;margin-bottom:12px;font-size:14px;letter-spacing:.12em;text-transform:uppercase}
.bf-text p{margin:0 0 10px;font-size:14.5px;line-height:1.55}.bf-text ul{margin:0 0 12px;padding-left:18px;font-size:14px}.bf-text li{margin:3px 0}
.bf-close{font:inherit;font-size:13px;padding:7px 14px;border-radius:8px;border:1px solid #c9a227;background:transparent;color:#e9c46a;cursor:pointer}
.bf-close:hover{background:rgba(201,162,39,.15)}
.bf-deal{animation:bf-deal .5s ease}@keyframes bf-deal{from{opacity:.2;transform:scale(.96)}}
`;

let open = false, stop = null;

function show() {
  if (open) return; open = true;
  if (!document.getElementById("bf-css")) { const s = document.createElement("style"); s.id = "bf-css"; s.textContent = CSS; document.head.appendChild(s); }
  const v = VARIANTS[pageKind()];
  const veil = document.createElement("div"); veil.className = "bf-veil"; veil.setAttribute("role", "dialog"); veil.setAttribute("aria-label", "Tribute to Bobby Fischer");
  veil.innerHTML = `<div class="bf-box"><div><div class="bf-board"></div><div class="bf-cap"></div></div><div class="bf-text">${v.html}<button class="bf-close" type="button">Close (Esc)</button></div></div>`;
  document.body.appendChild(veil);
  const board = veil.querySelector(".bf-board"), cap = veil.querySelector(".bf-cap");
  const close = () => { if (!open) return; open = false; stop && stop(); veil.remove(); document.removeEventListener("keydown", onEsc, true); };
  const onEsc = (e) => { if (e.key === "Escape") close(); };
  veil.addEventListener("click", (e) => { if (e.target === veil || e.target.closest(".bf-close")) close(); });
  document.addEventListener("keydown", onEsc, true);
  if (v.game) {
    const replay = () => { stop = playGame(board, cap, v.game, { flip: v.flip, speed: 750, onEnd: replay }); };
    replay();
  } else if (v.shuffle) {
    let n = 0, t = null;
    const deal = () => { n++; board.innerHTML = boardSvg(chess960(), true); board.firstChild.classList.add("bf-deal"); cap.innerHTML = `<b>Chess960</b><span>Starting position ${n}: a new shuffle every few seconds</span>`; t = setTimeout(deal, 2600); };
    deal(); stop = () => clearTimeout(t);
  } else {
    board.innerHTML = boardSvg(v.fen, true, [], ["e2", "e4"]);
    cap.innerHTML = `<b>1.e4</b><span>Fischer's first move of choice</span>`;
  }
  veil.querySelector(".bf-close").focus();
}

const KONAMI = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];
export function installFischer() {
  if (window.__bf) return; window.__bf = true;
  let typed = "", keys = [];
  document.addEventListener("keydown", (e) => {
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    keys = [...keys, e.key].slice(-KONAMI.length);
    if (keys.join() === KONAMI.join()) { keys = []; show(); return; }
    if (e.key.length === 1) { typed = (typed + e.key.toLowerCase()).slice(-7); if (typed === "fischer") { typed = ""; show(); } }
  });
  let taps = [];
  document.addEventListener("click", (e) => {
    if (!e.target.closest("h1")) return;
    const now = Date.now(); taps = [...taps.filter((x) => now - x < 2500), now];
    if (taps.length >= 7) { taps = []; show(); }
  });
}
