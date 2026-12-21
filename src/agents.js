// Multi-agent coach: three specialists and a head coach, on Cloudflare Workers AI (free daily allowance).
// The browser gathers each specialist's evidence from the analysed games and sends it to /api/coach/chat;
// the Worker runs the model and stops at a daily cap so it never goes past the free allowance.
import { THEMES, fmtLine, LEARN_STEPS } from "./analysis.js";
import { agentData, esc, linePlayer } from "./report.js";

const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const round = (o) => JSON.parse(JSON.stringify(o, (k, v) => (typeof v === "number" && !Number.isInteger(v) ? Math.round(v * 10) / 10 : v)));

const COMMON = `You are part of a team of chess coaches analysing one Lichess player's games. A data layer has already
analysed every game with an engine: each of the player's moves is graded by the drop in win percentage
(5 = inaccuracy, 10 = mistake, 15 = blunder), games are split into opening, middlegame and endgame, and every
mistake and blunder has been checked for tactical patterns. The evidence for your area is given below as JSON. Base every claim on numbers or games you looked at, and include game links as evidence. Think in time:
the games span a long period and old mistakes may have disappeared. Read the timeline first. Judge every weakness
by how often it happens in recent games, not by all-time totals; report problems that have faded as improvements,
and point out problems that are new or getting worse. Write for the player, in plain words, with concrete
recommendations (puzzle themes, lines, habits). Valid Lichess puzzle theme keys include: hangingPiece, fork, pin,
skewer, discoveredAttack, mateIn1, mateIn2, backRankMate, defensiveMove, quietMove, advantage, crushing, opening,
middlegame, endgame, rookEndgame, pawnEndgame, queenEndgame, kingsideAttack, sacrifice, deflection, zugzwang.`;

export const SPECIALISTS = {
  openings: ["Openings specialist", `Your area is the opening. Start with the opening deep-dive: for the openings the player uses most, say exactly where in them the mistakes happen (move numbers and recurring positions, with the better move), and check how results in each opening changed over time. Find which openings score well and badly relative to the player's average and why. Then suggest up to three new openings or lines worth learning (the candidate suggestions are a starting point), chosen for where the player scores badly and for their style, each with the main line, key ideas and a concrete way to learn it. Don't replace openings that score well.`],
  tactics: ["Tactics specialist", `Your area is tactics and blunders. Find the recurring patterns behind the player's mistakes and blunders (hanging pieces, forks, pins, missed mates, untagged calculation errors), when they happen (phase, clock, kind of position) and whether they are becoming more or less frequent. Use the positions and best moves given. Recommend puzzle themes and a pre-move checking habit that targets the actual pattern.`],
  endgame_clock: ["Endgame and clock specialist", `Your area is endgames, converting winning positions, defending bad ones, and clock management. Look at endgame errors, games thrown from winning positions and games saved, and how the player spends their time. Say which endgame types to study and which clock habits to change, with evidence.`],
};
const COACH = `You are the head coach. Three specialists (openings, tactics, endgame and clock) analysed the same player's games. Merge their reports into one coaching report: pick the three to five priorities that would gain the most rating points, weighted toward recent games so problems the player has outgrown don't take a slot; resolve overlaps; keep the evidence and links; list what is getting better and the player's strengths; say where in the most-played openings the mistakes happen; fill new_openings with up to three openings worth learning and how to learn each (main_line in standard algebraic notation from the starting position, like 1.e4 c5 2.d4 cxd4 3.c3, because the page turns it into a clickable board); and write a seven-day training plan mixing puzzles, opening study, review of the player's own games, and play. Be direct and specific.`;

