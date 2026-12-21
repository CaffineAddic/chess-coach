// Board drawing shared by the report and the move player (no chess.js needed).
import { PIECES } from "./pieces.js";

const LIGHT = "#f0d9b5", DARK = "#b58863", HL_LIGHT = "#cdd26a", HL_DARK = "#aaa23a";

// fen: full FEN or just the board part. arrows: [[from, to, color]]. highlight: [from, to] of the last move.
export function boardSvg(fen, whiteBottom, arrows = [], highlight = null) {
  const S = 45, rows = fen.split(" ")[0].split("/"), b = {};
  rows.forEach((r, ri) => { let f = 0; for (const ch of r) { if (/\d/.test(ch)) f += +ch; else { b["abcdefgh"[f] + (8 - ri)] = ch; f++; } } });
  const hl = new Set(highlight || []);
  let s = `<svg viewBox="0 0 ${8 * S} ${8 * S}" xmlns="http://www.w3.org/2000/svg">`;
  const xy = (sq) => { const file = "abcdefgh".indexOf(sq[0]), rank = +sq[1] - 1; const fx = whiteBottom ? file : 7 - file, ry = whiteBottom ? 7 - rank : rank; return [fx * S, ry * S]; };
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const file = whiteBottom ? f : 7 - f, rank = whiteBottom ? 7 - r : r, light = (file + rank) % 2 === 1;
    const sq = "abcdefgh"[file] + (rank + 1);
    s += `<rect x="${f * S}" y="${r * S}" width="${S}" height="${S}" fill="${hl.has(sq) ? (light ? HL_LIGHT : HL_DARK) : light ? LIGHT : DARK}"/>`;
    if (b[sq]) s += `<g transform="translate(${f * S},${r * S})">${PIECES[b[sq]]}</g>`;
  }
  // coordinates
  for (let i = 0; i < 8; i++) {
    const file = whiteBottom ? i : 7 - i, rank = whiteBottom ? 8 - i : i + 1;
    s += `<text x="${i * S + S - 3}" y="${8 * S - 3}" font-size="9" text-anchor="end" fill="${(file + 0) % 2 === 0 ? LIGHT : DARK}" font-family="sans-serif">${"abcdefgh"[file]}</text>`;
    s += `<text x="2" y="${i * S + 10}" font-size="9" fill="${(rank + 0) % 2 === 1 ? LIGHT : DARK}" font-family="sans-serif">${rank}</text>`;
  }
  for (const [from, to, color] of arrows) {
    const [x1, y1] = xy(from), [x2, y2] = xy(to), id = "a" + color.slice(1, 7);
    s += `<defs><marker id="${id}" markerWidth="4" markerHeight="4" refX="2" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 z" fill="${color}"/></marker></defs>`;
    s += `<line x1="${x1 + S / 2}" y1="${y1 + S / 2}" x2="${x2 + S / 2}" y2="${y2 + S / 2}" stroke="${color}" stroke-width="7" stroke-opacity=".8" marker-end="url(#${id})"/>`;
  }
  return s + "</svg>";
}
