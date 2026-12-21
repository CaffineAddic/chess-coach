// Playing-style match: measures five style traits from the player's games and finds the closest
// famous player among hand-written profiles. Runs entirely in the browser (no AI needed).
import { esc } from "./report.js";

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const scale = (x, lo, hi) => (x == null || Number.isNaN(x) ? null : clamp01((x - lo) / (hi - lo)));
const avg = (xs) => { const v = xs.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const share = (n, d) => (d ? n / d : null);

// Material balance from White's side for a FEN.
function material(fen) {
  let s = 0;
  for (const ch of fen.split(" ")[0]) { const v = VAL[ch.toLowerCase()]; if (v != null) s += ch === ch.toUpperCase() ? v : -v; }
  return s;
}
const fenAt = (g, i) => (i < g.fens.length ? g.fens[i] : g.finalFen);
const hasQueens = (fen) => { const b = fen.split(" ")[0]; return b.includes("q") || b.includes("Q"); };

export const TRAITS = [
  ["attack", "Attack", "checks and captures, opposite-side castling, pawn storms at the enemy king"],
  ["sacrifice", "Sacrifices", "gambits and sound material sacrifices"],
  ["open", "Open positions", "1.e4 and sharp replies (…e5, …c5, King's Indian) rather than closed or solid set-ups"],
  ["endgame", "Endgame play", "long games, early queen trades, games that reach an endgame"],
  ["solid", "Solidity", "draws, saved bad positions, few blunders"],
];

// Hand-written profiles (0–1 on each trait), from how these players are usually described.
export const PLAYERS = [
  { name: "Mikhail Tal", t: [0.95, 1.0, 0.9, 0.3, 0.15], blurb: "the Magician from Riga, who sacrificed material for the initiative and dared opponents to calculate it all" },
  { name: "Paul Morphy", t: [0.9, 0.8, 1.0, 0.3, 0.25], blurb: "fast development, open lines and attacks before the opponent has castled" },
  { name: "Alexander Alekhine", t: [0.85, 0.7, 0.6, 0.5, 0.3], blurb: "deep combinations prepared by dynamic, unbalanced positions" },
  { name: "Alexei Shirov", t: [0.9, 0.9, 0.75, 0.35, 0.15], blurb: "fire on the board: gambits, sharp Sicilians and wild complications" },
  { name: "Garry Kasparov", t: [0.9, 0.65, 0.8, 0.5, 0.4], blurb: "relentless initiative backed by deep opening preparation" },
  { name: "Hikaru Nakamura", t: [0.8, 0.5, 0.6, 0.5, 0.4], blurb: "fast, aggressive, practical play that loves complications" },
  { name: "Bobby Fischer", t: [0.6, 0.3, 0.95, 0.75, 0.5], blurb: "1.e4, open games, crystal-clear plans and clean technique" },
  { name: "Viswanathan Anand", t: [0.65, 0.4, 0.7, 0.5, 0.5], blurb: "quick, universal play with a sharp tactical eye" },
  { name: "Boris Spassky", t: [0.6, 0.45, 0.65, 0.5, 0.55], blurb: "a universal player, as happy attacking as defending" },
  { name: "Mikhail Botvinnik", t: [0.45, 0.25, 0.35, 0.65, 0.7], blurb: "scientific, strategic chess and deep opening work" },
  { name: "José Raúl Capablanca", t: [0.3, 0.15, 0.5, 1.0, 0.7], blurb: "simple, natural moves and effortless endgames" },
  { name: "Akiba Rubinstein", t: [0.3, 0.15, 0.3, 0.95, 0.65], blurb: "pure positional play and the best rook endgames of his era" },
  { name: "Anatoly Karpov", t: [0.3, 0.1, 0.55, 0.85, 0.85], blurb: "slow strangulation: take away every active idea, then win slowly" },
  { name: "Tigran Petrosian", t: [0.15, 0.2, 0.2, 0.6, 1.0], blurb: "Iron Tigran, who prevented danger before it existed" },
  { name: "Vladimir Kramnik", t: [0.3, 0.1, 0.25, 0.75, 0.95], blurb: "rock-solid openings like the Berlin and patient pressure" },
  { name: "Magnus Carlsen", t: [0.4, 0.2, 0.5, 1.0, 0.8], blurb: "grinding out small edges for hours and winning endgames others would draw" },
];

// Raw style statistics from the analysed games (only the player's own moves count).
export function styleStats(games) {
  let myMoves = 0, tactical = 0, sacs = 0, gambits = 0, oppCastle = 0, storms = 0, queenTrades = 0, reachedEnd = 0, plies = 0;
  let wE4 = 0, wN = 0, bSharpE4 = 0, bE4 = 0, bSharpD4 = 0, bD4 = 0, draws = 0, losing = 0, saved = 0, blunders = 0;
  for (const g of games) {
    const me = g.white ? 0 : 1;
    plies += g.sans.length;
    if (/gambit/i.test(g.opening) && !/declined|countergambit/i.test(g.opening)) gambits++;
    if (g.score === 0.5) draws++;
    if (g.wasLosing) { losing++; if (g.score >= 0.5) saved++; }
    if (g.moves.some((m) => m.phase === "endgame")) reachedEnd++;
    let qOff = null; for (let i = 1; i <= Math.min(40, g.sans.length); i++) if (!hasQueens(fenAt(g, i))) { qOff = i; break; }
    if (qOff != null) queenTrades++;
    // castling sides
    const side = [null, null];
    g.sans.forEach((s, i) => { if (side[i % 2] == null && s.startsWith("O-O")) side[i % 2] = s.startsWith("O-O-O") ? "q" : "k"; });
    if (side[0] && side[1] && side[0] !== side[1]) oppCastle++;
    // first moves
    if (g.white) { wN++; if (g.sans[0] === "e4") wE4++; }
    else if (g.sans[0] === "e4") { bE4++; if (["e5", "c5"].includes(g.sans[1])) bSharpE4++; }
    else if (g.sans[0] === "d4") { bD4++; if (g.sans[1] === "Nf6" && g.sans.slice(1, 8).filter((s, k) => k % 2 === 0).some((s) => s === "g6" || s === "c5" || s === "e5")) bSharpD4++; }
    // pawn storms: my f/g/h (or a/b/c) pawn pushes toward the enemy king between plies 10 and 60
    const oppSide = side[1 - me];
    const files = oppSide === "q" ? "abc" : "fgh";
    for (const m of g.moves) {
      myMoves++;
      if (/[x+#]/.test(m.san)) tactical++;
      if (m.cls === "blunder") blunders++;
      if (m.ply > 10 && m.ply < 60 && oppSide && /^[a-h]\d/.test(m.san) && files.includes(m.san[0])) {
        const rank = +m.san.match(/\d/)[0]; if (g.white ? rank >= 4 : rank <= 5) storms++;
      }
      // sound sacrifice: material down by 2+ after the opponent's reply, yet the move kept the win chance (drop < 5)
      const i = m.ply - 1, sgn = g.white ? 1 : -1;
      if (m.drop < 5 && i + 2 <= g.sans.length && m.phase !== "endgame") {
        const before = sgn * material(fenAt(g, i)), after = sgn * material(fenAt(g, i + 2)), later = sgn * material(fenAt(g, Math.min(i + 6, g.sans.length)));
        if (before - after >= 2 && before - later >= 2) sacs++;
      }
    }
  }
  const n = games.length;
  return {
    games: n, tacticalShare: share(tactical, myMoves), sacsPerGame: share(sacs, n), gambitShare: share(gambits, n),
    oppCastleShare: share(oppCastle, n), stormsPerGame: share(storms, n), e4Share: share(wE4, wN),
    sharpVsE4: share(bSharpE4, bE4), sharpVsD4: share(bSharpD4, bD4), earlyQueenTrade: share(queenTrades, n),
    endgameShare: share(reachedEnd, n), avgPlies: share(plies, n), drawShare: share(draws, n),
    saveRate: losing >= 5 ? saved / losing : null, blundersPerGame: share(blunders, n),
  };
}

export function styleTraits(s) {
  return [
    avg([scale(s.tacticalShare, 0.24, 0.4), scale(s.oppCastleShare, 0, 0.3), scale(s.stormsPerGame, 0, 2.5)]),
    avg([scale(s.sacsPerGame, 0, 0.6), scale(s.gambitShare, 0, 0.3)]),
    avg([scale(s.e4Share, 0, 1), scale(s.sharpVsE4, 0.2, 1), scale(s.sharpVsD4, 0, 0.8)]),
    avg([scale(s.endgameShare, 0.2, 0.8), scale(s.avgPlies, 55, 110), scale(s.earlyQueenTrade, 0.05, 0.35)]),
    avg([scale(s.drawShare, 0, 0.12), scale(s.saveRate, 0.1, 0.45), s.blundersPerGame == null ? null : 1 - scale(s.blundersPerGame, 0.3, 2)]),
  ].map((x) => (x == null ? 0.5 : x));
}

export function matchStyle(games) {
  const stats = styleStats(games), traits = styleTraits(stats);
  // Blend closeness (distance) with direction (cosine of both profiles measured from the middle),
  // so a player's most distinctive traits decide the match rather than average ones.
  const c = traits.map((x) => x - 0.5), cn = Math.hypot(...c) || 1e-9;
  const ranked = PLAYERS.map((p) => {
    const d = Math.sqrt(p.t.reduce((a, v, i) => a + (v - traits[i]) ** 2, 0) / p.t.length);
    const pc = p.t.map((x) => x - 0.5), cos = pc.reduce((a, v, i) => a + v * c[i], 0) / ((Math.hypot(...pc) || 1e-9) * cn);
    return { ...p, similarity: Math.round(100 * (0.5 * (1 - d) + 0.5 * (cos + 1) / 2)) };
  }).sort((a, b) => b.similarity - a.similarity);
  return { stats, traits, ranked };
}

function bar(label, me, them, themName) {
  const pc = (x) => Math.round(x * 100);
  return `<div style="margin:6px 0"><div class="small" style="display:flex;justify-content:space-between"><span>${esc(label)}</span><span class="sub">you ${pc(me)} · ${esc(themName.split(" ").at(-1))} ${pc(them)}</span></div>`
    + `<div style="position:relative;height:10px;background:var(--grid);border-radius:5px"><div style="width:${pc(me)}%;height:100%;background:var(--s1);border-radius:5px"></div>`
    + `<div title="${esc(themName)}" style="position:absolute;top:-3px;left:calc(${pc(them)}% - 2px);width:4px;height:16px;background:var(--s2);border-radius:2px"></div></div></div>`;
}

export function styleHtml(m, { withButton = false, explanation = "" } = {}) {
  const [top, second] = m.ranked;
  const why = (p) => TRAITS.map(([, lab], i) => [lab, m.traits[i] - p.t[i]]).filter(([, d]) => Math.abs(d) < 0.15).map(([l]) => l.toLowerCase());
  const close = why(top);
  return `<h2>Your playing style</h2><div class="card"><h3>You play most like ${esc(top.name)} <span class="sub">(${top.similarity}% match)</span></h3>`
    + `<div>${esc(top.name.split(" ").at(-1))}: ${esc(top.blurb)}.${close.length ? ` You match closely on ${esc(close.join(", "))}.` : ""} Runner-up: <b>${esc(second.name)}</b> (${second.similarity}%), ${esc(second.blurb)}.</div>`
    + `<div style="margin-top:10px">${TRAITS.map(([, lab], i) => bar(lab, m.traits[i], top.t[i], top.name)).join("")}</div>`
    + `<div class="legend" style="margin:6px 0 0"><span style="background:var(--s1)"></span>you<span style="background:var(--s2)"></span>${esc(top.name)}</div>`
    + `<details><summary>How this is measured</summary><ul>${TRAITS.map(([, lab, how]) => `<li><b>${esc(lab)}</b>: ${esc(how)}.</li>`).join("")}</ul><div class="small sub">Each trait is scored 0–100 from your games and compared with hand-written profiles of ${PLAYERS.length} famous players. Other close matches: ${m.ranked.slice(2, 5).map((p) => `${esc(p.name)} (${p.similarity}%)`).join(", ")}.</div></details>`
    + `<div id="style-ai">${explanation ? `<div style="margin-top:10px">${explanation}</div>` : ""}</div>`
    + (withButton ? `<div style="margin-top:10px"><button id="style-explain" class="ghost" type="button">Explain my match with AI</button> <span class="small sub">One short AI call, under 1% of the site's daily allowance.</span></div>` : "")
    + `</div>`;
}

// Short AI explanation (one small call).
export function stylePrompt(m) {
  const [top, second] = m.ranked;
  const traits = Object.fromEntries(TRAITS.map(([k], i) => [k, Math.round(m.traits[i] * 100)]));
  const stats = JSON.parse(JSON.stringify(m.stats, (k, v) => (typeof v === "number" && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v)));
  return [
    { role: "system", content: "You are a friendly chess coach. In 120 words or fewer, explain to a club player why their games resemble the named famous player's style, citing two or three of their numbers, and give two concrete tips: one way to lean into that style, and one way to fix the weakest trait compared with that player. Trait scores are points on a 0-100 scale (not percentages), where 50 is middling; only compare numbers that are actually given. Do not name specific games, tournaments or years. Plain text, no markdown, no headings." },
    { role: "user", content: `Closest match: ${top.name} (${top.similarity}%). Runner-up: ${second.name} (${second.similarity}%).\nTrait scores 0-100: ${JSON.stringify(traits)}\n${top.name}'s profile: ${JSON.stringify(Object.fromEntries(TRAITS.map(([k], i) => [k, Math.round(top.t[i] * 100)])))}\nRaw stats: ${JSON.stringify(stats)}` },
  ];
}
