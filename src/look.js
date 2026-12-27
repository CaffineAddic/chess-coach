// Shared look: colours, portraits and the pieces of the legend result that the site, the stories and the poster all use.
import { esc } from "./report.js";
import { PLAYERS, NAMES, WHAT, AREAS, VALIDATION, TYPICAL_TOP, MIN_GAMES, shared, say, fmt, headline, partName, last } from "./style.js";

export const INK = "#0a1030", RED = "#ff4b33", COBALT = "#2b4bff", ICE = "#d9e6ff", LILAC = "#c7b6ff", MINT = "#8fe3cf";
// Nickname and poster colour of each legend. Photos are grey; the colour comes from the page.
export const LOOK = {
  "Paul Morphy": ["morphy", "The Comet", LILAC], "Emanuel Lasker": ["lasker", "The Streetfighter", ICE], "José Raúl Capablanca": ["capablanca", "The Natural", MINT], "Alexander Alekhine": ["alekhine", "The Storm", MINT],
  "Mikhail Botvinnik": ["botvinnik", "The Engineer", RED], "Mikhail Tal": ["tal", "The Wizard of Riga", LILAC], "Tigran Petrosian": ["petrosian", "The Vault", ICE], "Boris Spassky": ["spassky", "The All-Rounder", MINT],
  "Bobby Fischer": ["fischer", "The Purist", RED], "Anatoly Karpov": ["karpov", "The Boa", LILAC], "Garry Kasparov": ["kasparov", "The Volcano", RED], "Judit Polgar": ["polgar", "The Fearless", MINT],
  "Viswanathan Anand": ["anand", "The Tiger of Madras", LILAC], "Vladimir Kramnik": ["kramnik", "The Berlin Wall", ICE], "Magnus Carlsen": ["carlsen", "The Marathon", ICE], "Hikaru Nakamura": ["nakamura", "The Blitz", RED],
};
// Where the photos are. The private page swaps in embedded ones.
let photos = (slug) => `/legends/${slug}.webp`;
export const setPhotos = (map) => { photos = (slug) => map[slug]; };
export const photoUrl = (name) => photos(LOOK[name][0]);
export const colour = (name) => LOOK[name][2];
export const portrait = (name, cls = "") => `<span class="lv-ph ${cls}" data-legend="${LOOK[name][0]}" style="--c:${colour(name)}"><img src="${photoUrl(name)}" alt="${esc(name)}" loading="lazy" decoding="async"></span>`;

