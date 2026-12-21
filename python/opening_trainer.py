#!/usr/bin/env python3
"""
opening_trainer.py - build a self-contained HTML practice page for a player's own openings.

  python3 opening_trainer.py USERNAME --input games.pgn --out trainer.html

For each opening it builds a tree from the player's own games: the opponent replies they actually
met (with how often) and Stockfish's best replies. In every position where it's the player's move,
every legal move is graded by Stockfish beforehand, so the page needs no engine and no internet.
While you play, it tells you when you reach a position where you went wrong in real games, grades
each move (best / good / inaccuracy / mistake / blunder), shows the better move and the engine line.

Openings (built in, chosen from the player's games):
  * Danish Gambit as White: games that start 1.e4 e5 2.d4
  * King's Indian setup as Black: games where Black plays ...g6 and ...Bg7 early
    (against 1.d4 this is the King's Indian; against 1.e4 the same setup is called the Pirc/Modern)
"""
from __future__ import annotations

import concurrent.futures as cf
import html
import json
import sys

import chess
import chess.engine
import chess.svg

import lichess_coach as lc

MAX_PLY = 22          # tree depth from the player's games (11 moves each)
GRADE_DEPTH = 12      # Stockfish depth when grading every legal move
OPP_DEPTH = 14        # Stockfish depth for the toughest opponent reply
SINGLE_MAX_PLY = 10   # positions seen in only one game are kept up to this ply


def key_of(board_or_fen):
    fen = board_or_fen.fen() if isinstance(board_or_fen, chess.Board) else board_or_fen
    return " ".join(fen.split()[:4])


OPENINGS = {
    "danish": {
        "title": "Danish Gambit", "color": "white",
        "blurb": "Your games as White that start 1.e4 e5 2.d4.",
        "select": lambda g: g["white"] and g["sans"][:3] == ["e4", "e5", "d4"],
    },
    "kid": {
        "title": "King's Indian setup", "color": "black",
        "blurb": "Your games as Black with ...g6 and ...Bg7 in the first moves. Against 1.d4 that's the King's Indian; "
                 "against 1.e4 the same setup is called the Pirc or Modern.",
        "select": lambda g: (not g["white"]) and "g6" in g["sans"][1:12:2] and "Bg7" in g["sans"][1:16:2],
    },
}


def _grade_worker(args):
    sf, fen, depth = args
    eng = chess.engine.SimpleEngine.popen_uci(sf)
    eng.configure({"Threads": 1, "Hash": 64})
    try:
        b = chess.Board(fen)
        n = b.legal_moves.count()
        infos = eng.analyse(b, chess.engine.Limit(depth=depth), multipv=n)
        out = []
        for info in infos:
            pv = info.get("pv", [])
            if not pv:
                continue
            out.append({"uci": pv[0].uci(), "cp": lc.score_to_cp(info["score"]), "pv": [m.uci() for m in pv[:8]]})
        return out
    finally:
        eng.quit()


def _best_worker(args):
    sf, fen, depth = args
    eng = chess.engine.SimpleEngine.popen_uci(sf)
    eng.configure({"Threads": 1, "Hash": 64})
    try:
        b = chess.Board(fen)
        info = eng.analyse(b, chess.engine.Limit(depth=depth))
        pv = info.get("pv", [])
        return {"uci": pv[0].uci() if pv else None, "cp": lc.score_to_cp(info["score"]), "pv": [m.uci() for m in pv[:8]]}
    finally:
        eng.quit()