function makeData(d) {
  const extra = agentData(d);
  const T = {};
  const t = (name, description, properties, run) => { T[name] = (a = {}) => round(run(a)); };
  [
    t("get_summary", "Headline statistics: score, accuracy, centipawn loss and errors per phase, conversion and save rates, time-trouble share, tactical pattern counts.", {},
      () => ({ player: d.username, games: d.games.length, period: [d.games[0].date.slice(0, 10), d.games.at(-1).date.slice(0, 10)], overall: d.overall, tactical_patterns: Object.fromEntries(d.tagsAll), endgame_error_types: Object.fromEntries(d.egKinds) })),
    t("get_timeline", "How each problem changed over time: value per chronological block, early vs recent value, recency-weighted current value, and a status (fixed, improving, steady, worsening, new, rare). Use before calling anything a current weakness.", {},
      () => ({ blocks: d.timeline.periods, metrics: Object.values(d.timeline.rows).map((r) => ({ metric: r.label, per_block: r.periods, early: r.then, recent: r.recent, current_weighted: r.now, status: r.status })) })),
    t("get_monthly_trends", "Month-by-month: games, score, accuracy, blunders per game, centipawn loss per phase, ratings.", {},
      () => d.monthly.map((m) => ({ month: m.month, games: m.n, score: m.score, accuracy: m.accuracy, blunders_pg: m.blundersPg, acpl_opening: m.acpl_opening, acpl_middlegame: m.acpl_middlegame, acpl_endgame: m.acpl_endgame, rating: m.ratingBySpeed }))),
    t("get_openings", "Opening families with games, W/D/L, score, recency-weighted score, older vs newer score, accuracy, opening errors per game.", { color: { type: "string", description: "White, Black, or empty" }, min_games: { type: "integer" } },
      ({ color = "", min_games = 3 }) => d.openings.filter((o) => o.n >= min_games && (!color || o.color.toLowerCase() === color.toLowerCase())).slice(0, 40)),
    t("get_opening_dive", "Most-played openings in depth: usual line, move of the first mistake, mistakes by move number, recurring problem positions with the better move and example games.", { name: { type: "string" }, color: { type: "string" } },
      ({ name = "", color = "" }) => d.dives.filter((x) => (!name || x.name === name) && (!color || x.color.toLowerCase() === color.toLowerCase()))
        .map((x) => ({ ...x, mainLine: fmtLine(x.mainLine.split(" ")), spots: x.spots.map((s) => ({ ...s, line: fmtLine(s.line) })) }))),
    t("get_opening_suggestions", "Candidate new openings for the defences or systems where the player scores below average, with main line, ideas and a learning plan. Confirm or replace them with your own judgement.", {},
      () => ({ learning_steps: LEARN_STEPS, candidates: d.suggestions })),
    t("get_errors", "The player's mistakes and blunders (newest first) with FEN, move played, best move, opponent's refutation, tags, phase, win% before/after, clock, link.",
      { phase: { type: "string" }, pattern: { type: "string", description: `one of ${Object.keys(THEMES).join(", ")}, "untagged", or empty` }, time_trouble: { type: "string", description: "yes, no, or empty" }, recent_only: { type: "boolean" }, limit: { type: "integer" } },
      ({ phase = "", pattern = "", time_trouble = "", recent_only = false, limit = 25 }) => {
        let rows = extra.errors;
        if (recent_only) { const cut = d.games.at(-d.timeline.recentGames).date.slice(0, 10); rows = rows.filter((r) => r.date >= cut); }
        rows = rows.filter((r) => (!phase || r.phase === phase) && (!pattern || (pattern === "untagged" ? !r.tags.length : r.tags.includes(pattern))) && (!time_trouble || (time_trouble === "yes") === !!r.tt));
        return rows.slice(0, Math.min(limit, 40));
      }),
    t("get_conversion_games", "Games where the player was clearly winning but didn't win (thrown) or clearly lost but drew or won (saved), with the turning point.", { kind: { type: "string", enum: ["thrown", "saved"] }, limit: { type: "integer" } },
      ({ kind = "thrown", limit = 12 }) => {
        const out = [];
        for (const g of [...d.games].reverse()) {
          if (kind === "thrown" ? !(g.wasWinning && g.score < 1) : !(g.wasLosing && g.score >= 0.5)) continue;
          const ms = g.moves, peak = ms.reduce((a, b) => (kind === "thrown" ? (b.wpBefore > a.wpBefore ? b : a) : (b.wpBefore < a.wpBefore ? b : a)));
          const turn = ms.filter((m) => m.ply >= peak.ply).reduce((a, b) => (b.drop > a.drop ? b : a), peak);
          out.push({ url: `https://lichess.org/${g.id}/${g.white ? "white" : "black"}#${turn.ply}`, date: g.date.slice(0, 10), result: g.score, status: g.status, peak_win_pct: r1(peak.wpBefore), peak_phase: peak.phase, turning_move: turn.san, turning_phase: turn.phase, turning_drop: r1(turn.drop), tags: turn.tags || [], clock_s: turn.clock, base_s: g.base, inc_s: g.inc });
          if (out.length >= limit) break;
        }
        return out;
      }),
    t("get_clock_profile", "Clock use: share of starting time left at moves 10/20/30/40, error rate in and out of time trouble, losses and wins on time by time control.", {},
      () => {
        const b = { 10: [], 20: [], 30: [], 40: [] }, tt = [0, 0, 0, 0], tc = {};
        for (const g of d.games) {
          const k = `${g.base / 60}+${g.inc}`; tc[k] ??= { games: 0, lost_on_time: 0, won_on_time: 0 }; tc[k].games++; if (g.lostOnTime) tc[k].lost_on_time++; if (g.wonOnTime) tc[k].won_on_time++;
          for (const m of g.moves) { if (m.clock == null || !g.base) continue; const mv = (m.ply + 1) >> 1; if (b[mv]) b[mv].push(m.clock / g.base);
            const e = m.cls === "mistake" || m.cls === "blunder"; if (m.tt) { tt[0]++; tt[1] += e; } else { tt[2]++; tt[3] += e; } }
        }
        const avg = (xs) => (xs.length ? (100 * xs.reduce((a, c) => a + c, 0)) / xs.length : null);
        return { share_of_clock_left_at_move: Object.fromEntries(Object.entries(b).map(([k, v]) => [k, avg(v)])), error_rate_in_time_trouble_pct: tt[0] ? (100 * tt[1]) / tt[0] : null, error_rate_otherwise_pct: tt[2] ? (100 * tt[3]) / tt[2] : null, by_time_control: tc };
      }),
  ];
  return T;
}


