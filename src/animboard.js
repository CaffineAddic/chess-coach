// A board that replays a game with sliding pieces. Used by the homepage hero and the Fischer tribute.
import { Chess } from "chess.js";
import { PIECES } from "./pieces.js";

const S = 45, LIGHT = "#f0d9b5", DARK = "#b58863", HL = "rgba(255,214,10,.45)";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// game: {title, who, where, pgn}. opts: flip (Black at the bottom), onEnd (called after the pause at the end),
// speed (ms per move). Returns a function that stops the replay.
export function playGame(el, caption, game, { flip = false, onEnd = null, speed = 900 } = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const xy = (sq) => { const f = "abcdefgh".indexOf(sq[0]), r = +sq[1]; return flip ? [(7 - f) * S, (r - 1) * S] : [f * S, (8 - r) * S]; };
  let timer = null, stopped = false;
  const c = new Chess(); const moves = [];
  for (const san of game.pgn.split(" ")) { try { moves.push(c.move(san)); } catch { break; } }
  c.reset();
  let sq = ""; for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) sq += `<rect x="${f * S}" y="${r * S}" width="${S}" height="${S}" fill="${(r + f) % 2 ? DARK : LIGHT}"/>`;
  el.innerHTML = `<svg viewBox="0 0 ${8 * S} ${8 * S}" xmlns="http://www.w3.org/2000/svg">${sq}<g class="hl"></g><g class="pcs"></g></svg>`;
  const pcs = el.querySelector(".pcs"), hl = el.querySelector(".hl"), at = {};
  const place = (node, s) => { const [x, y] = xy(s); node.style.transform = `translate(${x}px,${y}px)`; };
  for (const row of c.board()) for (const p of row) if (p) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", "g");
    node.innerHTML = PIECES[p.color === "w" ? p.type.toUpperCase() : p.type]; node.setAttribute("class", "pc");
    place(node, p.square); pcs.appendChild(node); at[p.square] = node;
  }
  const slide = (from, to) => { const n = at[from]; if (!n) return; delete at[from]; place(n, to); pcs.appendChild(n); at[to] = n; };
  const kill = (s) => { const n = at[s]; if (n) { n.classList.add("gone"); delete at[s]; setTimeout(() => n.remove(), 500); } };
  caption.innerHTML = `<b>${esc(game.title)}</b><span>${esc(game.who)} · ${esc(game.where)}</span><em class="hero-move">&nbsp;</em>`;
  const moveEl = caption.querySelector(".hero-move");
  const apply = (m) => {
    if (m.flags.includes("e")) kill(m.to[0] + m.from[1]);
    else if (m.captured) kill(m.to);
    slide(m.from, m.to);
    if (m.flags.includes("k")) slide("h" + m.from[1], "f" + m.from[1]);
    if (m.flags.includes("q")) slide("a" + m.from[1], "d" + m.from[1]);
    if (m.promotion) at[m.to].innerHTML = PIECES[m.color === "w" ? m.promotion.toUpperCase() : m.promotion];
    hl.innerHTML = [m.from, m.to].map((s) => { const [x, y] = xy(s); return `<rect x="${x}" y="${y}" width="${S}" height="${S}" fill="${HL}"/>`; }).join("");
  };
  if (reduce) { // no animation: jump to the final position
    el.querySelectorAll(".pc").forEach((n) => (n.style.transition = "none"));
    moves.forEach(apply);
    moveEl.textContent = `Final position after ${Math.ceil(moves.length / 2)}${moves.length % 2 ? "." : "…"} ${moves.at(-1).san}`;
    return () => {};
  }
  let i = 0;
  const step = () => {
    if (stopped) return;
    if (i >= moves.length) {
      moveEl.textContent = moves.at(-1).san.endsWith("#") ? "Checkmate!" : "Game over";
      el.classList.add("mate");
      timer = setTimeout(() => { el.classList.remove("mate"); onEnd && !stopped && onEnd(); }, 3500);
      return;
    }
    const m = moves[i++]; apply(m);
    moveEl.textContent = `${Math.ceil(i / 2)}${i % 2 ? "." : "…"} ${m.san}`;
    timer = setTimeout(step, m.san.includes("+") || m.captured ? speed * 1.45 : speed);
  };
  timer = setTimeout(step, speed);
  return () => { stopped = true; clearTimeout(timer); };
}
