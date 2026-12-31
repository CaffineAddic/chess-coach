// HTML report (same layout as the Python version).
import { boardSvg } from "./board.js";
import { THEMES, THEME_NAMES, PHASES, TIME_METRICS, fmtMetric, fmtLine, LEARN_STEPS, gameUrl } from "./analysis.js";
import { Chess } from "chess.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const f1 = (x, d = 1, suf = "") => (x == null ? "–" : x.toFixed(d) + suf);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

export { boardSvg };

// Turn "1.e4 e5 2.Nf3" (or an array of SAN) into clean SAN moves; returns the legal prefix.
export function parseLine(line, startFen) {
  const toks = Array.isArray(line) ? line : String(line).replace(/\{[^}]*\}|\([^)]*\)/g, " ").replace(/\d+\.(\.\.)?|…/g, " ").split(/[\s,]+/);
  const c = startFen ? new Chess(startFen) : new Chess();
  const out = [];
  for (let t of toks) {
    t = t.replace(/[!?]+$/, "").trim();
    if (!t || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)) continue;
    let mv; try { mv = c.move(t.replace(/0-0-0/g, "O-O-O").replace(/0-0/g, "O-O")); } catch { break; }
    out.push(mv);
  }
  return out;
}

// A board with the moves under it; click a move or use the arrows to step through.
// opts: white (orientation), arrows (shown on the final position), at (ply to show first), note (text under the final position).
export function linePlayer(line, opts = {}) {
  const { white = true, arrows = [], at = null, note = "", startFen = null, startPly = 1 } = opts;
  const mvs = parseLine(line, startFen);
  if (!mvs.length && !startFen) return `<b>${esc(Array.isArray(line) ? line.join(" ") : line)}</b>`;
  const fens = [(startFen || new Chess().fen()).split(" ")[0], ...mvs.map((m) => m.after.split(" ")[0])];
  const moves = mvs.map((m) => [m.san, m.from, m.to]);
  const n = moves.length, pos = at == null ? n : Math.max(0, Math.min(n, at));
  const last = pos > 0 ? [moves[pos - 1][1], moves[pos - 1][2]] : null;
  return `<div class="lp" tabindex="0" data-fens="${esc(JSON.stringify(fens))}" data-moves="${esc(JSON.stringify(moves))}" data-arrows="${esc(JSON.stringify(arrows))}" data-white="${white ? 1 : 0}" data-start-ply="${startPly}" data-at="${pos}">`
    + `<div class="lp-board">${boardSvg(fens[pos], white, pos === n ? arrows : [], last)}</div>`
    + `<div class="lp-side"><div class="lp-ctl"><button type="button" data-go="first" title="Start">⏮</button><button type="button" data-go="prev" title="Back (←)">◀</button><button type="button" data-go="next" title="Forward (→)">▶</button><button type="button" data-go="last" title="End">⏭</button></div>`
    + `<div class="lp-moves">${esc(fmtLine(moves.map((m) => m[0]), startPly))}</div>${note ? `<div class="lp-note">${note}</div>` : ""}</div></div>`;
}