// Which evidence each specialist gets.
const PACKS = {
  openings: (T) => ({ timeline: T.get_timeline(), openings_white: T.get_openings({ color: "White", min_games: 3 }), openings_black: T.get_openings({ color: "Black", min_games: 3 }), opening_deep_dive: T.get_opening_dive(), opening_suggestions: T.get_opening_suggestions(), opening_errors: T.get_errors({ phase: "opening", limit: 12 }) }),
  tactics: (T) => ({ timeline: T.get_timeline(), recent_errors: T.get_errors({ recent_only: true, limit: 18 }), older_errors_sample: T.get_errors({ limit: 40 }).slice(-8), monthly: T.get_monthly_trends().slice(-12) }),
  endgame_clock: (T) => ({ timeline: T.get_timeline(), endgame_errors: T.get_errors({ phase: "endgame", limit: 12 }), thrown_games: T.get_conversion_games({ kind: "thrown", limit: 10 }), saved_games: T.get_conversion_games({ kind: "saved", limit: 6 }), clock: T.get_clock_profile(), time_trouble_errors: T.get_errors({ time_trouble: "yes", limit: 8 }) }),
};

const SPECIALIST_SHAPE = `{"area": string, "summary": string, "weaknesses": [FINDING], "improvements": [FINDING]}
where FINDING is {"title": string, "evidence": string, "severity": "high"|"medium"|"low", "trend": "improving"|"worsening"|"stable"|"unknown", "recommendation": string, "puzzle_themes": [string], "example_links": [string]}.
Give 2 to 5 weaknesses and 1 to 4 improvements.`;
const COACH_SHAPE = `{"headline": string, "overview": string,
 "priorities": [{"title": string, "why": string, "what_to_do": string, "puzzle_themes": [string], "example_links": [string]}],
 "getting_better": [string], "strengths": [string], "opening_plan": [string],
 "new_openings": [{"name": string, "color": "White"|"Black", "replaces": string, "why": string, "main_line": string, "how_to_learn": [string]}],
 "weekly_plan": [string]}`;
const JSON_RULE = (shape) => `\n\nAnswer with one JSON object and nothing else (no markdown fences), in exactly this shape:\n${shape}`;

export class QuotaError extends Error {}

export async function chat(system, user, maxTokens) {
  const res = await fetch("/api/coach/chat", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "system", content: system }, { role: "user", content: user }], max_tokens: maxTokens }) });
  const j = await res.json().catch(() => ({}));
  if (res.status === 429) throw new QuotaError(j.error || "Today's free AI allowance is used up.");
  if (!res.ok) throw new Error(j.error || `Coach server answered ${res.status}`);
  return j;
}

function extractJson(text) {
  const t = String(text || "").replace(/^```(?:json)?\s*|\s*```$/g, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("no JSON in the answer");
  return JSON.parse(t.slice(a, b + 1));
}

async function ask(system, user, maxTokens, name, onQuota) {
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await chat(system, attempt ? user + "\n\nYour previous answer was not valid JSON. Reply with the JSON object only." : user, maxTokens);
    onQuota?.(r.quota);
    try { return extractJson(r.text); } catch (e) { last = e; }
  }
  throw new Error(`${name}: ${last.message}`);
}

const arr = (x) => (Array.isArray(x) ? x : x ? [x] : []);
const fixFinding = (f) => ({ title: String(f?.title || ""), evidence: String(f?.evidence || ""), severity: f?.severity || "medium", trend: f?.trend || "unknown", recommendation: String(f?.recommendation || ""), puzzle_themes: arr(f?.puzzle_themes), example_links: arr(f?.example_links) });

export async function getQuota() {
  const r = await fetch("/api/coach/quota"); if (!r.ok) throw new Error("quota " + r.status); return r.json();
}