export const LOOK_CSS = `
.lv-ph{display:block;position:relative;overflow:hidden;background:var(--c);isolation:isolate}
.lv-ph img{display:block;width:100%;height:100%;object-fit:cover;object-position:50% 20%;mix-blend-mode:multiply}
.lv-ph::after{content:"";position:absolute;inset:0;background:radial-gradient(circle,${INK} 24%,transparent 26%) 0 0/5px 5px;opacity:.13;mix-blend-mode:multiply;pointer-events:none}
.lv{--disp:"Big Shoulders Display","Arial Narrow",Impact,sans-serif;margin:26px 0}
.lv-big{font-family:var(--disp);font-weight:900;text-transform:uppercase;line-height:.84;letter-spacing:-.01em;display:block}.lv-mv{text-transform:none}
.lv button{font:inherit}
.lv-stage{position:relative;overflow:hidden;border-radius:22px;background:${INK};color:#fff;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(220px,.85fr);min-height:440px}
.lv-stage .lv-txt{padding:32px 0 32px 32px;display:flex;flex-direction:column;justify-content:space-between;gap:26px;position:relative;z-index:2;min-width:0}
.lv-stage .lv-big{font-size:clamp(60px,14vw,196px);margin:6px 0 14px;padding:0}.lv-stage .lv-big::after{display:none}
.lv-stage .lv-first{display:block;font-size:.42em;line-height:1;color:var(--c)}
.lv-stage .lv-ph{border-radius:0;clip-path:polygon(16% 0,100% 0,100% 100%,0 100%)}
.lv-nick{display:inline-block;background:var(--c);color:${INK};font-weight:700;padding:3px 10px;border-radius:4px;transform:rotate(-2deg)}
.lv-stage p{margin:0;max-width:44ch;font-size:16.5px;line-height:1.5;color:#d5dcf2}
.lv-go{border:0;background:#fff;color:${INK};font-weight:700!important;padding:12px 20px;border-radius:999px;cursor:pointer}.lv-go:hover{background:var(--c,${ICE})}
.lv-go:focus-visible,.lv-ring:focus-visible,.lv-out:focus-visible{outline:3px solid ${COBALT};outline-offset:3px}
.lv-out{border:1.5px solid currentColor;background:none;color:inherit;padding:10.5px 18px;border-radius:999px;cursor:pointer}
.lv-act{display:flex;gap:10px;flex-wrap:wrap}
@media(max-width:700px){.lv-stage{grid-template-columns:1fr}.lv-stage .lv-ph{order:-1;aspect-ratio:1/1;clip-path:polygon(0 0,100% 0,100% 88%,0 100%)}.lv-stage .lv-txt{padding:0 20px 24px;margin-top:-54px}.lv-stage .lv-big{font-size:clamp(60px,21vw,110px);}}
.lv-parts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:12px 0}
@media(max-width:900px){.lv-parts{grid-template-columns:repeat(2,minmax(0,1fr))}}
.lv-part{border-radius:16px;overflow:hidden;background:var(--c);color:${INK};display:flex;flex-direction:column}
.lv-part .lv-ph{aspect-ratio:1/1}.lv-part>div{padding:12px 14px 16px}
.lv-part small{font-size:13.5px;font-weight:600;display:block}.lv-part .lv-big{font-size:clamp(30px,3.6vw,42px);display:block;margin:2px 0 8px}
.lv-part p{margin:0;font-size:14.5px;line-height:1.42}
@media(max-width:420px){.lv-part p{font-size:14px}.lv-part>div{padding:10px 11px 14px}}
.lv-duo{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}@media(max-width:800px){.lv-duo{grid-template-columns:minmax(0,1fr)}}
.lv-panel{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:20px}.lv-panel h3{font-size:19px;margin:0 0 4px}
.lv-fp{display:block;width:100%;max-width:430px;margin:6px auto 0;touch-action:manipulation}.lv-fp text{font:700 12.5px var(--body,system-ui);fill:currentColor}
.lv-read{min-height:3.1em;font-size:14.5px;margin:6px 0 0}
.lv-key{display:flex;gap:16px;flex-wrap:wrap;font-size:14px;margin-top:4px}.lv-key i{display:inline-block;width:14px;height:14px;border-radius:3px;margin-right:6px;vertical-align:-2px}
.lv-rank{display:grid;gap:9px;margin-top:12px}.lv-row{display:grid;grid-template-columns:42px minmax(0,1fr) 40px;gap:12px;align-items:center;font-size:14.5px}
.lv-row .lv-ph{width:42px;height:42px;border-radius:50%}.lv-row b{font-weight:600;display:block;margin-bottom:3px}.lv-row.top b{font-weight:800}
.lv-track{height:8px;border-radius:4px;background:var(--grid);overflow:hidden}.lv-track i{display:block;height:100%;border-radius:4px;background:var(--text2)}.lv-row.top .lv-track i{background:${RED}}
.lv-row>span:last-child{text-align:right;font-variant-numeric:tabular-nums}
.lv-share{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:4px 24px;margin:8px 0 0;padding:0;list-style:none}.lv-share li{padding:10px 0;border-top:1px solid var(--grid);margin:0}
.lv-share b{display:block}.lv-share span{font-size:14px;color:var(--text2)}
.lv-rings{display:flex;gap:14px;overflow-x:auto;padding:6px 4px 12px;margin:16px -4px 0;scrollbar-width:none}.lv-rings::-webkit-scrollbar{display:none}
.lv-ring{flex:0 0 auto;width:82px;background:none;border:0;padding:0;color:var(--text);cursor:pointer;font-size:13px!important;line-height:1.25;text-align:center;border-radius:12px}
.lv-ring>span:first-child{display:block;width:76px;height:76px;margin:0 auto 6px;border-radius:50%;padding:3px;background:conic-gradient(${RED},${COBALT},${RED});transition:transform .2s}
.lv-ring.seen>span:first-child{background:var(--border)}.lv-ring:hover>span:first-child{transform:scale(1.05)}
.lv-ring i{display:grid;place-items:center;width:100%;height:100%;border-radius:50%;border:3px solid var(--bg);overflow:hidden;font-style:normal;background:var(--c);color:${INK};font:900 25px/1 "Big Shoulders Display","Arial Narrow",sans-serif}
.lv-ring i .lv-ph{width:100%;height:100%}
`;

// Shrinks big type until its longest word fits.
export function fitBig(root) {
  for (const e of root.querySelectorAll(".lv-big")) { e.style.fontSize = ""; for (let k = 0, s = parseFloat(getComputedStyle(e).fontSize); k < 24 && e.scrollWidth > e.clientWidth + 1 && e.clientWidth; k++) e.style.fontSize = `${(s *= 0.94)}px`; }
}