def build_tree(games, user_white, sf, cache, workers):
    """nodes: key -> node. User nodes get every legal move graded; opponent nodes get real replies + engine best."""
    nodes = {}
    hist = {}  # key -> {"games": set, "moves": Counter, "cls": {san: Counter}, "examples": {san: [...]}}
    for g in games:
        board = chess.Board()
        user_moves = {m["ply"]: m for m in g["moves"]}
        for i, u in enumerate(g["ucis"][:MAX_PLY]):
            k = key_of(board)
            mv = chess.Move.from_uci(u)
            san = board.san(mv)
            h = hist.setdefault(k, {"fen": board.fen(), "games": set(), "moves": lc.collections.Counter(),
                                    "cls": lc.collections.defaultdict(lc.collections.Counter),
                                    "examples": lc.collections.defaultdict(list), "ply": i})
            h["games"].add(g["id"])
            h["moves"][u] += 1
            m = user_moves.get(i + 1)
            if m is not None:
                h["cls"][u][m["cls"] or "ok"] += 1
                if m["cls"] in ("mistake", "blunder") and len(h["examples"][u]) < 3:
                    h["examples"][u].append(f"https://lichess.org/{g['id']}/{'white' if g['white'] else 'black'}#{i + 1}")
            board.push(mv)
        k = key_of(board)
        hist.setdefault(k, {"fen": board.fen(), "games": {g["id"]}, "moves": lc.collections.Counter(),
                            "cls": lc.collections.defaultdict(lc.collections.Counter),
                            "examples": lc.collections.defaultdict(list), "ply": min(len(g["ucis"]), MAX_PLY)})

    # keep positions seen in 2+ games, plus single-game positions in the first moves
    hist = {k: h for k, h in hist.items() if len(h["games"]) >= 2 or h["ply"] <= SINGLE_MAX_PLY}

    def is_user_turn(fen):
        return (chess.Board(fen).turn == chess.WHITE) == user_white

    # engine best at opponent nodes
    opp_keys = [k for k, h in hist.items() if not is_user_turn(h["fen"]) and not chess.Board(h["fen"]).is_game_over()]
    todo = [k for k in opp_keys if cache.get(f"tb:{OPP_DEPTH}:{k}") is None]
    if todo:
        print(f"  engine replies for {len(todo)} opponent positions ...", file=sys.stderr)
        with cf.ProcessPoolExecutor(max_workers=workers) as ex:
            for k, res in zip(todo, ex.map(_best_worker, [(sf, hist[k]["fen"], OPP_DEPTH) for k in todo])):
                cache.put(f"tb:{OPP_DEPTH}:{k}", res)
        cache.save()
    user_fens = {k: h["fen"] for k, h in hist.items() if is_user_turn(h["fen"])}
    for k in opp_keys:
        best = cache.get(f"tb:{OPP_DEPTH}:{k}")
        if best and best["uci"]:
            b = chess.Board(hist[k]["fen"])
            b.push_uci(best["uci"])
            ck = key_of(b)
            if ck not in hist and not b.is_game_over():
                user_fens[ck] = b.fen()
    # grade every legal move at user nodes
    user_fens = {k: f for k, f in user_fens.items() if not chess.Board(f).is_game_over()}
    todo = [k for k in user_fens if cache.get(f"tg:{GRADE_DEPTH}:{k}") is None]
    if todo:
        print(f"  grading every legal move in {len(todo)} of your positions ...", file=sys.stderr)
        with cf.ProcessPoolExecutor(max_workers=workers) as ex:
            for i, (k, res) in enumerate(zip(todo, ex.map(_grade_worker, [(sf, user_fens[k], GRADE_DEPTH) for k in todo])), 1):
                cache.put(f"tg:{GRADE_DEPTH}:{k}", res)
                if i % 50 == 0:
                    print(f"    {i}/{len(todo)}", file=sys.stderr)
                    cache.save()
        cache.save()

    sgn = 1 if user_white else -1
    all_keys = set(hist) | set(user_fens)
    for k in all_keys:
        fen = hist[k]["fen"] if k in hist else user_fens[k]
        b = chess.Board(fen)
        h = hist.get(k)
        node = {"fen": fen, "games": len(h["games"]) if h else 0}
        if b.is_game_over():
            node["over"] = True
            nodes[k] = node
            continue
        if is_user_turn(fen):
            graded = cache.get(f"tg:{GRADE_DEPTH}:{k}") or []
            if not graded:
                continue
            best_cp = sgn * graded[0]["cp"]
            wp_best = lc.win_pct(best_cp)
            moves = []
            for gm in graded:
                mv = chess.Move.from_uci(gm["uci"])
                cp = sgn * gm["cp"]
                drop = max(0.0, wp_best - lc.win_pct(cp))
                b2 = b.copy()
                san = b2.san(mv)
                b2.push(mv)
                pv = gm["pv"]
                reply = None
                if len(pv) > 1:
                    try:
                        rm = chess.Move.from_uci(pv[1])
                        if rm in b2.legal_moves:
                            reply = {"uci": rm.uci(), "san": b2.san(rm)}
                    except ValueError:
                        pass
                line = ""
                keep = pv if (not moves or (h and h["moves"].get(gm["uci"]))) else []
                try:
                    line = b.variation_san([chess.Move.from_uci(x) for x in keep])
                except Exception:
                    pass
                mine = h["moves"].get(gm["uci"], 0) if h else 0
                cls_counts = dict(h["cls"].get(gm["uci"], {})) if h else {}
                mv_d = {"u": gm["uci"], "s": san, "d": round(drop, 1), "c": lc.classify(drop) or ("best" if drop < 1 else "good"),
                        "n": key_of(b2)}
                if line:
                    mv_d["l"] = line
                if reply:
                    mv_d["r"] = reply
                if mine:
                    mv_d["m"] = mine
                ex = h["examples"].get(gm["uci"], []) if h else []
                if ex:
                    mv_d["ex"] = ex
                moves.append(mv_d)
            node["user"] = True
            node["moves"] = moves
            node["eval"] = best_cp
            if h:
                errs = sum(v for u, cc in h["cls"].items() for c, v in cc.items() if c in ("mistake", "blunder"))
                node["trouble"] = errs
        else:
            replies = []
            if h:
                for u, cnt in h["moves"].most_common():
                    mv = chess.Move.from_uci(u)
                    b2 = b.copy()
                    san = b2.san(mv)
                    b2.push(mv)
                    replies.append({"u": u, "s": san, "cnt": cnt, "n": key_of(b2)})
            best = cache.get(f"tb:{OPP_DEPTH}:{k}")
            if best and best["uci"]:
                mv = chess.Move.from_uci(best["uci"])
                b2 = b.copy()
                san = b2.san(mv)
                b2.push(mv)
                node["best"] = {"u": best["uci"], "s": san, "n": key_of(b2)}
            node["replies"] = replies
        nodes[k] = node
    return nodes


