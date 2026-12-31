import { normaliseGame, buildReport } from "./analysis.js";
import { analyseWithStockfish, evaluatePosition } from "./engine.js";
import { renderReport, esc } from "./report.js";
import { hydratePlayers } from "./player.js";
import { runAgents, agentsHtml, SPECIALISTS, getQuota, QuotaError, chat } from "./agents.js";
import { matchStyle, stylePrompt } from "./style.js";
import { legendHtml, bindChart, fitBig } from "./look.js";
import { buildFacts } from "./facts.js";
import { buildSlides, ringsHtml, bindStories, lookCss } from "./stories.js";
import { emit } from "./events.js";
import { initHero } from "./hero.js";
import { fetchChessComGames } from "./chesscom.js";
import { enhanceReport } from "./fx.js";
import { installFischer } from "./fischer.js";
import { showOdds } from "./odds.js";

const $ = (id) => document.getElementById(id);
let report = null, agentHtml = "", style = null;

function status(html) { $("status").innerHTML = html; }

async function fetchLichessGames(user, max, perfs, onCount) {
  const q = new URLSearchParams({ max, evals: "true", clocks: "true", opening: "true", accuracy: "true", division: "true", moves: "true", pgnInJson: "false" });
  if (perfs.length) q.set("perfType", perfs.join(","));
  const res = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?${q}`, { headers: { Accept: "application/x-ndjson" } });
  if (res.status === 404) throw new Error(`No Lichess user called "${user}".`);
  if (res.status === 429) throw new Error("Lichess is rate-limiting requests. Wait a minute and try again.");
  if (!res.ok) throw new Error(`Lichess answered ${res.status}.`);
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = "", out = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) { out.push(JSON.parse(line)); onCount(out.length); } }
  }
  if (buf.trim()) out.push(JSON.parse(buf));
  return out;
}

async function analyse(e) {
  e.preventDefault();
  const user = $("user").value.trim();
  const src = source(), site = src === "chesscom" ? "Chess.com" : "Lichess";
  if (!/^[A-Za-z0-9_-]{2,30}$/.test(user)) { status(`<span class="down">That doesn't look like a ${site} username.</span>`); return; }
  const max = Math.min(1000, Math.max(20, +$("max").value || 300));
  const perfs = [...document.querySelectorAll("[name=perf]:checked")].map((x) => x.value);
  const sfGames = Math.min(300, Math.max(0, +$("sf").value || 0));
  $("go").disabled = true; $("report").innerHTML = ""; delete $("report").dataset.fx; $("report").classList.remove("fx-ready"); $("showcase").hidden = true; $("agents-box").hidden = true; agentHtml = "";
  history.replaceState(null, "", `?u=${encodeURIComponent(user)}${src === "chesscom" ? "&src=chesscom" : ""}`);
  try {
    status(`Downloading ${site} games for <b>${esc(user)}</b>…`);
    const fetcher = src === "chesscom" ? fetchChessComGames : fetchLichessGames;
    const raw = await fetcher(user, max, perfs, (n) => status(`Downloading ${site} games for <b>${esc(user)}</b>… ${n}`));
    const games = raw.map((j) => normaliseGame(j, user)).filter(Boolean);
    if (!games.length) throw new Error("No standard games found for that user and these time controls.");
    const todo = games.filter((g) => !g.evals).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, sfGames);
    const withLichess = games.filter((g) => g.evals).length;
    if (todo.length) {
      const workers = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
      const t0 = Date.now();
      await analyseWithStockfish(todo, { depth: 10, workers, onProgress: (n, t) => {
        const eta = n ? Math.round(((Date.now() - t0) / n) * (t - n) / 1000) : null;
        const done = withLichess ? `, ${withLichess} already analysed by Lichess` : "";
        status(`${games.length} games downloaded${done}. Running Stockfish in your browser on ${t}${withLichess ? " more" : ""}: ${n}/${t}${eta != null ? ` (about ${fmtDur(eta)} left)` : ""}`);
      } });
    }
    const analysed = games.filter((g) => g.evals);
    if (analysed.length < 5) throw new Error(`Only ${analysed.length} games have engine analysis. Raise "Stockfish games" and try again.`);
    status(`Building the report from ${analysed.length} games…`);
    await new Promise((r) => setTimeout(r, 20));
    report = buildReport(games, user);
    $("report").innerHTML = renderReport(report);
    hydratePlayers($("report"));
    try { style = matchStyle(games); showLegend(games, user); $("style-explain")?.addEventListener("click", explainStyle); }
    catch (err) { console.error("style match failed", err); }
    enhanceReport($("report"));
    emit("report");
    showOdds($("report"), report).catch((err) => console.error("blunder odds failed", err));   // extra; the report stands without it
    status(`Done: ${analysed.length} games analysed (${withLichess ? `${withLichess} by Lichess, ` : ""}${todo.length} by Stockfish in your browser).`);
    $("agents-box").hidden = false;
    refreshQuota();
    $("download").hidden = false;
  } catch (err) {
    console.error(err);
    status(`<span class="down">${esc(err.message || err)}</span>`);
  } finally { $("go").disabled = false; }
}

