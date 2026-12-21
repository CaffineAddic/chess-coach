// Chess.com import: downloads a player's monthly archives from the public API and converts each
// game into the same shape as a Lichess API game, so the rest of the pipeline works unchanged.
// Chess.com games carry no engine evaluations, so every game is analysed by Stockfish in the browser.

const API = "https://api.chess.com/pub/player/";

async function getJson(url) {
  let res = null;
  try { res = await fetch(url); } catch { /* CORS or network error: try the proxy */ }
  // Fall back to the site's own proxy (worker /api/chesscom) if the browser can't use the API directly.
  if (!res || (!res.ok && res.status !== 404 && res.status !== 410)) {
    try {
      const p = await fetch("/api/chesscom?u=" + encodeURIComponent(url));
      if ((p.headers.get("content-type") || "").includes("json")) res = p;
    } catch { /* keep the first answer */ }
  }
  if (!res) throw new Error("Couldn't reach Chess.com. Check your connection and try again.");
  if (res.status === 404 || res.status === 410) return null;
  if (res.status === 429) throw new Error("Chess.com is rate-limiting requests. Wait a minute and try again.");
  if (!res.ok) throw new Error(`Chess.com answered ${res.status}.`);
  return res.json();
}

// "180+2" -> {initial: 180, increment: 2}; daily "1/86400" -> no clock.
function clockOf(tc) {
  const m = /^(\d+)(?:\+(\d+))?$/.exec(tc || "");
  return m ? { initial: +m[1], increment: +(m[2] || 0) } : { initial: 0, increment: 0 };
}

// Chess.com opening URL slug -> Lichess-style "Family: Variation" name.
const FAMILY_END = /^(Defense|Defence|Game|Opening|Gambit|Attack|System|Countergambit)$/;
export function openingFromUrl(url) {
  if (!url) return "Unknown";
  let words = decodeURIComponent(url.split("/").pop() || "").split("-").filter(Boolean);
  const cut = words.findIndex((w) => /^\d/.test(w)); // move list starts ("3...Nf6")
  if (cut >= 0) words = words.slice(0, cut);
  if (!words.length) return "Unknown";
  const end = words.findIndex((w) => FAMILY_END.test(w));
  const name = end < 0 || end === words.length - 1 ? words.join(" ") : `${words.slice(0, end + 1).join(" ")}: ${words.slice(end + 1).join(" ")}`;
  // match Lichess's spelling so opening stats and suggestions line up
  return name.replace(/\b(King|Queen|Alekhine|Bishop|Owen|Bird|Philidor|Petrov)s\b/g, "$1's").replace(/\bCaro Kann\b/g, "Caro-Kann")
    .replace(/\bNimzo Indian\b/g, "Nimzo-Indian").replace(/\bBogo Indian\b/g, "Bogo-Indian").replace(/\bNimzowitsch Larsen\b/g, "Nimzo-Larsen");
}

// PGN -> SAN moves and clocks (seconds remaining after each move).
export function parsePgn(pgn) {
  const tags = {};
  for (const m of pgn.matchAll(/^\[(\w+)\s+"([^"]*)"\]/gm)) tags[m[1]] = m[2];
  let body = pgn.replace(/^\[.*\]\s*$/gm, "");
  const clocks = [];
  body = body.replace(/\{([^}]*)\}/g, (_, c) => {
    const k = /\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/.exec(c);
    if (k) clocks.push(+k[1] * 3600 + +k[2] * 60 + +k[3]);
    return " ";
  });
  body = body.replace(/\([^()]*\)/g, " ").replace(/\$\d+/g, " ");
  const sans = body.split(/\s+/).filter((t) => t && !/^\d+\.+$/.test(t) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)).map((t) => t.replace(/^\d+\.+/, "")).filter(Boolean);
  return { tags, sans, clocks: clocks.length === sans.length ? clocks : null };
}

const LOSS_TO_STATUS = { checkmated: "mate", resigned: "resign", timeout: "outoftime", abandoned: "resign", lose: "resign" };
const DRAW_TO_STATUS = { stalemate: "stalemate", agreed: "draw", repetition: "draw", insufficient: "draw", "50move": "draw", timevsinsufficient: "draw" };

// One Chess.com game -> Lichess-like JSON (or null if it isn't standard chess).
export function toLichessShape(g) {
  if (g.rules !== "chess" || !g.pgn) return null;
  const { tags, sans, clocks } = parsePgn(g.pgn);
  if (sans.length < 2) return null;
  const w = g.white || {}, b = g.black || {};
  let winner = null, status = "draw";
  if (w.result === "win") { winner = "white"; status = LOSS_TO_STATUS[b.result] || "resign"; }
  else if (b.result === "win") { winner = "black"; status = LOSS_TO_STATUS[w.result] || "resign"; }
  else status = DRAW_TO_STATUS[w.result] || "draw";
  const speed = g.time_class === "daily" ? "correspondence" : g.time_class;
  return {
    id: String(g.url || "").split("/").pop() || String(g.end_time), url: g.url, site: "chesscom",
    variant: "standard", speed, perf: speed, rated: !!g.rated, status, winner,
    createdAt: (g.end_time || 0) * 1000,
    clock: clockOf(g.time_control),
    players: { white: { user: { name: w.username }, rating: w.rating }, black: { user: { name: b.username }, rating: b.rating } },
    opening: { name: openingFromUrl(tags.ECOUrl || g.eco), eco: tags.ECO || "?" },
    moves: sans.join(" "),
    clocks: clocks ? clocks.map((s) => Math.round(s * 100)) : undefined, // centiseconds, like Lichess
  };
}

// Newest games first, at most `max`, filtered by time class.
export async function fetchChessComGames(user, max, perfs, onCount) {
  const idx = await getJson(API + encodeURIComponent(user.toLowerCase()) + "/games/archives");
  if (!idx) throw new Error(`No Chess.com user called "${user}".`);
  const months = (idx.archives || []).slice().reverse();
  const want = new Set(perfs.map((p) => (p === "classical" ? "daily" : p)));
  const out = [];
  for (const url of months) {
    if (out.length >= max) break;
    const m = await getJson(url);
    const games = (m?.games || []).slice().sort((a, b) => b.end_time - a.end_time);
    for (const g of games) {
      if (out.length >= max) break;
      if (want.size && !want.has(g.time_class)) continue;
      const j = toLichessShape(g); if (j) { out.push(j); onCount(out.length); }
    }
  }
  return out;
}
