"""The result as one self-contained HTML page."""
import html
import numpy as np
from features import AREAS, FEATURES, NAMES

CSS = """:root{--bg:#f6f5f1;--card:#fff;--fg:#1e211f;--fg2:#616964;--line:#dfe1da;--you:#1f6f54;--leg:#b5651d;--soft:#e5f0ea}
@media(prefers-color-scheme:dark){:root{--bg:#131614;--card:#1b1f1d;--fg:#e6eae7;--fg2:#9ea8a2;--line:#2e3531;--you:#6cc7a3;--leg:#e5a05c;--soft:#1d2f28}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:820px;margin:0 auto;padding:32px 16px 72px}
h1{font-size:32px;line-height:1.15;margin:4px 0 8px}h2{font-size:20px;margin:36px 0 10px}p{max-width:66ch;margin:0 0 12px}.sub{color:var(--fg2);font-size:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px}.row{display:grid;grid-template-columns:170px 1fr 48px;gap:12px;align-items:center;margin:9px 0;font-size:15px}
.bar{height:12px;border-radius:0 4px 4px 0;background:var(--line);min-width:2px}.row.top .bar{background:var(--you)}.row.top{font-weight:600}.num{text-align:right;font-variant-numeric:tabular-nums}
.parts{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}.parts p{margin:4px 0 0;font-size:15px}.who{font-size:19px}
li{margin:8px 0;max-width:66ch}.d{display:grid;grid-template-columns:minmax(120px,240px) 1fr;gap:14px;align-items:center;font-size:14px;margin:4px 0;min-height:26px}
svg{display:block;width:100%;height:26px;overflow:visible}.key{display:flex;gap:18px;font-size:14px;margin:0 0 10px;flex-wrap:wrap}.key i{display:inline-block;width:11px;height:11px;border-radius:50%;margin-right:6px}
table{border-collapse:collapse;width:100%;font-size:14px}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}.scroll{overflow-x:auto}summary{cursor:pointer;color:var(--fg2)}
@media(max-width:560px){.row{grid-template-columns:128px 1fr 42px}.d{grid-template-columns:128px 1fr}}"""


VERBS = {"gambles": "gamble", "gives": "give", "opens": "open", "brings": "bring", "keeps": "keep", "puts": "put", "castles": "castle", "gets": "get", "avoids": "avoid",
         "throws": "throw", "leaves": "leave", "aims": "aim", "pushes": "push", "takes": "take", "plays": "play", "captures": "capture", "resolves": "resolve", "trades": "trade",
         "heads": "head", "finishes": "finish", "goes": "go", "lets": "let", "moves": "move", "pulls": "pull", "fianchettoes": "fianchetto", "loses": "lose", "regroups": "regroup"}


def _second(t):
    """Third person to second person: 'keeps the queens on' -> 'keep the queens on'."""
    parts = [" ".join(VERBS.get(w, w) if i < 2 else w for i, w in enumerate(c.split())) for c in t.split(" and ")]
    return " and ".join(parts).replace(" loses ", " lose ").replace("never castles", "never castle").replace(", plays", ", play").replace("on their own side", "on your own side").replace("your king", "the king")


