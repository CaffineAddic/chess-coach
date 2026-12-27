// Full-screen slides that tell the analysis one thing at a time, and the poster at the end.
// Tap right or left to move, hold to pause, swipe down or press Escape to leave.
import { esc } from "./report.js";
import { boardSvg } from "./board.js";
import { PLAYERS, WHAT, shared, say, fmt, last, partName } from "./style.js";
import { INK, RED, COBALT, ICE, LILAC, MINT, LOOK, LOOK_CSS, colour, portrait, photoUrl, fingerprint, partWhy, partLabel, verdict, fitBig } from "./look.js";
import { levelText, levelNote, LOW, HIGH } from "./level.js";
import { emit, copyLink } from "./events.js";

const CSS = LOOK_CSS + `
.st-veil{position:fixed;inset:0;z-index:9000;background:rgba(5,8,26,.94);display:grid;place-items:center;font-family:"Familjen Grotesk",system-ui,sans-serif}
.st{position:relative;width:min(100vw,calc(100dvh*.5625));height:min(100dvh,177.78vw);overflow:hidden;container-type:size;user-select:none;-webkit-user-select:none;touch-action:none;background:var(--bgc);color:var(--fgc);--disp:"Big Shoulders Display","Arial Narrow",Impact,sans-serif}
@media(min-width:620px){.st{height:min(94dvh,900px);width:calc(min(94dvh,900px)*.5625);border-radius:20px}}
@media(max-width:619px){.st{width:100vw;height:100dvh}}
.st-bars{position:absolute;z-index:6;top:10px;left:12px;right:12px;display:flex;gap:4px}.st-bars i{flex:1;height:3px;border-radius:2px;background:color-mix(in srgb,var(--fgc) 28%,transparent);overflow:hidden}
.st-bars i::after{content:"";display:block;height:100%;background:var(--fgc);transform-origin:left;transform:scaleX(var(--p,0))}
.st-top{position:absolute;z-index:6;top:20px;left:16px;right:8px;display:flex;align-items:center;justify-content:space-between;font-size:14px;font-weight:600}
.st-top button{background:none;border:0;color:inherit;width:44px;height:44px;font-size:20px;line-height:1;cursor:pointer}.st button:focus-visible{outline:3px solid var(--fgc);outline-offset:-3px;border-radius:8px}
.st-s{position:absolute;inset:0;display:flex;flex-direction:column;padding:78px 7cqw 7cqw}
.st-s .lv-big{font-size:21cqw;margin:0}.st-s .m{font-size:15cqw}.st-s .x{font-size:36cqw}
.st-s p{font-size:max(15px,4.5cqw);line-height:1.38;margin:0;text-wrap:pretty}.st-s .k{font-size:max(16px,5.2cqw);font-weight:700;line-height:1.25}
.st-fill{flex:1;min-height:0}.st-gap{height:3.5cqw;flex:none}
.st-s .bleed{margin:0 -7cqw;flex:1;min-height:0}.st-s .bleed .lv-ph{height:100%}
.st-s .bleed.cut .lv-ph{clip-path:polygon(0 7%,100% 0,100% 94%,0 100%)}
.st-board{width:100%;max-width:calc(100cqh*.5);margin:0 auto;border-radius:8px;overflow:hidden}.st-board svg{display:block;width:100%;height:auto}
.st-two{display:grid;grid-template-columns:1fr 1fr;gap:0;margin:0 -7cqw;flex:1;min-height:0}.st-two>div{display:flex;flex-direction:column;min-height:0;background:var(--c);color:${INK}}.st-two .lv-ph{flex:1;min-height:0}
.st-two .cap{padding:4cqw 4cqw 5cqw}.st-two .lv-big{font-size:11.5cqw}.st-two p{font-size:max(13.5px,3.6cqw);margin-top:2cqw}
.st-list{list-style:none;margin:0;padding:0;display:grid;gap:3.6cqw}.st-list li{border-top:2px solid color-mix(in srgb,currentColor 30%,transparent);padding-top:3cqw}.st-list b{font-size:max(16px,5.4cqw);line-height:1.2;display:block}.st-list span{font-size:max(14px,3.9cqw)}
.st-btn{position:relative;z-index:5;border:0;border-radius:999px;background:var(--fgc);color:var(--bgc);font:700 max(16px,4.6cqw)/1 "Familjen Grotesk",system-ui,sans-serif;padding:4.2cqw 6cqw;cursor:pointer}
.st-btn.alt{background:none;color:var(--fgc);box-shadow:inset 0 0 0 2px var(--fgc)}
.st-acts{display:flex;gap:2.6cqw;flex-wrap:wrap}
.st-img{flex:1;min-height:0;display:grid;place-items:center;margin-bottom:4cqw}.st-img img{max-width:100%;max-height:100%;border-radius:10px;box-shadow:0 14px 40px rgba(0,0,0,.35)}
.st-wm{position:absolute;right:-8cqw;bottom:-6cqw;width:78cqw;opacity:.14;pointer-events:none}
.st-line{display:block;width:100%;height:24cqw;overflow:visible}
.st-s.go>*{animation:st-in .55s cubic-bezier(.2,.8,.2,1) both}.st-s.go>:nth-child(2){animation-delay:.09s}.st-s.go>:nth-child(3){animation-delay:.18s}.st-s.go>:nth-child(4){animation-delay:.27s}.st-s.go>:nth-child(n+5){animation-delay:.36s}
@keyframes st-in{from{opacity:0;transform:translateY(26px)}}
.st-s.go .st-line path{animation:st-draw 1.4s .3s ease-out both}@keyframes st-draw{from{clip-path:inset(-10% 100% -10% 0)}to{clip-path:inset(-10% -5% -10% 0)}}
.st-lv{display:grid;gap:1.6cqw}.st-lv>div{position:relative;display:flex;justify-content:space-between;align-items:center;padding:0 3cqw;height:8.4cqw;font-size:max(13px,3.7cqw)}.st-lv i{position:absolute;inset:0 auto 0 0;background:#fff;opacity:.45;border-radius:6px}.st-lv span,.st-lv b{position:relative;white-space:nowrap}
.st-hide{visibility:hidden}
@media(prefers-reduced-motion:reduce){.st-s.go>*{animation:none}.st-s.go .st-line path{animation:none}}
`;
export function lookCss() { if (document.getElementById("lv-css")) return; const s = document.createElement("style"); s.id = "lv-css"; s.textContent = CSS; document.head.append(s); }