function resetTime() {
  const t = new Date(); t.setUTCHours(24, 0, 0, 0);
  return t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
function showQuota(q) {
  if (!q) return;
  const el = $("quota"), runs = q.runs_left;
  if (q.provider && q.provider !== "workers-ai") {
    const sub = $("agents-model"); if (sub) sub.textContent = `Runs on ${q.model || q.provider}.`;
  }
  if (q.unlimited) { el.className = "small sub"; el.textContent = ""; return; }
  if (q.remaining < q.run_cost * 0.4) {
    el.className = "small warn";
    el.innerHTML = `<b>Today's free AI allowance is used up.</b> The report above still works; the coaches are available again after ${resetTime()} your time.`;
    $("ask").disabled = true;
  } else if (runs <= 1) {
    el.className = "small warn";
    el.innerHTML = `<b>The free AI allowance is almost used up for today:</b> enough for ${runs ? "about one more coach run" : "part of a coach run at most"}. It resets at ${resetTime()} your time.`;
  } else {
    el.className = "small sub";
    el.textContent = `Free AI allowance today: about ${runs} coach runs left (resets at ${resetTime()} your time).`;
  }
}
async function refreshQuota() { try { showQuota(await getQuota()); } catch { $("quota").textContent = ""; } }

async function explainStyle() {
  const btn = $("style-explain"); btn.disabled = true;
  $("style-ai").innerHTML = `<div class="sub" style="margin-top:10px">Asking the AI coach…</div>`;
  try {
    const [sys, user] = stylePrompt(style);
    const r = await chat(sys.content, user.content, 1200);
    if (r.quota) showQuota(r.quota);
    const text = String(r.text || "").trim();
    if (!text) throw new Error("The AI gave an empty answer. Try again.");
    $("style-ai").innerHTML = `<div style="margin-top:10px">${text.replace(/\*\*/g, "").split(/\n\s*\n/).map((x) => `<p>${esc(x)}</p>`).join("")}</div>`;
    btn.parentElement.remove();
  } catch (err) {
    $("style-ai").innerHTML = `<div class="${err instanceof QuotaError ? "warn" : "down"}" style="margin-top:10px">${esc(err.message || String(err))}</div>`;
    btn.disabled = false;
  }
}

// The legend match, and the stories built from it.
function showLegend(games, user) {
  lookCss();
  const [, title, text] = report.coach.recs[0] || [], first = text && /^(.{20,170}?[.!?])(\s|$)/.exec(text), n = buildFacts(games);
  const data = { user, link: location.origin + location.pathname + location.search, match: style, facts: n, leak: title ? { title, text: first ? first[1] : text } : null }, slides = buildSlides(data);
  $("story-slot").innerHTML = ringsHtml(slides); $("style-slot").innerHTML = legendHtml(style, { withButton: true, link: true });
  bindChart($("style-slot"), style); fitBig($("style-slot")); addEventListener("resize", () => fitBig($("style-slot"))); bindStories($("story-slot"), slides, data); bindStories($("style-slot"), slides, data);
}

async function askCoaches() {
  $("ask").disabled = true;
  const names = { ...Object.fromEntries(Object.entries(SPECIALISTS).map(([k, v]) => [k, v[0]])), coach: "Head coach" };
  const state = Object.fromEntries(Object.keys(names).map((k) => [k, "waiting"]));
  const show = () => { $("agent-status").innerHTML = Object.entries(state).map(([k, v]) => `<div>${esc(names[k])}: <b>${esc(v)}</b></div>`).join(""); };
  show();
  let last = null;
  try {
    const out = await runAgents(report, { onStatus: (k, v) => { state[k] = v; show(); }, onQuota: (q) => { last = q; } });
    agentHtml = agentsHtml(out);
    $("agents-slot").innerHTML = agentHtml;
    hydratePlayers($("agents-slot"));
    $("agents-slot").scrollIntoView({ behavior: "smooth" });
  } catch (err) {
    console.error(err);
    $("agent-status").innerHTML += `<div class="${err instanceof QuotaError ? "warn" : "down"}">${esc(err.message || String(err))}</div>`;
  } finally {
    $("ask").disabled = false;
    if (last) showQuota(last); else refreshQuota();
  }
}

async function download() {
  const css = document.getElementById("report-css").textContent;
  const clone = $("report").cloneNode(true);
  clone.querySelectorAll(".lp[data-ready]").forEach((e) => e.removeAttribute("data-ready"));
  clone.querySelector("#style-explain")?.parentElement.remove();
  clone.querySelectorAll("#story-slot, .lv-act, .lv-read").forEach((e) => e.remove());   // these need the site
  const dataUrl = async (u) => { const b = await (await fetch(u)).blob(); return new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); };
  for (const i of clone.querySelectorAll(".lv-ph img")) { i.src = await dataUrl(i.getAttribute("src")); i.removeAttribute("loading"); }
  let fonts = document.getElementById("font-css").textContent;
  for (const u of new Set(fonts.match(/\/fonts\/[\w-]+\.woff2/g))) fonts = fonts.replaceAll(u, await dataUrl(u));
  const body = clone.innerHTML;
  const player = await (await fetch("/player.js")).text();
  const page = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chess report: ${esc(report.username)}</title><style>${fonts}${css}${document.getElementById("lv-css")?.textContent || ""}</style></head><body><main>${body}</main><script>${player.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([page], { type: "text/html" }));
  a.download = `${report.username}-chess-report.html`;
  a.click();
}