function lineChart(title, labels, series, decimals = 0, note = "") {
  const W = 900, H = 230, L = 46, R = 110, T = 14, B = 28;
  const vals = series.flatMap(([, , ys]) => ys.filter((v) => v != null));
  if (!vals.length || labels.length < 2) return "";
  let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo) * 0.1 || Math.max(1, Math.abs(hi) * 0.05);
  lo = lo >= 0 ? Math.max(0, lo - pad) : lo - pad; hi += pad;
  const X = (i) => L + ((W - L - R) * i) / (labels.length - 1), Y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">`;
  for (let j = 0; j < 5; j++) { const v = lo + ((hi - lo) * j) / 4, y = Y(v); s += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="var(--grid)"/><text x="${L - 6}" y="${y + 4}" text-anchor="end">${v.toFixed(decimals)}</text>`; }
  const step = Math.max(1, Math.floor(labels.length / 10));
  labels.forEach((lab, i) => { if (i % step === 0 || i === labels.length - 1) s += `<text x="${X(i)}" y="${H - 8}" text-anchor="middle">${esc(lab)}</text>`; });
  const ends = [];
  for (const [name, v, ys] of series) {
    const pts = ys.map((y, i) => [i, y]).filter(([, y]) => y != null); if (!pts.length) continue;
    s += `<path d="${pts.map(([i, y], k) => (k ? "L" : "M") + X(i).toFixed(1) + "," + Y(y).toFixed(1)).join(" ")}" fill="none" stroke="var(${v})" stroke-width="2" stroke-linejoin="round"/>`;
    for (const [i, y] of pts) s += `<g><circle cx="${X(i)}" cy="${Y(y)}" r="9" fill="transparent"/><circle cx="${X(i)}" cy="${Y(y)}" r="3.2" fill="var(${v})" stroke="var(--surface)" stroke-width="1.5"/><title>${esc(name)}, ${esc(labels[i])}: ${y.toFixed(decimals)}</title></g>`;
    const [li, ly] = pts[pts.length - 1]; ends.push([Y(ly), name, X(li)]);
  }
  ends.sort((a, b) => a[0] - b[0]); for (let k = 1; k < ends.length; k++) if (ends[k][0] - ends[k - 1][0] < 14) ends[k][0] = ends[k - 1][0] + 14;
  for (const [y, name, x] of ends) s += `<text x="${x + 8}" y="${y + 4}" style="fill:var(--text);font-size:12px">${esc(name)}</text>`;
  s += "</svg>";
  const legend = series.length > 1 ? `<div class="legend">${series.map(([n, v]) => `<span style="background:var(${v})"></span>${esc(n)}`).join("")}</div>` : "";
  return `<div class="chart"><h3>${esc(title)}</h3>${legend}${s}${note ? `<div class="sub small">${esc(note)}</div>` : ""}</div>`;
}

function sparkline(vals) {
  const pts = vals.map((v, i) => [i, v]).filter(([, v]) => v != null); if (pts.length < 2) return "";
  const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1])), span = hi - lo || 1, W = 90, H = 24;
  const xy = pts.map(([i, v]) => [4 + ((W - 8) * i) / (vals.length - 1), 4 + (H - 8) * (1 - (v - lo) / span)]);
  const [x, y] = xy[xy.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><path d="${xy.map(([a, b], k) => (k ? "L" : "M") + a.toFixed(1) + "," + b.toFixed(1)).join(" ")}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linecap="round"/><circle cx="${x}" cy="${y}" r="3" fill="var(--s1)"/></svg>`;
}
const STATUS_CHIP = { fixed: ["mostly fixed", "up"], improving: ["improving", "up"], steady: ["no clear change", ""], worsening: ["getting worse", "down"], new: ["new", "down"], rare: ["rare", ""], unknown: ["–", ""] };
const TAG_TEXT = { hung_piece: "left a piece hanging", missed_material: "missed free material", allowed_fork: "allowed a fork", missed_fork: "missed a fork", allowed_pin: "allowed a pin", missed_pin: "missed a pin", missed_mate: "missed a forced mate", allowed_mate: "allowed a forced mate" };
const sideUrl = (g, ply) => gameUrl(g, ply);