def trouble_spots(nodes, limit=8):
    spots = []
    for k, n in nodes.items():
        if not n.get("user") or not n.get("trouble"):
            continue
        bad = [m for m in n["moves"] if m.get("m") and m["c"] in ("mistake", "blunder")]
        if not bad:
            continue
        worst = max(bad, key=lambda m: m["m"] * m["d"])
        spots.append({"k": k, "games": n["games"], "times": worst["m"], "move": worst["s"], "drop": worst["d"],
                      "best": n["moves"][0]["s"], "score": worst["m"] * worst["d"]})
    spots.sort(key=lambda s: -s["score"])
    return spots[:limit]


PAGE = r"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Opening practice: __USER__</title>
<style>
:root{--bg:#f7f7f5;--surface:#fff;--text:#191919;--text2:#5f5f5f;--border:#deded9;--light:#f0d9b5;--dark:#b58863;--accent:#257de0;
--best:#008a17;--good:#4c9a2a;--inacc:#c58a00;--mistake:#e46a1b;--blunder:#d03b3b;--hl:rgba(37,125,224,.45);--last:rgba(255,214,0,.45)}
@media (prefers-color-scheme: dark){:root{--bg:#121212;--surface:#1c1c1c;--text:#efefef;--text2:#a0a0a0;--border:#333;--accent:#338ced;
--best:#0aac23;--good:#5cb83a;--inacc:#d9a21b;--mistake:#ef7a2f;--blunder:#eb6263}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1100px;margin:0 auto;padding:20px 16px 50px}h1{font-size:24px;margin:0 0 2px}.sub{color:var(--text2);font-size:13.5px}
.top{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:14px 0}
button,select{font:inherit;padding:6px 12px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text);cursor:pointer}
button.on{background:var(--accent);color:#fff;border-color:var(--accent)}label{font-size:14px;color:var(--text2)}
.wrap{display:grid;grid-template-columns:minmax(280px,520px) 1fr;gap:18px}@media(max-width:820px){.wrap{grid-template-columns:1fr}}
#board{width:100%;aspect-ratio:1;user-select:none;touch-action:manipulation;border-radius:6px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.2)}
#board svg{width:100%;height:100%;display:block}.card{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:12px}
.card h3{margin:0 0 6px;font-size:15px}.warn{border-color:var(--mistake);background:color-mix(in srgb,var(--mistake) 10%,var(--surface))}
.grade{font-weight:700}.best{color:var(--best)}.good{color:var(--good)}.inaccuracy{color:var(--inacc)}.mistake{color:var(--mistake)}.blunder{color:var(--blunder)}
#moves{font-variant-numeric:tabular-nums;line-height:1.9}#moves span{padding:1px 4px;border-radius:4px}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:3px;vertical-align:middle}
table{border-collapse:collapse;width:100%;font-size:13.5px}td,th{padding:4px 6px;border-bottom:1px solid var(--border);text-align:left}th{color:var(--text2);font-weight:600}
a{color:var(--accent)}.stats{display:flex;gap:16px;flex-wrap:wrap}.stats div b{font-size:20px;display:block}
</style></head><body><main>
<h1>Opening practice: __USER__</h1>
<div class="sub">Play your openings against the replies your real opponents chose, and see where you went wrong before. Every legal move in these positions was graded by Stockfish beforehand, so this page works offline.</div>
<div class="top">
  <span id="opbtns"></span>
  <label>Opponent <select id="mode"><option value="real">plays like your real opponents</option><option value="mix">mixes real replies and engine moves</option><option value="best">plays the engine's best reply</option></select></label>
  <label id="firstwrap">First move <select id="first"></select></label>
  <label><input type="checkbox" id="warn" checked> Warn me where I went wrong before</label>
</div>
<div class="wrap">
  <div><div id="board"></div>
    <div class="top"><button id="undo">Undo</button><button id="restart">Restart</button><button id="hint">Hint</button><button id="flip">Flip board</button></div>
  </div>
  <div>
    <div class="card" id="status"></div>
    <div class="card" id="feedback"><h3>How this works</h3><div>Make your move by clicking a piece and then its target square. After each move you see how good it was, what Stockfish prefers, and what you played here in your own games.</div></div>
    <div class="card"><h3>This run</h3><div class="stats" id="stats"></div><div id="moves" style="margin-top:8px"></div></div>
    <div class="card"><h3>Your trouble spots in this opening</h3><div class="sub" style="margin-bottom:6px">Positions from your games where you went wrong most. Click one to practise it.</div><div id="spots"></div></div>
  </div>
</div>
<div class="sub" style="margin-top:20px">Built from __NGAMES__ of your Lichess games (__DATES__). Grades: drop in win chance of 5, 10 or 15 points is an inaccuracy, mistake or blunder, as on Lichess. Stockfish depth __DEPTH__.</div>
</main>
<script>
const DATA = __DATA__;
const PIECES = __PIECES__;
const CLS_TEXT = {best:"Best move", good:"Good move", inaccuracy:"Inaccuracy", mistake:"Mistake", blunder:"Blunder"};
let op = Object.keys(DATA)[0], tree, userWhite, flipped=false;
let path = [];   // [{key, move (obj), by:'user'|'opp'}]
let cur, sel=null, lastMove=null, hintMove=null, offTree=null, run={moves:0, acc:[], cls:{}};

function winPct(cp){cp=Math.max(-10000,Math.min(10000,cp));return 50+50*(2/(1+Math.exp(-0.00368208*cp))-1)}
function moveAcc(drop){return Math.max(0,Math.min(100,103.1668*Math.exp(-0.04354*drop)-3.1669+1))}
function fenBoard(fen){const rows=fen.split(' ')[0].split('/');const b={};rows.forEach((r,ri)=>{let f=0;for(const ch of r){if(/\d/.test(ch))f+=+ch;else{b["abcdefgh"[f]+(8-ri)]=ch;f++}}});return b}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}

function render(){
  const node = cur ? tree.nodes[cur] : null;
  const fen = offTree ? offTree.fen : node.fen;
  const b = fenBoard(fen), S=45, white=!flipped ? userWhite : !userWhite;
  let s = `<svg viewBox="0 0 ${8*S} ${8*S}" xmlns="http://www.w3.org/2000/svg">`;
  const targets = new Set();
  if(sel && node && node.user && !offTree) node.moves.filter(m=>m.u.slice(0,2)===sel).forEach(m=>targets.add(m.u.slice(2,4)));
  for(let r=0;r<8;r++)for(let f=0;f<8;f++){
    const file = white? f : 7-f, rank = white? 7-r : r, sq="abcdefgh"[file]+(rank+1);
    const x=f*S,y=r*S, light=(file+rank)%2===1;
    s+=`<rect x="${x}" y="${y}" width="${S}" height="${S}" fill="var(${light?'--light':'--dark'})" data-sq="${sq}"/>`;
    if(lastMove && (lastMove.slice(0,2)===sq||lastMove.slice(2,4)===sq)) s+=`<rect x="${x}" y="${y}" width="${S}" height="${S}" fill="var(--last)" pointer-events="none"/>`;
    if(sel===sq) s+=`<rect x="${x}" y="${y}" width="${S}" height="${S}" fill="var(--hl)" pointer-events="none"/>`;
    if(f===0) s+=`<text x="${x+2}" y="${y+9}" font-size="8" fill="var(${light?'--dark':'--light'})" pointer-events="none">${rank+1}</text>`;
    if(r===7) s+=`<text x="${x+S-7}" y="${y+S-2}" font-size="8" fill="var(${light?'--dark':'--light'})" pointer-events="none">${"abcdefgh"[file]}</text>`;
    if(b[sq]) s+=`<g transform="translate(${x},${y})" pointer-events="none">${PIECES[b[sq]]}</g>`;
    if(targets.has(sq)) s+= b[sq] ? `<circle cx="${x+S/2}" cy="${y+S/2}" r="${S/2-2}" fill="none" stroke="var(--hl)" stroke-width="4" pointer-events="none"/>`
                                  : `<circle cx="${x+S/2}" cy="${y+S/2}" r="7" fill="var(--hl)" pointer-events="none"/>`;
  }
  if(hintMove){const [a,c]=[hintMove.slice(0,2),hintMove.slice(2,4)];const p=q=>{const file="abcdefgh".indexOf(q[0]),rank=+q[1]-1;const f=white?file:7-file,r=white?7-rank:rank;return[f*S+S/2,r*S+S/2]};const [x1,y1]=p(a),[x2,y2]=p(c);
    s+=`<defs><marker id="ah" markerWidth="4" markerHeight="4" refX="2" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 z" fill="#15a34a"/></marker></defs><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#15a34a" stroke-width="6" stroke-opacity=".8" marker-end="url(#ah)" pointer-events="none"/>`}
  s+="</svg>";
  document.getElementById('board').innerHTML=s;
  renderStatus(); renderMoves();
}

function renderStatus(){
  const el=document.getElementById('status'); const node=cur?tree.nodes[cur]:null;
  el.classList.remove('warn');
  if(offTree){el.innerHTML=`<h3>You've left the positions from your games</h3><div>${esc(offTree.msg)}</div><div style="margin-top:6px">Undo to try another move, or restart.</div>`;return}
  if(!node){el.innerHTML="<h3>Line ends here</h3>";return}
  if(node.over){el.innerHTML="<h3>Game over</h3>";return}
  if(node.user){
    let t=`<h3>Your move</h3><div>You reached this position in ${node.games} of your games.</div>`;
    const bad=node.moves.filter(m=>m.m && (m.c==='mistake'||m.c==='blunder'));
    if(document.getElementById('warn').checked && bad.length){
      el.classList.add('warn');
      const n=bad.reduce((a,m)=>a+m.m,0);
      t=`<h3>Careful: you went wrong here before</h3><div>In your games you reached this position ${node.games} times and played a mistake or blunder ${n} time${n>1?'s':''}. Take your time.</div>`;
    }
    el.innerHTML=t;
  } else el.innerHTML="<h3>Opponent is thinking…</h3>";
}

function renderMoves(){
  let h="";
  path.forEach((p,i)=>{const ply=p.ply; const num=ply%2===1?`${(ply+1)/2}. `:(i===0?`${ply/2}... `:"");
    const c=p.cls?`<span class="dot" style="background:var(--${p.cls==='inaccuracy'?'inacc':p.cls})"></span>`:"";
    h+=`${num}<span>${c}${esc(p.san)}</span> `});
  document.getElementById('moves').innerHTML=h||'<span class="sub">No moves yet.</span>';
  const acc=run.acc.length?(run.acc.reduce((a,b)=>a+b,0)/run.acc.length).toFixed(0)+"%":"–";
  const c=run.cls; document.getElementById('stats').innerHTML=`<div><b>${run.moves}</b>your moves</div><div><b>${acc}</b>accuracy</div><div><b>${(c.inaccuracy||0)}</b>inaccuracies</div><div><b>${(c.mistake||0)}</b>mistakes</div><div><b>${(c.blunder||0)}</b>blunders</div>`;
}

function plyOf(fen){const p=fen.split(' ');return (+p[5]-1)*2+(p[1]==='w'?1:2)}

function userMove(m){
  const node=tree.nodes[cur]; hintMove=null; sel=null;
  run.moves++; run.acc.push(moveAcc(m.d)); if(m.c!=='best'&&m.c!=='good') run.cls[m.c]=(run.cls[m.c]||0)+1;
  path.push({key:cur, san:m.s, u:m.u, cls:m.c, ply:plyOf(node.fen), by:'user'});
  lastMove=m.u;
  const best=node.moves[0];
  let fb=`<h3><span class="grade ${m.c}">${CLS_TEXT[m.c]}</span>: ${esc(m.s)}</h3>`;
  if(m.c!=='best') fb+=`<div>Stockfish prefers <b>${esc(best.s)}</b>${m.d>=1?` (your move costs ${m.d.toFixed(0)} points of win chance)`:''}. Line: ${esc(best.l)}</div>`;
  else fb+=`<div>Engine line: ${esc(m.l)}</div>`;
  const mine=node.moves.filter(x=>x.m).sort((a,b)=>b.m-a.m);
  if(mine.length){fb+=`<div style="margin-top:6px"><b>In your games here</b> (${node.games}):</div><table><tr><th>Move</th><th>Times</th><th>Grade</th><th></th></tr>`;
    mine.forEach(x=>{fb+=`<tr><td>${esc(x.s)}</td><td>${x.m}</td><td class="${x.c}">${CLS_TEXT[x.c]}</td><td>${(x.ex||[]).map((u,i)=>`<a href="${esc(u)}" target="_blank" rel="noopener">game ${i+1}</a>`).join(' ')}</td></tr>`});fb+="</table>"}
  document.getElementById('feedback').innerHTML=fb;
  const next=tree.nodes[m.n];
  if(next){cur=m.n; render(); if(!next.user && !next.over) setTimeout(oppMove,550); return}
  // left the tree: show the engine reply and stop
  offTree={fen:node.fen, msg: m.r ? `None of your games reached the position after ${m.s}. Stockfish would answer ${m.r.s}.${m.l?' Engine line: '+m.l:''}` : `None of your games reached the position after ${m.s}.`};
  offTree.fen=applyUci(node.fen,m.u); render();
}

function applyUci(fen,u){ // board-only move application for display
  const p=fen.split(' '), b=fenBoard(fen), from=u.slice(0,2), to=u.slice(2,4); let pc=b[from]; delete b[from];
  if(pc&&pc.toLowerCase()==='k'&&Math.abs("abcdefgh".indexOf(from[0])-"abcdefgh".indexOf(to[0]))===2){const r=from[1];if(to[0]==='g'){b['f'+r]=b['h'+r];delete b['h'+r]}else{b['d'+r]=b['a'+r];delete b['a'+r]}}
  if(pc&&pc.toLowerCase()==='p'&&from[0]!==to[0]&&!b[to]){delete b[to[0]+from[1]]}
  if(u.length>4) pc=(pc===pc.toUpperCase()?u[4].toUpperCase():u[4]);
  b[to]=pc; let rows=[];for(let r=8;r>=1;r--){let row="",e=0;for(const f of "abcdefgh"){const x=b[f+r];if(x){if(e){row+=e;e=0}row+=x}else e++}if(e)row+=e;rows.push(row)}
  p[0]=rows.join('/'); p[1]=p[1]==='w'?'b':'w'; return p.join(' ');
}

function oppMove(){
  const node=tree.nodes[cur]; if(!node||node.user||node.over) return;
  const mode=document.getElementById('mode').value; let pick=null;
  const first=document.getElementById('first').value;
  if(path.length===0 && first && !userWhite){pick=node.replies.find(r=>r.u===first)}
  const real=()=>{const tot=node.replies.reduce((a,r)=>a+r.cnt,0);if(!tot)return null;let x=Math.random()*tot;for(const r of node.replies){x-=r.cnt;if(x<=0)return r}return node.replies[0]};
  if(!pick){ if(mode==='best') pick=node.best||real(); else if(mode==='mix') pick=(Math.random()<0.5&&node.best)?node.best:(real()||node.best); else pick=real()||node.best; }
  if(!pick||!tree.nodes[pick.n]){document.getElementById('status').innerHTML="<h3>Line ends here</h3><div>Your games don't go further from this position. Restart or undo.</div>";return}
  path.push({key:cur, san:pick.s, u:pick.u, ply:plyOf(node.fen), by:'opp'}); lastMove=pick.u; cur=pick.n; render();
}

function start(k){
  tree=DATA[op]; userWhite=tree.color==='white'; path=[]; sel=null; lastMove=null; hintMove=null; offTree=null;
  cur=k||tree.root; run={moves:0,acc:[],cls:{}};
  document.getElementById('feedback').innerHTML=`<h3>${esc(tree.title)} as ${tree.color==='white'?'White':'Black'}</h3><div>${esc(tree.blurb)}</div><div style="margin-top:6px">${tree.ngames} of your games, ${tree.score}% score.</div>`;
  const fs=document.getElementById('first'), fw=document.getElementById('firstwrap');
  if(!userWhite){fw.style.display='';fs.innerHTML='<option value="">as your opponents played it</option>'+tree.nodes[tree.root].replies.map(r=>`<option value="${r.u}">1.${esc(r.s)} (${r.cnt} games)</option>`).join('')}else fw.style.display='none';
  renderSpots(); render();
  if(!tree.nodes[cur].user) setTimeout(oppMove,400);
}

function renderSpots(){
  document.getElementById('spots').innerHTML = tree.spots.length? '<table><tr><th>Position</th><th>You played</th><th>Better</th><th></th></tr>'+tree.spots.map((s,i)=>`<tr><td>${esc(s.line)}</td><td class="mistake">${esc(s.move)} ×${s.times}</td><td class="best">${esc(s.best)}</td><td><button data-spot="${i}">Practise</button></td></tr>`).join('')+'</table>' : '<span class="sub">No repeated trouble spots.</span>';
  document.querySelectorAll('[data-spot]').forEach(b=>b.onclick=()=>{const s=tree.spots[+b.dataset.spot]; start(s.k); path=s.path.map(p=>({...p})); renderMoves()});
}

document.getElementById('board').addEventListener('click',e=>{
  const node=cur?tree.nodes[cur]:null; if(!node||!node.user||offTree) return;
  const r=e.target.closest('[data-sq]'); if(!r) return; const sq=r.dataset.sq;
  if(sel){const mv=node.moves.filter(m=>m.u.slice(0,2)===sel&&m.u.slice(2,4)===sq); if(mv.length){userMove(mv.find(m=>m.u.length===4||m.u[4]==='q')||mv[0]);return}}
  const b=fenBoard(node.fen); const pc=b[sq]; sel=(pc && ((pc===pc.toUpperCase())===userWhite))?sq:null; render();
});
document.getElementById('undo').onclick=()=>{ if(offTree){offTree=null;path.pop();lastMove=path.length?path[path.length-1].u:null;render();return}
  while(path.length){const p=path.pop(); cur=p.key; if(p.by==='user') break} lastMove=path.length?path[path.length-1].u:null; hintMove=null; sel=null; render()};
document.getElementById('restart').onclick=()=>start();
document.getElementById('hint').onclick=()=>{const n=tree.nodes[cur]; if(n&&n.user&&!offTree){hintMove=n.moves[0].u; render()}};
document.getElementById('flip').onclick=()=>{flipped=!flipped;render()};
document.getElementById('warn').onchange=render;
document.getElementById('opbtns').innerHTML=Object.entries(DATA).map(([k,t])=>`<button data-op="${k}">${esc(t.title)} (${t.color==='white'?'White':'Black'})</button>`).join(' ');
document.querySelectorAll('[data-op]').forEach(b=>b.onclick=()=>{op=b.dataset.op;document.querySelectorAll('[data-op]').forEach(x=>x.classList.toggle('on',x===b));start()});
document.querySelector('[data-op]').classList.add('on'); start();
</script></body></html>"""


def spot_path(nodes, games, target_key):
    """Moves (from one of the player's games) that lead to a position, for the move list."""
    for g in games:
        b = chess.Board()
        out = []
        for i, u in enumerate(g["ucis"][:MAX_PLY]):
            if key_of(b) == target_key:
                return out
            mv = chess.Move.from_uci(u)
            out.append({"key": key_of(b), "san": b.san(mv), "u": u, "ply": i + 1,
                        "by": "user" if (b.turn == chess.WHITE) == g["white"] else "opp"})
            b.push(mv)
    return []


def main():
    ap = lc.build_arg_parser()
    ap.description = "Build an offline opening practice page from a player's own games."
    ap.add_argument("--trainer-out", default=None, help="output HTML for the trainer (default <username>-opening-practice.html)")
    a = ap.parse_args()
    d, c, meta, sf = lc.prepare(a)
    cache = lc.Cache(a.cache or a.out + ".cache.json")
    games = d["games"]
    data = {}
    for key, spec in OPENINGS.items():
        gs = [g for g in games if spec["select"](g)]
        if len(gs) < 5:
            print(f"Skipping {spec['title']}: only {len(gs)} games", file=sys.stderr)
            continue
        print(f"{spec['title']}: {len(gs)} games", file=sys.stderr)
        nodes = build_tree(gs, spec["color"] == "white", sf, cache, a.workers)
        root = key_of(chess.Board())
        spots = trouble_spots(nodes)
        for s in spots:
            s["path"] = spot_path(nodes, gs, s["k"])
            s["line"] = lc._fmt_line([p["san"] for p in s["path"]]) or "start"
        ids = {k: i for i, k in enumerate(nodes)}
        def nid(k):
            return ids.get(k, -1)
        for n_ in nodes.values():
            for m_ in n_.get("moves", []):
                m_["n"] = nid(m_["n"])
            for r_ in n_.get("replies", []):
                r_["n"] = nid(r_["n"])
            if "best" in n_:
                n_["best"]["n"] = nid(n_["best"]["n"])
        for s_ in spots:
            s_["k"] = nid(s_["k"])
            for p_ in s_["path"]:
                p_["key"] = nid(p_["key"])
        nodes = {ids[k]: v for k, v in nodes.items()}
        root = ids[root]
        data[key] = {"title": spec["title"], "color": spec["color"], "blurb": spec["blurb"], "root": root,
                     "ngames": len(gs), "score": round(lc.pct(sum(g["score"] for g in gs), len(gs))),
                     "nodes": nodes, "spots": spots}
        print(f"  {len(nodes)} positions, {sum(1 for n in nodes.values() if n.get('user'))} graded", file=sys.stderr)
    pieces = {k: v for k, v in chess.svg.PIECES.items()}
    out = a.trainer_out or f"{a.username}-opening-practice.html"
    page = (PAGE.replace("__USER__", html.escape(a.username))
            .replace("__NGAMES__", str(len(games)))
            .replace("__DATES__", f"{games[0]['date'][:10]} to {games[-1]['date'][:10]}")
            .replace("__DEPTH__", str(GRADE_DEPTH))
            .replace("__PIECES__", json.dumps(pieces))
            .replace("__DATA__", json.dumps(data, separators=(",", ":")).replace("</", "<\\/")))
    with open(out, "w", encoding="utf-8") as f:
        f.write(page)
    print(f"Wrote {out}", file=sys.stderr)


if __name__ == "__main__":
    main()