// --- source toggle (Lichess / Chess.com) and time estimate ---
function source() { return document.querySelector("[name=src]:checked")?.value || "lichess"; }
function fmtDur(s) { s = Math.max(1, Math.round(s)); return s < 90 ? `${s} s` : `${Math.round(s / 60)} min`; }
const workersGuess = () => Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
const SECONDS_PER_GAME = 2.2; // depth 10, ~70 positions per game, one worker, typical laptop
function updateEstimate() {
  const src = source(), max = Math.min(1000, Math.max(20, +$("max").value || 0)), sf = Math.min(300, Math.max(0, +$("sf").value || 0));
  const n = src === "chesscom" ? Math.min(max, sf) : sf;
  const secs = (n * SECONDS_PER_GAME) / workersGuess();
  $("estimate").innerHTML = n ? `⏱ Stockfish on about <b>${n}</b> games: roughly <b>${fmtDur(secs)}</b> on this device (${workersGuess()} engine thread${workersGuess() > 1 ? "s" : ""}).${src === "lichess" ? " Less if many of the games already have Lichess analysis." : ""}` : "";
}
function applySource(first = false) {
  const cc = source() === "chesscom";
  $("user-label").textContent = cc ? "Chess.com username" : "Lichess username";
  $("user").placeholder = cc ? "your Chess.com username" : "your Lichess username";
  $("sf-label").textContent = cc ? "Games to analyse with Stockfish (all of them)" : "Extra games to analyse with Stockfish";
  $("slow-label").textContent = cc ? "daily" : "classical";
  $("src-note").textContent = cc
    ? "Chess.com games come without engine analysis, so Stockfish analyses every one in your browser. Start with 100–150 games; the most recent ones are used."
    : "Games Lichess already analysed are used as they are. For the others, Stockfish runs in your browser on the most recent ones.";
  if (!first) {
    if (cc) { $("max").value = 150; $("sf").value = 150; } else { $("max").value = 300; $("sf").value = 100; }
  }
  updateEstimate();
}
document.querySelectorAll("[name=src]").forEach((r) => r.addEventListener("change", () => applySource()));
["max", "sf"].forEach((id) => $(id).addEventListener("input", updateEstimate));

$("form").addEventListener("submit", analyse);
$("ask").addEventListener("click", askCoaches);
$("download").addEventListener("click", download);
const qs = new URLSearchParams(location.search), u = qs.get("u");
if (qs.get("src") === "chesscom") { document.querySelector("[name=src][value=chesscom]").checked = true; applySource(); } else applySource(true);
if (u) {
  $("user").value = u;
  if (/^[A-Za-z0-9_-]{2,30}$/.test(u)) status(`This link is for <b>${esc(u)}</b>. Press "Tell my story" to see their result, or type your own username.`);
}
initHero();
installFischer();