// Radial chart of all 24 habits: the further out, the more of it. The middle ring is average.
const POS = (i, n, r) => { const a = (i / n) * 2 * Math.PI - Math.PI / 2 + Math.PI / n; return [200 + r * Math.cos(a), 200 + r * Math.sin(a)]; };
export function fingerprint(m, p, { me = RED, them = COBALT, ring = "currentColor" } = {}) {
  const order = AREAS.flatMap((a) => a.ix), n = order.length, rad = (z) => 92 + Math.max(-2.5, Math.min(2.5, z)) * 26;
  const poly = (v) => order.map((k, i) => POS(i, n, rad(v[k])).map((x) => x.toFixed(1)).join(",")).join(" ");
  let at = 0;
  const seams = AREAS.map((a) => { const i = at; at += a.ix.length; const t = (i / n) * 2 * Math.PI - Math.PI / 2; return `<line x1="${200 + 26 * Math.cos(t)}" y1="${200 + 26 * Math.sin(t)}" x2="${200 + 160 * Math.cos(t)}" y2="${200 + 160 * Math.sin(t)}" stroke="${ring}" opacity=".35"/>`; }).join("");
  const labs = [["Opening", 330, 34, "end"], ["Attack", 338, 372, "end"], ["Defence", 60, 372, "start"], ["Trades and endings", 20, 34, "start"]].map(([t, x, y, a]) => `<text x="${x}" y="${y}" text-anchor="${a}"${ring === "currentColor" ? "" : ` style="fill:${ring}"`}>${t}</text>`).join("");
  const dots = order.map((k, i) => { const [x, y] = POS(i, n, rad(m.z[k])); return `<g class="lv-dot" data-k="${k}"><path d="M200 200L${POS(i - 0.5, n, 170).join(" ")}L${POS(i + 0.5, n, 170).join(" ")}Z" fill="transparent"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="${me}"/></g>`; }).join("");
  return `<svg class="lv-fp" viewBox="0 0 400 400" role="img" aria-label="Your 24 habits compared with ${esc(p.name)}. The numbers are in the table below.">`
    + [27, 157].map((r) => `<circle cx="200" cy="200" r="${r}" fill="none" stroke="${ring}" opacity=".18"/>`).join("") + `<circle cx="200" cy="200" r="92" fill="none" stroke="${ring}" stroke-dasharray="3 5" opacity=".7"/>${seams}`
    + `<polygon points="${poly(p.z)}" fill="${them}" fill-opacity=".16" stroke="${them}" stroke-width="2.5" stroke-linejoin="round"/><polygon points="${poly(m.z)}" fill="${me}" fill-opacity=".28" stroke="${me}" stroke-width="3" stroke-linejoin="round"/>${dots}${labs}</svg>`;
}

export const lowerFirst = (s) => s[0].toLowerCase() + s.slice(1);
export const verdict = (m) => { const [a, b] = m.ranked; return a.sim < 0.3 ? `${last(a)} is the nearest, but the likeness is weak.` : a.first < 0.7 ? `${last(a)} is just ahead of ${last(b)}. It's too close to call.` : `${last(b)} is the runner-up.`; };
export const partWhy = (m, p) => { const s = shared(m.z, p.ranked[0], p.ix, 2).map((i) => say(m.z, i)); return s.length ? `Like them, you ${s.join(" and ")}.` : "No habit stands out. You're close to average for your rating."; };
const LABEL = { opening: "You open like", attack: "You attack like", defence: "You defend like", trades: "You play endings like" };
export const partLabel = (p) => LABEL[p.key];