const nice = (d) => new Date(d + "T12:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const sq = (u) => (u ? [u.slice(0, 2), u.slice(2, 4)] : null);
const board = (f, arrows = [], hl = null) => `<div class="st-board">${boardSvg(f.fen, f.white, arrows, hl)}</div>`;
const spark = (v) => { const lo = Math.min(...v), hi = Math.max(...v), y = (x) => 46 - (42 * (x - lo)) / (hi - lo || 1); return `<svg class="st-line" viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true"><path d="M${v.map((x, i) => `${((200 * i) / (v.length - 1)).toFixed(1)} ${y(x).toFixed(1)}`).join("L")}" fill="none" stroke="currentColor" stroke-width="3" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`; };
const fig = (n) => n.toLocaleString("en-GB");

// d: { user, match, facts, leak: {title, text}, genius: {...} }. Every slide: [ring label, background, text colour, html, seconds, ring picture].
export function buildSlides({ user, match, facts: f, leak, genius, link }) {
  const S = [], add = (key, label, bg, fg, html, sec = 6, pic = "") => S.push({ key, label, bg, fg, html, sec, pic });
  const m = match && !match.tooFew ? match : null, by = (k) => m.parts.find((p) => p.key === k);
  add("start", "Your story", RED, INK, `<p class="k">${esc(user)}</p><div class="st-fill"></div><div class="lv-big x">${fig(f.n)}</div><div class="lv-big">games.<br>One story.</div><div class="st-gap"></div><p>${nice(f.from)} to ${nice(f.to)}. You made ${fig(f.moves)} moves and won ${fig(f.wins)} games${f.mates ? `, ${fig(f.mates)} of them by checkmate` : ""}.</p>`, 6, "♞");
  if (f.rating) add("rating", "Rating", COBALT, "#fff", `<p class="k">Your ${esc(f.speed)} rating</p><div class="st-fill"></div><div class="lv-big x">${f.rating}</div><div class="st-gap"></div>${f.line.length > 3 ? spark(f.line) : ""}<div class="st-gap"></div><p>${f.gain > 0 ? `Up ${f.gain} points since ${nice(f.from)}.` : f.gain < 0 ? `Down ${-f.gain} points since ${nice(f.from)}.` : "Level with where you started."} ${f.peak > f.rating ? `Your best in these games is ${f.peak}.` : "That is your best in these games."}</p>`, 6, String(f.rating));
  if (f.level) {
    const l = f.level, x = l.last.at(-1), w = (n) => 12 + (88 * (n - LOW)) / (HIGH - LOW);
    add("level", "Your level", MINT, INK, `<p class="k">In your latest game you played like a</p><div class="lv-big x">${levelText(x.level)}</div><p>${f.rating ? `That's ${levelNote(x.level, f.rating)}. ` : ""}Your last ${l.n} games together look like a ${levelText(l.usual)}.</p><div class="st-fill"></div><div class="st-lv">${l.last.map((g, i) => `<div><i style="width:${w(g.level)}%${i === l.last.length - 1 ? ";opacity:1" : ""}"></i><span>${esc(g.opp)}, ${g.score === 1 ? "won" : g.score === 0 ? "lost" : "drew"}</span><b>${levelText(g.level)}</b></div>`).join("")}</div><div class="st-gap"></div>${l.best ? `<p>Your best was against ${esc(l.best.opp)} on ${nice(l.best.date)}: ${levelText(l.best.level)}, with ${l.best.accuracy}% accuracy.</p>` : ""}`, 9, x.level >= HIGH || x.level <= LOW ? "★" : String(x.level));
  }
  if (m) {
    for (const k of ["attack", "defence"]) { const p = by(k), n = p.ranked[0].name; add(k, k === "attack" ? "Attack" : "Defence", colour(n), INK, `<p class="k">${partLabel(p)}</p><div class="lv-big${partName(p).length > 9 ? " m" : ""}">${esc(partName(p))}</div><div class="st-gap"></div><div class="bleed cut">${portrait(n)}</div><p>${esc(partWhy(m, p))}</p>`, 6, portrait(n)); }
    const half = (p) => `<div style="--c:${colour(p.ranked[0].name)}">${portrait(p.ranked[0].name)}<div class="cap"><b>${partLabel(p)}</b><div class="lv-big">${esc(last(p.ranked[0]))}</div><p>${esc(partWhy(m, p))}</p></div></div>`;
    add("ends", "First and last", INK, "#fff", `<p class="k">How you start, and how you finish</p><div class="st-gap"></div><div class="st-two" style="margin-bottom:-7cqw">${half(by("opening"))}${half(by("trades"))}</div>`, 8, "♖");
    const a = m.ranked[0], long = last(a).length > 8;
    add("legend", "Your legend", INK, "#fff", `<p class="k st-pre">${a.sim < 0.3 ? "Nobody fits you well. The nearest is" : a.first < 0.7 ? "But overall, by a hair, you are" : "But overall, you play most like"}</p><div class="st-gap"></div><div class="bleed cut st-reel">${portrait(a.name)}</div><div class="st-name"><div class="lv-big m" style="color:${colour(a.name)};font-size:9cqw">${esc(a.name.split(" ").slice(0, -1).join(" "))}</div><div class="lv-big" style="font-size:${long ? 20 : 26}cqw">${esc(last(a))}</div><div class="st-gap"></div><p>${esc(a.blurb)}. ${esc(verdict(m))}</p></div>`, 9, portrait(a.name));
    const why = shared(m.z, a, WHAT.map((_, i) => i), 3);
    if (why.length) add("shared", "In common", ICE, INK, `<p class="k">What you and ${esc(last(a))} both do</p><div style="flex:1;min-height:0;display:grid;place-items:center">${fingerprint(m, a, { ring: INK }).replace('class="lv-fp"', 'class="lv-fp" style="max-height:44cqh"')}</div><ul class="st-list">${why.map((i) => `<li><b>You ${esc(say(m.z, i))}</b><span>${esc(WHAT[i])}: you ${fmt(i, m.means[i])}, your rating ${fmt(i, m.center[i])}</span></li>`).join("")}</ul>`, 9, "≈");
  }
  if (f.giant) add("giant", "Best win", MINT, INK, `<p class="k">Your best win</p><div class="lv-big m">You beat a ${f.giant.oppRating}</div><div class="st-gap"></div>${board(f.giant, [], sq(f.giant.last))}<div class="st-fill"></div><p>${f.giant.diff} points above you. ${esc(f.giant.opp)}, ${nice(f.giant.date)}. You finished with ${f.giant.no} ${esc(f.giant.san)}${f.giant.san.endsWith("#") ? "" : f.giant.white === (f.giant.ply % 2 === 1) ? "" : ", their last move"}.</p>`, 7, "♔");
  if (f.comeback) add("comeback", "Comeback", COBALT, "#fff", `<p class="k">Your greatest escape</p><div class="lv-big m">${f.comeback.low}% chance. You won.</div><div class="st-gap"></div>${board(f.comeback, [], sq(f.comeback.last))}<div class="st-fill"></div><p>This was the position after move ${Math.ceil(f.comeback.ply / 2)} against ${esc(f.comeback.opp)} on ${nice(f.comeback.date)}, with you as ${f.comeback.white ? "White" : "Black"}. You still won by ${f.comeback.end}.</p>`, 8, `${f.comeback.low}%`);
  if (genius) add("genius", "Genius move", LILAC, INK, `<p class="k">Your genius move</p><div class="lv-big m lv-mv">${esc(genius.move)}</div><div class="st-gap"></div>${board(genius, [[...sq(genius.uci), "#15803d"]])}<div class="st-fill"></div><p>${esc(genius.text)}</p>`, 10, "!!");
  if (f.costly) add("costly", "Ouch", RED, INK, `<p class="k">Your most expensive move</p><div class="lv-big m lv-mv">${f.costly.no} ${esc(f.costly.san)}</div><div class="st-gap"></div>${board(f.costly, [[...sq(f.costly.uci), "#c81e1e"], [...sq(f.costly.best), "#15803d"]])}<div class="st-fill"></div><p>Your winning chances went from ${f.costly.from}% to ${f.costly.to}% against ${esc(f.costly.opp)}. Red is what you played, green is what you missed.</p>`, 8, "??");
  if (f.opening) add("opening", "Best opening", ICE, INK, `<p class="k">Your best opening</p><div class="st-fill"></div><div class="lv-big x">${f.opening.score}%</div><div class="lv-big m">${esc(f.opening.name)}</div><div class="st-gap"></div><p>Your score in ${f.opening.n} games as ${f.opening.color}. Keep playing it.</p>`, 6, "♙");
  if (leak) add("next", "Fix this", INK, "#fff", `<p class="k">Fix this first</p><div class="st-fill"></div><div class="lv-big">${esc(leak.title)}</div><div class="st-gap"></div><p>${esc(leak.text)}</p>`, 8, "→");
  if (m) add("poster", "Poster", INK, "#fff", `<p class="k">That's you. Show someone.</p><div class="st-gap"></div><div class="st-img"></div><div class="st-acts"><button type="button" class="st-btn" data-share>Share</button><button type="button" class="st-btn alt" data-save>Save image</button>${link ? `<button type="button" class="st-btn alt" data-copylink>Copy my link</button>` : ""}</div>`, 0, "↗");
  return S;
}

let seen = new Set(); try { seen = new Set(JSON.parse(localStorage.getItem("cc-seen") || "[]")); } catch { /* private mode */ }
export function ringsHtml(slides) {
  return `<div class="lv-rings" role="group" aria-label="Your stories">${slides.map((s, i) => `<button type="button" class="lv-ring${seen.has(s.key) ? " seen" : ""}" data-story="${i}" data-key="${s.key}"><span><i style="--c:${s.bg === INK ? RED : s.bg}${s.bg === COBALT || s.pic.length > 3 ? ";font-size:21px" : ""}${s.bg === COBALT ? ";color:#fff" : ""}">${s.pic}</i></span><span>${esc(s.label)}</span></button>`).join("")}</div>`;
}

export function openStories(slides, start = 0, data = {}) {
  lookCss();
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches, back = document.activeElement, veil = document.createElement("div");
  veil.className = "st-veil"; veil.setAttribute("role", "dialog"); veil.setAttribute("aria-modal", "true"); veil.setAttribute("aria-label", "Your chess story");
  veil.innerHTML = `<div class="st"><div class="st-bars">${slides.map(() => "<i></i>").join("")}</div><div class="st-top"><span></span><span><button type="button" data-pause aria-label="Pause">❚❚</button><button type="button" data-close aria-label="Close">✕</button></span></div><div class="st-s" aria-live="polite"></div></div>`;
  const el = veil.firstChild, bars = [...el.querySelectorAll(".st-bars i")], pane = el.querySelector(".st-s"), name = el.querySelector(".st-top span"), pauseBtn = el.querySelector("[data-pause]");
  let i = -1, t = 0, prev = 0, held = false, paused = calm, raf = 0, reel = 0, poster = null;
  const over = document.documentElement.style.overflow; document.documentElement.style.overflow = "hidden"; document.body.append(veil);

  const sync = () => { pauseBtn.textContent = paused ? "▶" : "❚❚"; pauseBtn.setAttribute("aria-label", paused ? "Play" : "Pause"); };
  function go(n) {
    if (n >= slides.length) return close(); i = Math.max(0, n); t = 0; clearInterval(reel);
    const s = slides[i]; el.style.setProperty("--bgc", s.bg); el.style.setProperty("--fgc", s.fg); name.textContent = s.label;
    pane.className = "st-s"; pane.innerHTML = s.html; fitBig(pane); pane.classList.add("go");
    pauseBtn.hidden = !s.sec; bars.forEach((b, k) => b.style.setProperty("--p", k < i ? 1 : k === i && (!s.sec || calm) ? 1 : 0));
    seen.add(s.key); try { localStorage.setItem("cc-seen", JSON.stringify([...seen])); } catch { /* private mode */ }
    document.querySelectorAll(`.lv-ring[data-key="${s.key}"]`).forEach((r) => r.classList.add("seen"));
    if (s.key === "legend" && !calm) spin();
    if (s.key === "poster") showPoster();
  }
  // The reveal: portraits flick past before they stop on yours.
  function spin() {
    const box = pane.querySelector(".st-reel"), nm = pane.querySelector(".st-name"), end = box.innerHTML; nm.classList.add("st-hide"); let k = 0;
    const imgs = PLAYERS.map((p) => { const x = new Image(); x.src = photoUrl(p.name); return p.name; }).sort(() => Math.random() - 0.5);
    reel = setInterval(() => { if (k >= 17) { clearInterval(reel); box.innerHTML = end; nm.classList.remove("st-hide"); nm.style.animation = "none"; void nm.offsetWidth; nm.style.animation = "st-in .6s cubic-bezier(.2,.8,.2,1)"; return; } box.innerHTML = portrait(imgs[k++ % imgs.length]); }, 110);
  }
  async function showPoster() {
    poster ||= makePoster(data); const b = await poster, box = pane.querySelector(".st-img"); if (!box) return;
    const u = URL.createObjectURL(b); box.innerHTML = `<img alt="Poster: ${esc(data.user)} plays most like ${esc(data.match.ranked[0].name)}" src="${u}">`;
    pane.querySelector("[data-save]").onclick = () => { save(b, data.user); emit("poster-save"); };
    const f = new File([b], "chess-legend.png", { type: "image/png" }), sh = pane.querySelector("[data-share]");
    if (navigator.canShare?.({ files: [f] })) sh.onclick = () => navigator.share({ files: [f] }).then(() => emit("poster-share"), () => {}); else { sh.hidden = true; pane.querySelector("[data-save]").classList.remove("alt"); }
  }
  function close() { cancelAnimationFrame(raf); clearInterval(reel); veil.remove(); document.documentElement.style.overflow = over; document.removeEventListener("keydown", key, true); back?.focus?.(); }
  function key(e) {
    if (e.key === "Escape") close(); else if (e.key === "ArrowRight") go(i + 1); else if (e.key === "ArrowLeft") go(i - 1); else if (e.key === " " && !e.target.closest?.("button")) { paused = !paused; sync(); }
    else if (e.key === "Tab") { const f = [...el.querySelectorAll("button:not([hidden])")], k = f.indexOf(document.activeElement); f[(k + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus(); } else return;
    e.preventDefault(); e.stopPropagation();
  }
  const tick = (now) => { const dt = Math.min(100, now - prev); prev = now; const s = slides[i]; if (s.sec && !paused && !held && !document.hidden) { t += dt / 1000 / s.sec; bars[i].style.setProperty("--p", Math.min(1, t)); if (t >= 1) go(i + 1); } if (veil.isConnected) raf = requestAnimationFrame(tick); };
  let down = null;
  el.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; held = true; down = [e.clientX, e.clientY, performance.now()]; });
  const up = (e) => { held = false; if (!down) return; const [x, y, w] = down; down = null; if (e.type === "pointercancel") return; const dx = e.clientX - x, dy = e.clientY - y;
    if (dy > 90 && dy > Math.abs(dx)) return close(); if (Math.abs(dx) > 50) return go(i + (dx < 0 ? 1 : -1)); if (performance.now() - w > 350) return;
    const r = el.getBoundingClientRect(); go(i + (e.clientX - r.left < r.width * 0.3 ? -1 : 1)); };
  veil.addEventListener("pointerup", up); veil.addEventListener("pointercancel", up);
  veil.addEventListener("click", (e) => { if (e.target === veil || e.target.closest("[data-close]")) close(); else if (e.target.closest("[data-copylink]")) copyLink(data.link, e.target.closest("[data-copylink]")); else if (e.target.closest("[data-pause]")) { paused = !paused; sync(); } });
  document.addEventListener("keydown", key, true);
  sync(); go(start); prev = performance.now(); raf = requestAnimationFrame(tick); el.querySelector("[data-close]").focus({ preventScroll: true });
  return { go, close };
}

const save = (b, user) => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `${user}-chess-legend.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };

// The poster: 1080 x 1350, drawn on a canvas so it can be saved and shared. It carries the address of the site it was made on.
export async function makePoster({ user, match: m, facts: f, site = location.host }) {
  const W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"), a = m.ranked[0], col = colour(a.name);
  try { await Promise.all([document.fonts.load('900 100px "Big Shoulders Display"'), document.fonts.load('600 30px "Familjen Grotesk"')]); } catch { /* fallback fonts */ }
  const img = (n) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = photoUrl(n); });
  const disp = (s) => `900 ${s}px "Big Shoulders Display","Arial Narrow",Impact,sans-serif`, body = (s, w = 600) => `${w} ${s}px "Familjen Grotesk",system-ui,sans-serif`;
  const photo = (i, X, Y, w, h, tint) => { x.fillStyle = tint; x.fillRect(X, Y, w, h); const k = Math.max(w / i.width, h / i.height), sw = w / k, sh = h / k; x.globalCompositeOperation = "multiply"; x.drawImage(i, (i.width - sw) / 2, (i.height - sh) * 0.2, sw, sh, X, Y, w, h); x.globalCompositeOperation = "source-over"; };
  const fit = (t, size, max) => { x.font = disp(size); while (x.measureText(t).width > max) { size -= 4; x.font = disp(size); } return size; };
  x.fillStyle = INK; x.fillRect(0, 0, W, H);
  // main photo with a slanted edge
  x.save(); x.beginPath(); x.moveTo(330, 0); x.lineTo(W, 0); x.lineTo(W, 880); x.lineTo(200, 880); x.closePath(); x.clip(); photo(await img(a.name), 200, 0, W - 200, 880, col); x.restore();
  x.textBaseline = "alphabetic"; x.fillStyle = "#fff"; x.font = body(36, 700); x.fillText(user, 56, 88);
  x.font = body(28); x.fillStyle = ICE; x.fillText(`${fig(f.n)} games`, 56, 128); if (f.rating) x.fillText(`${f.speed} ${f.rating}`, 56, 164);
  x.fillStyle = "#fff"; x.font = body(34, 600); x.fillText(a.sim < 0.3 ? "Nearest legend:" : "I play most like", 56, 640);
  const first = a.name.split(" ").slice(0, -1).join(" ").toUpperCase(), sur = last(a).toUpperCase(); x.shadowColor = "rgba(10,16,48,.55)"; x.shadowBlur = 24;
  fit(first, 92, W - 112); x.fillStyle = col; x.fillText(first, 56, 730);
  const s = fit(sur, 290, W - 100); x.fillStyle = "#fff"; x.fillText(sur, 50, 742 + s * 0.76); x.shadowBlur = 0;
  // four parts
  const y0 = 988, w = (W - 112 - 36) / 4;
  for (let i = 0; i < 4; i++) {
    const p = m.parts[i], n = p.ranked[0].name, X = 56 + i * (w + 12); photo(await img(n), X, y0, w, 170, colour(n)); x.fillStyle = colour(n); x.fillRect(X, y0 + 170, w, 84); x.fillStyle = INK; x.font = body(21, 700);
    x.fillText({ opening: "Opens like", attack: "Attacks like", defence: "Defends like", trades: "Endings like" }[p.key], X + 14, y0 + 200); fit(last(p.ranked[0]).toUpperCase(), 44, w - 26); x.fillText(last(p.ranked[0]).toUpperCase(), X + 13, y0 + 240);
  }
  // where to make your own, then the small print
  x.fillStyle = "#fff"; fit(site, 58, 560); x.fillText(site, 54, 1308);
  x.textAlign = "right"; x.fillStyle = ICE; x.font = body(21, 600); x.fillText("Which legend are you? Free, no sign-up", W - 56, 1284);
  x.globalAlpha = 0.7; x.font = body(18, 500); x.fillText("Photos: Wikimedia Commons", W - 56, 1311);
  return new Promise((ok) => c.toBlob(ok, "image/png"));
}

// Wires up everything that opens a story or the poster inside root.
export function bindStories(root, slides, data) {
  root.addEventListener("click", async (e) => {
    const s = e.target.closest("[data-story]"), p = e.target.closest("[data-poster]"), l = e.target.closest("[data-copylink]");
    if (l && data.link) return copyLink(data.link, l);
    if (s) openStories(slides, +s.dataset.story, data); else if (p) openStories(slides, slides.length - 1, data);
  });
}
export { LOOK };