export function renderReport(d, extraHtml = "") {
  const o = d.overall, c = d.coach, gs = d.games, tl = d.timeline;
  const speeds = {}; for (const g of gs) speeds[g.speed] = (speeds[g.speed] || 0) + 1;
  const mainSpeed = Object.entries(speeds).sort((a, b) => b[1] - a[1])[0][0];
  const h = [];
  h.push(`<h1>Chess report: ${esc(d.username)}</h1><div class="sub">${gs.length} ${gs[0].site === "chesscom" ? "Chess.com" : "Lichess"} games analysed, ${gs[0].date.slice(0, 10)} to ${gs[gs.length - 1].date.slice(0, 10)} · mostly ${esc(mainSpeed)} · ${d.allGames.length - gs.length} more games downloaded but not analysed</div><div id="story-slot"></div><div id="style-slot"></div>`);
  const rc = c.ratingChange[mainSpeed];
  const tiles = [[`${o.score.toFixed(0)}%`, "score (wins + ½ draws)"], [f1(o.accuracy, 1, "%"), "average accuracy"], [o.blundersPg.toFixed(2), "blunders per game"], [f1(o.acpl, 0), "average centipawn loss"]];
  if (rc) tiles.push([String(rc[1]), `${mainSpeed} rating now (${rc[1] - rc[0] >= 0 ? "+" : ""}${rc[1] - rc[0]} over this period, peak ${rc[2]})`]);
  h.push(`<div class="tiles">${tiles.map(([v, l]) => `<div class="tile"><div class="v">${v}</div><div class="l">${esc(l)}</div></div>`).join("")}</div>`);
  h.push(`<div id="agents-slot">${extraHtml}</div>`);
  h.push(`<h2>The numbers in short</h2><div class="cols">`);
  h.push(`<div class="card"><h3>Fix first</h3><ul>${c.weaknesses.slice(0, 5).map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>`);
  h.push(`<div class="card"><h3>Getting better</h3><ul>${c.better.slice(0, 6).map((w) => `<li class="up">${esc(w)}</li>`).join("") || "<li>No clear improvement yet in the recent games.</li>"}</ul>`
    + (c.fixed.length ? `<h3>Mistakes you've mostly stopped making</h3><ul>${c.fixed.slice(0, 4).map((w) => `<li class="up">${esc(w)}</li>`).join("")}</ul>` : "")
    + (c.worse.length ? `<h3>Slipping</h3><ul>${c.worse.slice(0, 4).map((w) => `<li class="down">${esc(w)}</li>`).join("")}</ul>` : "")
    + `<div class="sub small">Your first ${tl.earlyGames} games compared with your latest ${tl.recentGames}.</div></div>`);
  h.push(`<div class="card"><h3>Strengths</h3><ul>${c.strengths.slice(0, 5).map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div></div>`);

  h.push(`<h2>What to work on</h2>`);
  c.recs.forEach(([, title, body, themes], i) => h.push(`<div class="card"><h3>${i + 1}. ${esc(title)}</h3><div>${esc(body)}</div>${themes.map(([t, l]) => `<a class="chip" href="https://lichess.org/training/${t}" target="_blank" rel="noopener">Puzzles: ${esc(l)}</a>`).join("")}</div>`));
  if (c.openingRecs.length) h.push(`<div class="card"><h3>Openings to study</h3><ul>${c.openingRecs.map(([op, why]) => `<li><a href="https://lichess.org/opening/${esc(op.name.replace(/ /g, "_").replace(/'/g, ""))}" target="_blank" rel="noopener">${esc(op.name)}</a> as ${op.color}: ${esc(why)} <a href="${esc(op.exampleUrl)}" target="_blank" rel="noopener">latest game</a></li>`).join("")}</ul></div>`);

  if (d.suggestions.length) {
    h.push(`<h2>New openings to try</h2><div class="sub">Picked for the openings where you score below your average.</div><div class="card"><h3>How to learn a new opening</h3><ol>${LEARN_STEPS.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>`);
    for (const s of d.suggestions) h.push(`<div class="card"><h3>${esc(s.name)} as ${s.color} <span class="sub">against the ${esc(s.againstText)}</span></h3><div>You score about ${s.yourScore.toFixed(0)}% in ${s.games} games here, against ${s.base.toFixed(0)}% overall. ${esc(s.fit)}</div><div><b>Main line</b> <span class="sub">(click the moves or use the arrows)</span></div>${linePlayer(s.line, { white: s.color === "White" })}<ul>${s.ideas.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>${s.alt ? `<div class="sub">Alternative: ${esc(s.alt)}</div>` : ""}<a class="chip" href="https://lichess.org/opening/${esc(s.page)}" target="_blank" rel="noopener">Lichess opening page</a><a class="chip" href="https://lichess.org/study" target="_blank" rel="noopener">Make a study</a></div>`);
  }

  // timeline
  h.push(`<h2>How your play changed over time</h2><div class="sub">Your games split into ${tl.periods.length} chronological blocks. Status compares your earliest games with your latest ones.</div><div class="tablewrap"><table><tr><th>What</th>${tl.periods.map((p) => `<th class="n">${esc(p.label)}</th>`).join("")}<th>Trend</th><th>Status</th></tr>`);
  const groups = [["Tactical patterns (per game)", Object.keys(tl.rows).filter((k) => k.startsWith("tag_"))], ["Errors", ["blunders", "mistakes", "err_opening", "err_middlegame", "err_endgame"]], ["Results", ["conversion", "saves", "accuracy", "score", "time_losses"]]];
  for (const [gname, keys] of groups) {
    h.push(`<tr><td colspan="${tl.periods.length + 3}" class="grp">${esc(gname)}</td></tr>`);
    for (const k of keys) { const r = tl.rows[k]; if (r.status === "rare") continue; const [lab, cls] = STATUS_CHIP[r.status];
      h.push(`<tr><td>${esc(r.label)}</td>${r.periods.map((v) => `<td class="n">${fmtMetric(k, v)}</td>`).join("")}<td>${sparkline(r.periods)}</td><td class="${cls}">${lab}</td></tr>`); }
  }
  h.push(`</table></div>`);

  // opening deep dive
  if (d.dives.length) {
    h.push(`<h2>Your main openings, move by move</h2><div class="sub">Your most-played openings with each colour: your usual line, when your first real mistake tends to come, and positions where you keep going wrong. On the boards, red is the move you kept playing and green is the better move. Click any move to see the position, or use ← → on a focused board.</div>`);
    for (const dv of d.dives) {
      h.push(`<div class="card"><h3>${esc(dv.name)} as ${dv.color} · ${dv.n} games · ${dv.score.toFixed(0)}% score</h3><div>Your most common start (${dv.mainLineN} games):</div>${linePlayer(dv.mainLine.split(" "), { white: dv.color === "White" })}`);
      if (dv.firstErrorMedian != null) h.push(`<div>Your first mistake or blunder usually comes around <b>move ${dv.firstErrorMedian.toFixed(0)}</b>; in ${dv.firstErrorBy10.toFixed(0)}% of these games it came by move 10.</div>`);
      if (dv.errorsByMove.length) { const mx = Math.max(...dv.errorsByMove.map((x) => x[1])); h.push(`<div class="sub small">Mistakes and blunders by move number</div><div class="bars">${dv.errorsByMove.map(([mv, n]) => `<div title="Move ${mv}: ${n}"><div style="height:${4 + (46 * n) / mx}px"></div><span>${mv}</span></div>`).join("")}</div>`); }
      if (dv.spots.length) {
        h.push(`<div class="boards">`);
        for (const sp of dv.spots) {
          const arrows = []; const c2 = new Chess(sp.fen);
          try { const mv = c2.move(sp.badMove); arrows.push([mv.from, mv.to, "#d03b3b"]); } catch {}
          if (sp.best) { try { const c3 = new Chess(sp.fen); const mv = c3.move(sp.best); arrows.push([mv.from, mv.to, "#15a34a"]); } catch {} }
          h.push(`<div class="board">${linePlayer(sp.line, { white: dv.color === "White", arrows })}<p>Reached ${sp.reached} times, went wrong ${sp.errors} times. <b>${esc(sp.badMove)}</b> (×${sp.badCount}, −${sp.avgDrop.toFixed(0)} win-chance points)${sp.best ? `; better is <b>${esc(sp.best)}</b>` : ""}. ${sp.examples.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">game ${i + 1}</a>`).join(" ")}</p></div>`);
        }
        h.push(`</div>`);
      } else h.push(`<div class="sub">No position in this opening where you repeatedly go wrong.</div>`);
      h.push(`</div>`);
    }
  }

  // review positions
  if (d.review.length) {
    h.push(`<h2 id="blunders">Positions from your games to review</h2><div class="sub">Each board shows the moves leading up to the blunder. Red arrow: what you played. Green arrow: the engine's move. Step back to see how the position arose.</div><div id="odds-note"></div><div class="boards">`);
    for (const [k, [g, m]] of d.review.entries()) {
      const arrows = [[m.uci.slice(0, 2), m.uci.slice(2, 4), "#d03b3b"]]; if (m.bestUci) arrows.push([m.bestUci.slice(0, 2), m.bestUci.slice(2, 4), "#15a34a"]);
      const tagtxt = (m.tags || []).map((t) => TAG_TEXT[t]).filter(Boolean).join(", ") || `${m.phase} blunder`;
      const from = Math.max(0, m.ply - 1 - 8), pre = new Chess(); for (const x of g.sans.slice(0, from)) pre.move(x);
      h.push(`<div class="board">${linePlayer(g.sans.slice(from, m.ply - 1), { white: g.white, arrows, startFen: pre.fen(), startPly: from + 1 })}<p><b>${(m.ply + 1) >> 1}${m.ply % 2 ? "." : "..."} ${esc(m.san)}</b> was a blunder (${esc(tagtxt)}). Best was <b>${esc(m.bestSan || "?")}</b>${m.replySan ? `; the opponent could answer <b>${esc(m.replySan)}</b>` : ""}. Win chance ${m.wpBefore.toFixed(0)}% → ${m.wpAfter.toFixed(0)}%. <a href="${sideUrl(g, m.ply)}" target="_blank" rel="noopener">${g.date.slice(0, 10)} vs ${esc(g.opponent)}</a></p><div class="odds" data-k="${k}"></div></div>`);
    }
    h.push(`</div>`);
  }

  // phases + patterns
  h.push(`<h2>Where you lose points</h2><div class="tablewrap"><table><tr><th>Phase</th><th class="n">Your moves</th><th class="n">Avg centipawn loss</th><th class="n">Move accuracy</th><th class="n">Mistakes + blunders</th><th class="n">Error rate now</th></tr>`);
  for (const ph of PHASES) h.push(`<tr><td>${cap(ph)}</td><td class="n">${o["moves_" + ph]}</td><td class="n">${f1(o["acpl_" + ph], 0)}</td><td class="n">${f1(o["acc_" + ph], 1, "%")}</td><td class="n">${o["errors_" + ph]}</td><td class="n">${f1(c.phaseNow[ph], 1, "%")}</td></tr>`);
  h.push(`</table></div>`);
  const tags = [...d.tagsAll.entries()].sort((a, b) => b[1] - a[1]);
  if (tags.length) h.push(`<div class="card"><h3>Tactical patterns behind your mistakes and blunders</h3><table><tr><th>Pattern</th><th class="n">Times</th><th class="n">Per game</th><th>Train it</th></tr>${tags.map(([t, n]) => `<tr><td>${esc(THEMES[t][1])}</td><td class="n">${n}</td><td class="n">${(n / o.n).toFixed(2)}</td><td><a href="https://lichess.org/training/${THEMES[t][0]}" target="_blank" rel="noopener">${esc(THEME_NAMES[THEMES[t][0]])} puzzles</a></td></tr>`).join("")}</table></div>`);

  // trends
  const mon = d.monthly.filter((m) => m.n >= 5);
  if (mon.length >= 3) {
    const labels = mon.map((m) => new Date(m.month + "-01T00:00:00Z").toLocaleString("en", { month: "short", year: "2-digit", timeZone: "UTC" }));
    const sp = Object.entries(speeds).sort((a, b) => b[1] - a[1]).map((x) => x[0]).filter((s) => mon.some((m) => m.ratingBySpeed[s])).slice(0, 3);
    h.push(`<h2>Trends by month</h2>`);
    if (sp.length) h.push(lineChart("Rating at the end of each month", labels, sp.map((s, i) => [s, `--s${i + 1}`, mon.map((m) => m.ratingBySpeed[s] ?? null)])));
    h.push(lineChart("Average accuracy (%)", labels, [["Accuracy", "--s1", mon.map((m) => m.accuracy)]]));
    h.push(lineChart("Average centipawn loss by phase", labels, PHASES.map((p, i) => [cap(p), `--s${i + 1}`, mon.map((m) => m["acpl_" + p])]), 0, "Lower is better."));
  }

  // openings table
  const minN = Math.max(3, Math.floor(o.n / 100));
  h.push(`<h2>Your openings</h2><div class="sub">Openings with at least ${minN} games. Your average score is ${o.score.toFixed(0)}%.</div>`);
  for (const color of ["White", "Black"]) {
    const rows = d.openings.filter((x) => x.color === color && x.n >= minN); if (!rows.length) continue;
    h.push(`<h3>As ${color}</h3><div class="tablewrap"><table><tr><th>Opening</th><th class="n">Games</th><th class="n">W / D / L</th><th class="n">Score</th><th class="n">Older → newer</th><th class="n">Accuracy</th><th class="n">Opening errors/game</th></tr>`);
    for (const x of rows) { const cls = x.score > o.score + 10 ? "up" : x.score < o.score - 10 ? "down" : "";
      h.push(`<tr><td>${esc(x.name)}</td><td class="n">${x.n}</td><td class="n">${x.w} / ${x.d} / ${x.l}</td><td class="n ${cls}">${x.score.toFixed(0)}%</td><td class="n">${x.oldScore != null && x.newScore != null ? `${x.oldScore.toFixed(0)}% → ${x.newScore.toFixed(0)}%` : "–"}</td><td class="n">${f1(x.acc)}</td><td class="n">${x.openErrorsPg.toFixed(2)}</td></tr>`); }
    h.push(`</table></div>`);
  }
  const nl = gs.filter((g) => g.evalSource === "lichess").length;
  h.push(`<footer>${gs.length} games analysed: ${nl} with Lichess's own computer analysis, ${gs.length - nl} with Stockfish in your browser. Moves are graded like on Lichess: a drop in win chance of 5, 10 or 15 points is an inaccuracy, mistake or blunder. "Now" values weight recent games more, so problems you've outgrown drop out of the rankings.</footer>`);
  return h.join("");
}

// Compact data for the agents
export function agentData(d) {
  const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
  const errors = [];
  for (const g of [...d.games].reverse()) for (const m of g.moves) if (m.cls === "mistake" || m.cls === "blunder")
    errors.push({ url: sideUrl(g, m.ply), date: g.date.slice(0, 10), fen: m.fen, played: m.san, best: m.bestSan || null, reply: m.replySan || null,
      tags: m.tags || [], phase: m.phase, win_pct: [r1(m.wpBefore), r1(m.wpAfter)], clock_s: m.clock, opening: g.family, tt: m.tt });
  return { errors };
}