export async function runAgents(d, { onStatus, onQuota }) {
  const T = makeData(d);
  const summary = JSON.stringify(T.get_summary());
  const reports = {};
  let quotaHit = null;
  await Promise.all(Object.entries(SPECIALISTS).map(async ([k, [name, brief]]) => {
    onStatus?.(k, "working");
    try {
      const pack = JSON.stringify(PACKS[k](T));
      const r = await ask(`${COMMON}\n\nYou are the ${name}. ${brief}${JSON_RULE(SPECIALIST_SHAPE)}`, `Headline numbers:\n${summary}\n\nEvidence for your area:\n${pack}`, 4000, name, onQuota);
      reports[k] = { area: r.area || name, summary: String(r.summary || ""), weaknesses: arr(r.weaknesses).map(fixFinding), improvements: arr(r.improvements).map(fixFinding) };
      onStatus?.(k, "done");
    } catch (e) { if (e instanceof QuotaError) quotaHit = e; onStatus?.(k, "failed: " + (e.message || e)); }
  }));
  if (!Object.keys(reports).length) throw quotaHit || new Error("All specialists failed.");
  onStatus?.("coach", "working");
  const body = Object.entries(reports).map(([k, r]) => `## ${SPECIALISTS[k][0]}\n${JSON.stringify(r)}`).join("\n\n");
  const c = await ask(`${COMMON}\n\n${COACH}${JSON_RULE(COACH_SHAPE)}`, `Headline numbers:\n${summary}\n\nSpecialist reports:\n${body}`, 5000, "Head coach", onQuota);
  const coach = { headline: String(c.headline || "Coach's report"), overview: String(c.overview || ""),
    priorities: arr(c.priorities).map((p) => ({ title: String(p?.title || ""), why: String(p?.why || ""), what_to_do: String(p?.what_to_do || ""), puzzle_themes: arr(p?.puzzle_themes), example_links: arr(p?.example_links) })),
    getting_better: arr(c.getting_better), strengths: arr(c.strengths), opening_plan: arr(c.opening_plan),
    new_openings: arr(c.new_openings).map((n) => ({ name: String(n?.name || ""), color: n?.color === "Black" ? "Black" : "White", replaces: String(n?.replaces || ""), why: String(n?.why || ""), main_line: String(n?.main_line || ""), how_to_learn: arr(n?.how_to_learn) })),
    weekly_plan: arr(c.weekly_plan) };
  onStatus?.("coach", "done");
  return { coach, reports };
}

const links = (us) => (us || []).filter((u) => String(u).startsWith("https://lichess.org/")).slice(0, 4).map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">game ${i + 1}</a>`).join(" ");
const themes = (ts) => (ts || []).filter((t) => /^[A-Za-z0-9]+$/.test(t)).slice(0, 4).map((t) => `<a class="chip" href="https://lichess.org/training/${t}" target="_blank" rel="noopener">Puzzles: ${esc(t)}</a>`).join("");
export function agentsHtml({ coach, reports }) {
  const h = [`<h2>Coach's report</h2><div class="card"><h3>${esc(coach.headline)}</h3><div>${esc(coach.overview)}</div></div>`];
  coach.priorities.forEach((p, i) => h.push(`<div class="card"><h3>${i + 1}. ${esc(p.title)}</h3><div>${esc(p.why)}</div><div><b>What to do:</b> ${esc(p.what_to_do)}</div><div>${links(p.example_links)}</div>${themes(p.puzzle_themes)}</div>`));
  h.push(`<div class="cols"><div class="card"><h3>Getting better</h3><ul>${coach.getting_better.map((x) => `<li class="up">${esc(x)}</li>`).join("")}</ul></div><div class="card"><h3>Strengths</h3><ul>${coach.strengths.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div><div class="card"><h3>Openings</h3><ul>${coach.opening_plan.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div></div>`);
  if (coach.new_openings?.length) h.push(`<div class="card"><h3>New openings to learn</h3>${coach.new_openings.map((n) => `<div class="no"><b>${esc(n.name)}</b> as ${esc(n.color)} (for ${esc(n.replaces)}): ${esc(n.why)}${linePlayer(n.main_line, { white: n.color === "White" })}<ol>${n.how_to_learn.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>`).join("")}</div>`);
  h.push(`<div class="card"><h3>This week</h3><ol>${coach.weekly_plan.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div><details><summary>Specialists' full reports</summary>`);
  for (const [k, r] of Object.entries(reports)) {
    h.push(`<div class="card"><h3>${esc(SPECIALISTS[k][0])}</h3><div>${esc(r.summary)}</div>`);
    for (const [lab, items] of [["Weaknesses", r.weaknesses], ["Improvements and strengths", r.improvements]]) if (items?.length)
      h.push(`<h3>${lab}</h3><ul>${items.map((f) => `<li><b>${esc(f.title)}</b> (${esc(f.severity)}, ${esc(f.trend)}): ${esc(f.evidence)} <i>${esc(f.recommendation)}</i> ${links(f.example_links)}</li>`).join("")}</ul>`);
    h.push(`</div>`);
  }
  h.push(`</details>`);
  return h.join("");
}
