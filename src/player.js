// Turns <div class="lp" data-...> blocks into clickable move players.
// Everything it needs is in the data attributes, so it also works in the downloaded report.
import { boardSvg } from "./board.js";

export function hydratePlayers(root = document) {
  for (const el of root.querySelectorAll(".lp:not([data-ready])")) {
    el.dataset.ready = "1";
    const fens = JSON.parse(el.dataset.fens), moves = JSON.parse(el.dataset.moves);
    const arrows = JSON.parse(el.dataset.arrows || "[]"), white = el.dataset.white === "1", startPly = +(el.dataset.startPly || 1);
    const boardEl = el.querySelector(".lp-board"), listEl = el.querySelector(".lp-moves"), noteEl = el.querySelector(".lp-note");
    let cur = +(el.dataset.at ?? moves.length);
    const draw = () => {
      const last = cur > 0 ? moves[cur - 1] : null;
      boardEl.innerHTML = boardSvg(fens[cur], white, cur === moves.length ? arrows : [], last ? [last[1], last[2]] : null);
      listEl.querySelectorAll("button").forEach((b) => b.classList.toggle("on", +b.dataset.i === cur));
      const on = listEl.querySelector("button.on"); if (on) on.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (noteEl) noteEl.hidden = cur !== moves.length;
      el.querySelector("[data-go=prev]").disabled = el.querySelector("[data-go=first]").disabled = cur === 0;
      el.querySelector("[data-go=next]").disabled = el.querySelector("[data-go=last]").disabled = cur === moves.length;
    };
    // move list
    let html = "";
    moves.forEach(([san], j) => {
      const ply = startPly + j, num = (ply + 1) >> 1;
      if (ply % 2 === 1) html += `<span class="lp-n">${num}.</span>`;
      else if (j === 0) html += `<span class="lp-n">${num}…</span>`;
      html += `<button type="button" data-i="${j + 1}">${san.replace(/[&<>]/g, "")}</button>`;
    });
    listEl.innerHTML = html || `<span class="sub">Starting position</span>`;
    el.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b || !el.contains(b)) return;
      if (b.dataset.i) cur = +b.dataset.i;
      else if (b.dataset.go === "first") cur = 0;
      else if (b.dataset.go === "prev") cur = Math.max(0, cur - 1);
      else if (b.dataset.go === "next") cur = Math.min(moves.length, cur + 1);
      else if (b.dataset.go === "last") cur = moves.length;
      else return;
      draw();
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") cur = Math.max(0, cur - 1);
      else if (e.key === "ArrowRight") cur = Math.min(moves.length, cur + 1);
      else if (e.key === "Home") cur = 0;
      else if (e.key === "End") cur = moves.length;
      else return;
      e.preventDefault(); draw();
    });
    draw();
  }
}

