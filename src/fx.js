// Report effects: a "biggest leaks" hero, count-up numbers, scroll reveals, charts that draw in,
// pulsing warnings, "fixed" badges and board arrows that animate in.
// Works on any report page (live, downloaded, or the Python-made sample) because it only uses the DOM.
// Everything is skipped when the visitor prefers reduced motion; the content is the same either way.

const CSS = `
.fx-ready .fx-reveal{opacity:0;transform:translateY(22px);transition:opacity .7s ease,transform .7s cubic-bezier(.2,.7,.2,1)}
.fx-ready .fx-reveal.fx-in{opacity:1;transform:none}
.fx-leaks{margin:18px 0 8px;padding:20px 20px 16px;border-radius:16px;position:relative;overflow:hidden;color:#fff;
  background:radial-gradient(1200px 300px at 0% 0%,#c33ee0 0,transparent 55%),radial-gradient(900px 300px at 100% 100%,#fc4a1a 0,transparent 55%),linear-gradient(135deg,#1d1b3a,#3a1730)}
.fx-leaks h2{margin:0 0 4px;color:#fff;font-size:22px}.fx-leaks .fx-sub{opacity:.8;font-size:14px;margin-bottom:12px}
.fx-leak-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
.fx-leak{display:block;text-decoration:none;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:12px;padding:12px 14px;
  backdrop-filter:blur(4px);transition:transform .25s,background .25s;opacity:0;transform:translateY(16px) scale(.97);animation:fx-pop .6s forwards}
.fx-leak:hover{transform:translateY(-3px);background:rgba(255,255,255,.14)}
.fx-leak b{display:flex;align-items:center;gap:8px;font-size:15px}.fx-leak>span{display:block;font-size:13px;opacity:.85;margin-top:4px}
.fx-num{flex:none;width:26px;height:26px;border-radius:50%;display:grid;place-items:center;font-size:13px;background:linear-gradient(135deg,#f7b733,#fc4a1a);box-shadow:0 0 0 0 rgba(252,74,26,.6);animation:fx-ring 2.2s infinite}
@keyframes fx-pop{to{opacity:1;transform:none}}
@keyframes fx-ring{0%{box-shadow:0 0 0 0 rgba(252,74,26,.6)}70%{box-shadow:0 0 0 12px rgba(252,74,26,0)}100%{box-shadow:0 0 0 0 rgba(252,74,26,0)}}
.fx-ready h2.fx-h{position:relative;padding-bottom:6px}
.fx-ready h2.fx-h::after{content:"";position:absolute;left:0;bottom:0;height:3px;width:0;border-radius:2px;background:linear-gradient(90deg,#f7b733,#fc4a1a,#c33ee0,#257de0);transition:width 1s .15s cubic-bezier(.2,.7,.2,1)}
.fx-ready h2.fx-h.fx-in::after{width:72px}
.fx-ready .tile{transition:transform .3s,box-shadow .3s}.fx-ready .tile:hover{transform:translateY(-3px);box-shadow:0 12px 28px -14px rgba(0,0,0,.4)}
.fx-ready .tile .v{background:linear-gradient(90deg,var(--text),var(--accent));-webkit-background-clip:text;background-clip:text;color:transparent}
.fx-crit{position:relative;border-color:#e5484d !important;animation:fx-glow 2.4s ease-in-out infinite}
@keyframes fx-glow{0%,100%{box-shadow:0 0 0 0 rgba(229,72,77,0)}50%{box-shadow:0 0 0 4px rgba(229,72,77,.18),0 0 26px -4px rgba(229,72,77,.45)}}
.fx-badge{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:999px;font-size:11.5px;font-weight:700;vertical-align:middle;white-space:nowrap}
.fx-badge.good{background:color-mix(in srgb,var(--good) 18%,transparent);color:var(--good);border:1px solid color-mix(in srgb,var(--good) 45%,transparent)}
.fx-badge.bad{background:color-mix(in srgb,var(--bad) 15%,transparent);color:var(--bad);border:1px solid color-mix(in srgb,var(--bad) 45%,transparent);animation:fx-blink 1.8s ease-in-out infinite}
@keyframes fx-blink{50%{opacity:.55}}
.fx-ready .fx-draw path[fill="none"]{stroke-dasharray:var(--len);stroke-dashoffset:var(--len)}
.fx-ready .fx-draw.fx-in path[fill="none"]{transition:stroke-dashoffset 1.8s cubic-bezier(.3,.6,.2,1);stroke-dashoffset:0}
.fx-ready .fx-draw circle{opacity:0;transition:opacity .4s 1.4s}.fx-ready .fx-draw.fx-in circle{opacity:1}
.fx-ready .fx-arrows .arrow,.fx-ready .fx-arrows line[marker-end]{opacity:0;transform:scale(.6);transform-box:fill-box;transform-origin:center;transition:opacity .5s .4s,transform .6s .4s cubic-bezier(.2,1.4,.4,1)}
.fx-ready .fx-arrows.fx-in .arrow,.fx-ready .fx-arrows.fx-in line[marker-end]{opacity:1;transform:none}
.fx-ready .fx-arrows.fx-in .arrow:nth-of-type(2),.fx-ready .fx-arrows.fx-in line[marker-end]:nth-of-type(2){transition-delay:.9s}
.fx-ready .bars>div>div{transform:scaleY(0);transform-origin:bottom;transition:transform .8s cubic-bezier(.2,.8,.2,1)}
.fx-ready .bars.fx-in>div>div{transform:none}
@media (prefers-reduced-motion: reduce){.fx-leak,.fx-num,.fx-crit,.fx-badge.bad{animation:none;opacity:1;transform:none}}
`;