def page(user, r, p, L, reasons, fmt):
    e = html.escape; zl = {k: np.array(v) for k, v in p["legends"]["z"].items()}; z = r["z"]
    a, b = r["order"][:2]; name = lambda k: L[k][0]; sure = r["wins"][a]
    close = r["sim"][a] < 0.3; tie = sure < 0.7
    last = lambda k: name(k).split()[-1]
    ar = r["areas"]; at, de = ar["attack"]["order"][0], ar["defence"]["order"][0]
    if close: head = "You don't play much like any of them"
    elif tie: head = f"Overall you're between {last(a)} and {last(b)}"
    else: head = f"You play most like {name(a)}"
    lead = f"You attack like {last(at)} and defend like {last(de)}. "
    lead += f"Overall the nearest is {name(a)}, but the likeness is weak." if close else f"Overall {name(a)} is just ahead of {name(b)}, too close to call." if tie else f"Overall you are closest to {name(a)}: {L[a][2][0].lower() + L[a][2][1:]}."
    v = p.get("validation", {}).get("200", [0, 0])
    why = "".join(f"<li><b>{'You ' + e(_second(FEATURES[NAMES[i]][1 if z[i] > 0 else 2]))}.</b> {e(FEATURES[NAMES[i]][0])}: you {fmt(NAMES[i], r['mean'][i])}, players at your rating {fmt(NAMES[i], r['center'][i])}.</li>" for i in reasons(z, zl[a]))
    diff = "".join(f"<li>{e(FEATURES[NAMES[i]][0])}: you are {'above' if z[i] > 0 else 'below'} your group, {e(name(a).split()[-1])} is {'above' if zl[a][i] > 0 else 'below'} most legends.</li>" for i in reasons(z, zl[a], -1, 3))
    mx = max(r["sim"][a], .01)
    bars = "".join(f"<div class='row{' top' if k == a else ''}'><span>{e(name(k))}</span><div class='bar' style='width:{max(0, r['sim'][k]) / mx * 100:.0f}%'></div><span class='num'>{r['sim'][k]:.2f}</span></div>" for k in r["order"][:8])
    x = lambda t: 50 + max(-3, min(3, t)) / 3 * 46
    dots = "".join(f"<div class='d'><span>{e(FEATURES[NAMES[i]][0])}</span><svg role='img' aria-label='You {z[i]:+.1f}, {e(name(a))} {zl[a][i]:+.1f}'><title>You {z[i]:+.1f}, {e(name(a))} {zl[a][i]:+.1f}</title><line x1='4%' x2='96%' y1='13' y2='13' stroke='var(--line)'/><line x1='50%' x2='50%' y1='3' y2='23' stroke='var(--fg2)'/><circle cx='{x(zl[a][i]):.1f}%' cy='13' r='6' fill='var(--leg)' stroke='var(--card)' stroke-width='2'/><circle cx='{x(z[i]):.1f}%' cy='13' r='6' fill='var(--you)' stroke='var(--card)' stroke-width='2'/></svg></div>" for i in np.argsort(-abs(z)))
    tab = "".join(f"<tr><td>{e(FEATURES[k][0])}</td><td>{fmt(k, r['mean'][i])}</td><td>{fmt(k, r['center'][i])}</td><td>{fmt(k, p['legends']['avg'][a][i])}</td><td>{fmt(k, p['legends']['center'][i])}</td></tr>" for i, k in enumerate(NAMES))
    parts = ""
    for key, (title, fs) in AREAS.items():
        q = r["areas"][key]; ix = [NAMES.index(f) for f in fs]; n1, n2 = q["order"][:2]; tied = q["wins"][n1] < 0.7
        rs = [ix[j] for j in reasons(z[ix], zl[n1][ix], 1, 2)]
        txt = " and ".join(FEATURES[NAMES[i]][1 if z[i] > 0 else 2] for i in rs)
        who = last(n1) + (f" or {last(n2)}" if tied else "")
        parts += f"<div class='card'><div class='sub'>{e(title)}</div><b class='who'>{e(who)}</b><p>{e('Like them, you ' + _second(txt) + '.') if rs else 'No habit stands out here. You are close to average for your rating.'}</p></div>"
    op = r["one_pool"]
    hv = f"<li>The overall match is the average of the four parts. Pooling every habit instead gives {e(name(op))}{' as well' if op == a else ', and is just as accurate on the legends'}.</li>"
    if r.get("halves"):
        o, n = r["halves"]; hv += f"<li>Your older games alone give {e(name(o[0]))} first, your newer ones {e(name(n[0]))}.</li>"
    return f"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{e(user)}: which legend do you play like?</title><style>{CSS}</style></head><body><main>
<div class="sub">{e(user)}, {r['n']} games</div><h1>{e(head)}</h1><p>{e(lead)}</p>
<h2>Part by part</h2><div class="parts">{parts}</div>
<h2>Overall: how close each legend is</h2><div class="card">{bars}</div><p class="sub" style="margin-top:8px">1 means the same unusual habits, 0 means nothing in common.</p>
<h2>What you share with {e(name(a))}</h2><ul>{why or '<li>No single habit stands out for both of you.</li>'}</ul>{f'<h2>Where you differ</h2><ul>{diff}</ul>' if diff else ''}
<h2>How sure this is</h2><ul><li>{e(name(a))} comes first in {100 * sure:.0f}% of 500 reruns on a random redraw of your games. {e(name(b))} comes first in {100 * r['wins'][b]:.0f}%.</li>{hv}
<li>The similarity is {r['sim'][a]:.2f}. For a typical club player the nearest legend scores about {p['peers']['typical_top']:.2f}.</li>
<li>The method names the right legend from 200 games it hasn't seen {100 * v[0]:.0f}% of the time. Guessing would get 6%.</li></ul>
<h2>Every habit</h2><div class="card"><div class="key"><span><i style="background:var(--you)"></i>You, against players at your rating</span><span><i style="background:var(--leg)"></i>{e(name(a))}, against the other legends</span></div>{dots}</div>
<p class="sub" style="margin-top:8px">The middle line is average. Dots further right do more of it.</p>
<details><summary>See the numbers</summary><div class="scroll"><table><tr><th>Per game</th><th>You</th><th>Your group</th><th>{e(name(a))}</th><th>Middle legend</th></tr>{tab}</table></div></details>
<h2>How it works</h2><p>Your habits are compared with what is normal around your rating ({r['rating']}) and speed, measured on {r['pop_games']:,} random Lichess games. Each legend's are compared with the other {len(L) - 1} legends. The match is the legend who is unusual in the same ways as you. It measures style, not strength. Clock times and piece sacrifices are left out: old games have no clock times, and below master level most lost pieces are accidents, not sacrifices.</p></main></body></html>"""