export function legendHtml(m, { withButton = false, stories = true, poster = true, link = false } = {}) {
  if (m.tooFew) return `<section class="lv"><div class="lv-panel"><h3>Which legend you play like</h3>This needs at least ${MIN_GAMES} games of 15 moves or more, and ${m.games} of yours qualify. Download more games to see your match.</div></section>`;
  const [a, b] = m.ranked, all = NAMES.map((_, i) => i), mx = Math.max(a.sim, 0.01), v = VALIDATION, why = shared(m.z, a, all, 6), [first, sur] = [a.name.split(" ").slice(0, -1).join(" "), last(a)];
  return `<section class="lv" style="--c:${colour(a.name)}">`
    + `<div class="lv-stage"><div class="lv-txt"><div><div>${a.sim < 0.3 ? "Nobody fits you well. The nearest is" : a.first < 0.7 ? "Overall you play a little more like" : "Overall you play most like"}</div><h2 class="lv-big" style="color:#fff"><span class="lv-first">${esc(first)}</span>${esc(sur)}</h2><span class="lv-nick">${esc(LOOK[a.name][1])}</span></div>`
    + `<div><p>${esc(a.blurb)}. ${esc(verdict(m))}</p>${stories || poster ? `<div class="lv-act" style="margin-top:18px">${stories ? `<button type="button" class="lv-go" data-story="0">Play my story</button>` : ""}${poster ? `<button type="button" class="lv-out" data-poster>Get the poster</button>` : ""}${link ? `<button type="button" class="lv-out" data-copylink>Copy my link</button>` : ""}</div>` : ""}</div></div>${portrait(a.name)}</div>`
    + `<div class="lv-parts">${m.parts.map((p) => `<article class="lv-part" style="--c:${colour(p.ranked[0].name)}">${portrait(p.ranked[0].name)}<div><small>${esc(partLabel(p))}</small><span class="lv-big">${esc(partName(p))}</span><p>${esc(partWhy(m, p))}</p></div></article>`).join("")}</div>`
    + `<div class="lv-duo"><div class="lv-panel"><h3>Your style, next to ${esc(sur)}'s</h3><div class="sub small">Each spoke is one habit. Outside the dashed ring means more than usual, inside means less. Tap a spoke.</div>${fingerprint(m, a, { them: "var(--s1)" })}<div class="lv-key"><span><i style="background:${RED}"></i>You</span><span><i style="background:var(--s1)"></i>${esc(sur)}</span></div><div class="lv-read" aria-live="polite"></div></div>`
    + `<div class="lv-panel"><h3>How close each legend is</h3><div class="sub small">1 means the same unusual habits, 0 means nothing in common.</div><div class="lv-rank">${m.ranked.slice(0, 7).map((p, i) => `<div class="lv-row${i ? "" : " top"}">${portrait(p.name)}<div><b>${esc(p.name)}</b><div class="lv-track"><i style="width:${Math.max(0, Math.round((p.sim / mx) * 100))}%"></i></div></div><span>${p.sim.toFixed(2)}</span></div>`).join("")}</div></div></div>`
    + (why.length ? `<div class="lv-panel" style="margin-top:12px"><h3>What you share with ${esc(sur)}</h3><ul class="lv-share">${why.map((i) => `<li><b>You ${esc(say(m.z, i))}</b><span>${esc(WHAT[i])}: you ${fmt(i, m.means[i])}, your rating ${fmt(i, m.center[i])}</span></li>`).join("")}</ul></div>` : "")
    + `<details><summary>How sure is this, and how is it measured?</summary><ul><li>${esc(a.name)} comes first in ${Math.round(100 * a.first)}% of 300 reruns on a random redraw of your ${m.games} games, ${esc(b.name)} in ${Math.round(100 * b.first)}%.</li>`
    + `<li>The similarity is ${a.sim.toFixed(2)}. For a typical club player the nearest legend scores about ${TYPICAL_TOP.toFixed(2)}.</li>`
    + `<li>Your habits are compared with what is normal at your rating and speed on Lichess, and each legend's with the other ${PLAYERS.length - 1} legends. It measures style, not strength.</li>`
    + `<li>In tests on legends' own games that it hadn't seen, it named the right legend ${Math.round(100 * v["200"][0])}% of the time from 200 games and ${Math.round(100 * v["40"][0])}% from 40. Guessing would get 6%. Single parts are less reliable: attack alone gets ${Math.round(100 * v.attack[0])}%.</li>`
    + `<li>Speed is left out, because old games have no clock times. Sacrifices are left out, because in most amateur games a lost piece is an accident.</li></ul>`
    + `<div class="scroll" style="overflow-x:auto"><table><tr><th>Habit</th><th>You</th><th>Your rating</th><th>${esc(sur)}</th></tr>${all.map((i) => `<tr><td>${esc(WHAT[i])}</td><td>${fmt(i, m.means[i])}</td><td>${fmt(i, m.center[i])}</td><td>${fmt(i, a.avg[i])}</td></tr>`).join("")}</table></div></details>`
    + `<div id="style-ai"></div>`
    + (withButton ? `<div style="margin-top:10px"><button id="style-explain" class="ghost" type="button">Explain my match with AI</button> <span class="small sub">One short AI call, under 1% of the site's daily allowance.</span></div>` : "")
    + `</section>`;
}

// Tap or hover a spoke of the chart to read it.
export function bindChart(root, m) {
  const svg = root.querySelector(".lv-fp"), out = root.querySelector(".lv-read"); if (!svg || !out) return;
  const a = m.ranked[0], read = (g) => { if (!g) return; const k = +g.dataset.k; svg.querySelectorAll(".lv-dot circle").forEach((c) => c.setAttribute("r", c.parentNode === g ? 8 : 4.5)); out.innerHTML = `<b>${esc(WHAT[k])}</b><br>You ${fmt(k, m.means[k])}, your rating ${fmt(k, m.center[k])}, ${esc(last(a))} ${fmt(k, a.avg[k])}`; };
  for (const e of ["pointermove", "click"]) svg.addEventListener(e, (x) => read(x.target.closest(".lv-dot")));
  const top = [...m.z.keys()].sort((x, y) => Math.abs(m.z[y]) - Math.abs(m.z[x]))[0];
  read(svg.querySelector(`[data-k="${top}"]`));
}