const reduce = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function css() {
  if (document.getElementById("fx-css")) return;
  const s = document.createElement("style"); s.id = "fx-css"; s.textContent = CSS; document.head.appendChild(s);
}

function observer(cb, threshold = 0.15) {
  if (!("IntersectionObserver" in window)) return { observe: (el) => cb(el) };
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { cb(e.target); io.unobserve(e.target); } }), { threshold, rootMargin: "0px 0px -40px 0px" });
  return io;
}

// "62%", "1.25", "1221" -> animate from 0 to the value, keeping decimals and suffix.
function countUp(el) {
  const m = /^(\D*)(-?\d+(?:\.\d+)?)(.*)$/.exec(el.textContent.trim()); if (!m) return;
  const [, pre, num, suf] = m, target = +num, dec = (num.split(".")[1] || "").length, t0 = performance.now(), dur = 1300;
  const step = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = pre + (target * e).toFixed(dec) + suf; if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

function firstSentence(text) { const s = text.replace(/\s+/g, " ").trim(); const m = /^(.{20,160}?[.!?])\s/.exec(s + " "); return m ? m[1] : s.slice(0, 140) + (s.length > 140 ? "…" : ""); }

// The first three "What to work on" cards become the hero.
function leaksHero(root) {
  if (root.querySelector(".fx-leaks")) return;
  const h = [...root.querySelectorAll("h2")].find((x) => /what to work on/i.test(x.textContent)); if (!h) return;
  const cards = []; let n = h.nextElementSibling;
  while (n && n.tagName !== "H2" && cards.length < 3) { if (n.classList.contains("card") && n.querySelector("h3")) cards.push(n); n = n.nextElementSibling; }
  if (!cards.length) return;
  cards.forEach((c, i) => { c.id = c.id || `fx-leak-${i + 1}`; if (i === 0) c.classList.add("fx-crit"); });
  const box = document.createElement("section"); box.className = "fx-leaks";
  box.innerHTML = `<h2>Your ${cards.length === 1 ? "biggest leak" : `${cards.length} biggest leaks`}</h2><div class="fx-sub">Where the most points go, weighted toward your recent games. Click one to jump to the detail.</div><div class="fx-leak-grid">${cards.map((c, i) => {
    const title = c.querySelector("h3").textContent.replace(/^\s*\d+\.\s*/, "");
    const body = c.querySelector("h3 + div")?.textContent || "";
    return `<a class="fx-leak" href="#${c.id}" style="animation-delay:${0.15 + i * 0.15}s"><b><span class="fx-num">${i + 1}</span>${esc(title)}</b><span>${esc(firstSentence(body))}</span></a>`;
  }).join("")}</div>`;
  const tiles = root.querySelector(".tiles");
  (tiles || h).insertAdjacentElement(tiles ? "afterend" : "beforebegin", box);
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function badges(root) {
  for (const td of root.querySelectorAll("td.up, td.down")) {
    if (td.querySelector(".fx-badge")) continue;
    const t = td.textContent.trim().toLowerCase();
    const good = /fixed|improving/.test(t), bad = /worse|new/.test(t);
    if (!good && !bad) continue;
    td.innerHTML = `<span class="fx-badge ${good ? "good" : "bad"}">${good ? (/fixed/.test(t) ? "✓ fixed" : "↗ improving") : (/new/.test(t) ? "⚠ new" : "↘ getting worse")}</span>`;
  }
  for (const li of root.querySelectorAll("li.down")) if (!li.querySelector(".fx-badge")) li.insertAdjacentHTML("beforeend", ` <span class="fx-badge bad">watch</span>`);
  for (const h3 of root.querySelectorAll(".card h3")) {
    if (/mostly stopped|fixed/i.test(h3.textContent) && !h3.querySelector(".fx-badge")) h3.insertAdjacentHTML("beforeend", ` <span class="fx-badge good">✓ fixed</span>`);
  }
}

export function enhanceReport(root) {
  if (!root || root.dataset.fx) return;
  root.dataset.fx = "1";
  css();
  leaksHero(root);
  badges(root);
  if (reduce()) return;
  root.classList.add("fx-ready");
  const reveal = observer((el) => el.classList.add("fx-in"));
  for (const el of root.querySelectorAll(".card, .tablewrap, .board, .chart, .fx-leaks ~ .cols, .boards > *")) { if (!el.closest(".fx-leaks")) { el.classList.add("fx-reveal"); reveal.observe(el); } }
  for (const h of root.querySelectorAll("h2")) { if (!h.closest(".fx-leaks")) { h.classList.add("fx-h"); reveal.observe(h); } }
  for (const c of root.querySelectorAll(".chart")) {
    c.querySelectorAll('path[fill="none"]').forEach((p) => { try { p.style.setProperty("--len", Math.ceil(p.getTotalLength()) + 1); } catch { p.style.setProperty("--len", 3000); } });
    c.classList.add("fx-draw"); reveal.observe(c);
  }
  for (const b of root.querySelectorAll(".board, .lp-board")) { b.classList.add("fx-arrows"); reveal.observe(b); }
  for (const b of root.querySelectorAll(".bars")) reveal.observe(b);
  const counter = observer((el) => countUp(el), 0.6);
  root.querySelectorAll(".tile .v").forEach((el) => counter.observe(el));
}
