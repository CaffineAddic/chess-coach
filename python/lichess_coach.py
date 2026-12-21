#!/usr/bin/env python3
"""
lichess_coach.py - analyse a Lichess player's games and write a coaching report.

Usage
  python3 lichess_coach.py USERNAME                      # download games from the Lichess API
  python3 lichess_coach.py USERNAME --input games.pgn    # use an exported PGN (or NDJSON) file
  python3 lichess_coach.py USERNAME --max 300 --out report.html

What it does
  * Loads the player's standard-chess games (Lichess API or an export file).
  * Uses Lichess's own engine evals where a game has them, and runs Stockfish
    locally on the rest (results are cached next to the report).
  * Scores every move the way Lichess does (win% drop -> inaccuracy / mistake /
    blunder, per-move accuracy, average centipawn loss).
  * Finds recurring weaknesses: errors by game phase, tactical motifs missed or
    allowed (hanging pieces, forks, pins, mates), time trouble, failed conversions,
    and openings that cost points.
  * Tracks change over time (month by month, and recent games vs earlier ones).
  * Writes one self-contained HTML report with recommendations, Lichess puzzle
    themes to train, openings to study and positions from the player's own games.

Requires: python-chess (pip install chess) and a Stockfish binary
(on PATH, /usr/games/stockfish, or --stockfish PATH).
"""
from __future__ import annotations

import argparse
import collections
import concurrent.futures as cf
import datetime as dt
import hashlib
import html
import io
import json
import math
import os
import shutil
import statistics
import sys
import urllib.request

import chess
import chess.engine
import chess.pgn
import chess.svg

# ----------------------------------------------------------------------------
# Scoring helpers (same formulas Lichess uses)
# ----------------------------------------------------------------------------

MATE_CP = 10000
START_EVAL = 20
PIECE_VAL = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
PHASES = ("opening", "middlegame", "endgame")


def win_pct(cp: float) -> float:
    cp = max(-MATE_CP, min(MATE_CP, cp))
    return 50 + 50 * (2 / (1 + math.exp(-0.00368208 * cp)) - 1)


def move_accuracy(wp_before: float, wp_after: float) -> float:
    a = 103.1668 * math.exp(-0.04354 * max(0.0, wp_before - wp_after)) - 3.1669
    return max(0.0, min(100.0, a + 1))  # +1 "uncertainty bonus" as on Lichess


def classify(drop: float) -> str | None:
    # Lichess: winning-chance drop of 0.3 / 0.2 / 0.1 on a -1..1 scale = 15 / 10 / 5 win% points
    if drop >= 15:
        return "blunder"
    if drop >= 10:
        return "mistake"
    if drop >= 5:
        return "inaccuracy"
    return None


def score_to_cp(score: chess.engine.PovScore) -> int:
    return score.white().score(mate_score=MATE_CP)


def game_accuracy(wps: list[float], color_white: bool) -> float | None:
    """Lichess-style game accuracy: volatility-weighted mean + harmonic mean of move accuracies.
    wps: win% from White's view for every position (start + after each ply)."""
    n = len(wps) - 1
    if n < 2:
        return None
    window = max(2, min(8, len(wps) // 10))
    windows = [wps[:window]] * max(0, window - 2) + [wps[i:i + window] for i in range(0, len(wps) - window + 1)]
    weights = [max(0.5, min(12.0, statistics.pstdev(w))) for w in windows]
    accs, ws = [], []
    for i in range(n):
        white_moved = i % 2 == 0
        if white_moved != color_white:
            continue
        before, after = wps[i], wps[i + 1]
        if not color_white:
            before, after = 100 - before, 100 - after
        accs.append(move_accuracy(before, after))
        ws.append(weights[i] if i < len(weights) else 1.0)
    if not accs:
        return None
    weighted = sum(a * w for a, w in zip(accs, ws)) / sum(ws)
    harmonic = len(accs) / sum(1 / max(a, 1.0) for a in accs)
    return (weighted + harmonic) / 2


# ----------------------------------------------------------------------------
# Loading games
# ----------------------------------------------------------------------------

def speed_from_tc(base: int, inc: int) -> str:
    est = base + 40 * inc
    if est < 30:
        return "ultraBullet"
    if est < 180:
        return "bullet"
    if est < 480:
        return "blitz"
    if est < 1500:
        return "rapid"
    return "classical"


def fetch_pgn(username: str, max_games: int, perf: str | None) -> str:
    q = f"max={max_games}&evals=true&clocks=true&opening=true"
    if perf:
        q += f"&perfType={perf}"
    url = f"https://lichess.org/api/games/user/{username}?{q}"
    req = urllib.request.Request(url, headers={"Accept": "application/x-chess-pgn", "User-Agent": "lichess-coach/1.0"})
    token = os.environ.get("LICHESS_TOKEN")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    print(f"Downloading up to {max_games} games for {username} ...", file=sys.stderr)
    with urllib.request.urlopen(req, timeout=600) as r:
        return r.read().decode("utf-8")


def parse_pgn_text(text: str, username: str) -> list[dict]:
    games, f = [], io.StringIO(text)
    while True:
        g = chess.pgn.read_game(f)
        if g is None:
            break
        rec = normalise_pgn_game(g, username)
        if rec:
            games.append(rec)
    return games


def normalise_pgn_game(g: chess.pgn.Game, username: str) -> dict | None:
    h = g.headers
    if h.get("Variant", "Standard") not in ("Standard", "From Position") or h.get("Variant") == "From Position":
        return None
    if "FEN" in h:
        return None
    u = username.lower()
    if h.get("White", "").lower() == u:
        white = True
    elif h.get("Black", "").lower() == u:
        white = False
    else:
        return None
    tc = h.get("TimeControl", "-")
    if tc in ("-", "") or "+" not in tc:
        return None  # correspondence / unlimited
    base, inc = (int(x) for x in tc.split("+"))
    nodes = list(g.mainline())
    if len(nodes) < 2:
        return None
    sans, ucis, clocks, evals = [], [], [], []
    board = g.board()
    have_evals = True
    for nd in nodes:
        sans.append(board.san(nd.move))
        ucis.append(nd.move.uci())
        board.push(nd.move)
        clocks.append(nd.clock())
        e = nd.eval()
        if e is None:
            if board.is_checkmate():
                evals.append(-MATE_CP if board.turn == chess.WHITE else MATE_CP)
            elif board.is_game_over():
                evals.append(0)
            else:
                have_evals = False
                evals.append(None)
        else:
            evals.append(score_to_cp(e))
    res = h.get("Result", "*")
    if res == "1-0":
        score = 1.0 if white else 0.0
    elif res == "0-1":
        score = 0.0 if white else 1.0
    elif res == "1/2-1/2":
        score = 0.5
    else:
        return None
    date = h.get("UTCDate", h.get("Date", "1970.01.01")).replace(".", "-")
    time_ = h.get("UTCTime", "00:00:00")
    gid = h.get("GameId") or h.get("Site", "").rsplit("/", 1)[-1]
    ev = h.get("Event", "").lower()
    opening = h.get("Opening", "Unknown")

    def num(x):
        try:
            return int(x)
        except (TypeError, ValueError):
            return None

    return {
        "id": gid,
        "date": f"{date}T{time_}",
        "rated": ev.startswith("rated") or "arena" in ev or "swiss" in ev,
        "speed": speed_from_tc(base, inc),
        "base": base, "inc": inc,
        "white": white,
        "opponent": h.get("Black" if white else "White"),
        "rating": num(h.get("WhiteElo" if white else "BlackElo")),
        "opp_rating": num(h.get("BlackElo" if white else "WhiteElo")),
        "score": score,
        "termination": h.get("Termination", "Normal"),
        "opening": opening,
        "family": opening.split(":")[0].strip(),
        "eco": h.get("ECO", "?"),
        "sans": sans, "ucis": ucis,
        "clocks": clocks if all(c is not None for c in clocks) else None,
        "evals": evals if have_evals else None,
        "eval_source": "lichess" if have_evals else None,
    }


def parse_ndjson_text(text: str, username: str) -> list[dict]:
    """Convert Lichess NDJSON export (pgnInJson=true) by reusing the PGN parser."""
    games = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        obj = json.loads(line)
        if "pgn" in obj:
            games += parse_pgn_text(obj["pgn"], username)
    return games


# ----------------------------------------------------------------------------
# Stockfish
# ----------------------------------------------------------------------------

def find_stockfish(path: str | None) -> str:
    for p in [path, shutil.which("stockfish"), "/usr/games/stockfish", "/usr/local/bin/stockfish", "/opt/homebrew/bin/stockfish"]:
        if p and os.path.exists(p):
            return p
    sys.exit("Stockfish not found. Install it (e.g. apt install stockfish / brew install stockfish) or pass --stockfish PATH.")


def _eval_game_worker(args):
    sf, ucis, depth = args
    eng = chess.engine.SimpleEngine.popen_uci(sf)
    eng.configure({"Threads": 1, "Hash": 64})
    board, out = chess.Board(), []
    try:
        for u in ucis:
            board.push_uci(u)
            if board.is_checkmate():
                out.append(-MATE_CP if board.turn == chess.WHITE else MATE_CP)
            elif board.is_game_over(claim_draw=False):
                out.append(0)
            else:
                out.append(score_to_cp(eng.analyse(board, chess.engine.Limit(depth=depth))["score"]))
    finally:
        eng.quit()
    return out


def _probe_worker(args):
    """For one error: engine best move in the position before it, and best reply after it."""
    sf, fen_before, played, think = args
    eng = chess.engine.SimpleEngine.popen_uci(sf)
    eng.configure({"Threads": 1, "Hash": 32})
    try:
        b = chess.Board(fen_before)
        i1 = eng.analyse(b, chess.engine.Limit(time=think))
        b.push_uci(played)
        if b.is_game_over():
            return {"best_pv": [m.uci() for m in i1.get("pv", [])], "best_cp": score_to_cp(i1["score"]),
                    "best_mate": i1["score"].white().mate(), "reply_pv": [], "after_mate": None}
        i2 = eng.analyse(b, chess.engine.Limit(time=think))
        return {"best_pv": [m.uci() for m in i1.get("pv", [])], "best_cp": score_to_cp(i1["score"]),
                "best_mate": i1["score"].white().mate(),
                "reply_pv": [m.uci() for m in i2.get("pv", [])], "after_mate": i2["score"].white().mate()}
    finally:
        eng.quit()


class Cache:
    def __init__(self, path):
        self.path = path
        self.data = {}
        if path and os.path.exists(path):
            with open(path) as f:
                self.data = json.load(f)

    def get(self, k):
        return self.data.get(k)

    def put(self, k, v):
        self.data[k] = v

    def save(self):
        if self.path:
            with open(self.path, "w") as f:
                json.dump(self.data, f)


def fill_evals(games, sf, depth, workers, limit, cache):
    todo = [g for g in games if g["evals"] is None]
    for g in todo:
        k = f"ev:{depth}:{g['id']}"
        if cache.get(k):
            g["evals"], g["eval_source"] = cache.get(k), "stockfish"
    todo = [g for g in todo if g["evals"] is None]
    todo.sort(key=lambda g: g["date"], reverse=True)
    if limit is not None:
        todo = todo[:limit]
    if not todo:
        return
    print(f"Running Stockfish (depth {depth}) on {len(todo)} games without Lichess analysis ...", file=sys.stderr)
    with cf.ProcessPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(_eval_game_worker, (sf, g["ucis"], depth)): g for g in todo}
        for i, fu in enumerate(cf.as_completed(futs), 1):
            g = futs[fu]
            g["evals"], g["eval_source"] = fu.result(), "stockfish"
            cache.put(f"ev:{depth}:{g['id']}", g["evals"])
            if i % 25 == 0 or i == len(todo):
                print(f"  {i}/{len(todo)} games", file=sys.stderr)
                cache.save()


# ----------------------------------------------------------------------------
# Per-move analysis
# ----------------------------------------------------------------------------

def phase_boundaries(ucis):
    """Approximate Lichess's divider: middlegame when pieces thin out or back ranks open up,
    endgame when 6 or fewer queens/rooks/minors remain."""
    board = chess.Board()
    mid = end = None
    for ply, u in enumerate(ucis, 1):
        board.push_uci(u)
        majors_minors = sum(len(board.pieces(pt, c)) for pt in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN) for c in chess.COLORS)
        back_w = sum(1 for sq in chess.SquareSet(chess.BB_RANK_1) if board.piece_at(sq) and board.piece_at(sq).color == chess.WHITE)
        back_b = sum(1 for sq in chess.SquareSet(chess.BB_RANK_8) if board.piece_at(sq) and board.piece_at(sq).color == chess.BLACK)
        if mid is None and (majors_minors <= 10 or back_w < 4 or back_b < 4 or ply >= 30):
            mid = ply
        if end is None and majors_minors <= 6:
            end = ply
            break
    return mid or len(ucis) + 1, end or len(ucis) + 1


def phase_of(ply, mid, end):
    if ply >= end:
        return "endgame"
    if ply >= mid:
        return "middlegame"
    return "opening"


def analyse_game(g):
    evals = g["evals"]
    cps = [START_EVAL] + evals
    wps = [win_pct(c) for c in cps]
    mid, end = phase_boundaries(g["ucis"])
    me_white = g["white"]
    moves = []
    board = chess.Board()
    for i, u in enumerate(g["ucis"]):
        mover_white = i % 2 == 0
        fen_before = board.fen()
        if mover_white == me_white:
            sgn = 1 if me_white else -1
            before_cp, after_cp = sgn * cps[i], sgn * cps[i + 1]
            wb, wa = (wps[i], wps[i + 1]) if me_white else (100 - wps[i], 100 - wps[i + 1])
            drop = max(0.0, wb - wa)
            cpl = max(0, max(-1000, min(1000, before_cp)) - max(-1000, min(1000, after_cp)))
            clock_before = None
            if g["clocks"]:
                clock_before = g["base"] if i < 2 else g["clocks"][i - 2]
            tt = clock_before is not None and g["base"] > 0 and clock_before < max(0.1 * g["base"], 10) if clock_before is not None else False
            moves.append({
                "ply": i + 1, "san": g["sans"][i], "uci": u, "fen": fen_before,
                "phase": phase_of(i + 1, mid, end),
                "before_cp": before_cp, "after_cp": after_cp,
                "wp_before": wb, "wp_after": wa, "drop": drop, "cpl": cpl,
                "acc": move_accuracy(wb, wa), "cls": classify(drop),
                "clock": clock_before, "time_trouble": tt,
            })
        board.push_uci(u)
    g["moves"] = moves
    g["accuracy"] = game_accuracy(wps, me_white)
    g["acpl"] = statistics.mean(m["cpl"] for m in moves) if moves else None
    my_wps = [m["wp_before"] for m in moves]
    g["was_winning"] = any(w >= 80 for w in my_wps)   # roughly +3 or better
    g["was_losing"] = any(w <= 20 for w in my_wps)
    term = g["termination"].lower()
    g["lost_on_time"] = g["score"] == 0 and "time" in term
    g["won_on_time"] = g["score"] == 1 and "time" in term
    g["month"] = g["date"][:7]


# ----------------------------------------------------------------------------
# Tactical motifs
# ----------------------------------------------------------------------------

def _defended(board, sq, color):
    return bool(board.attackers(color, sq))


def is_fork(board, sq):
    """After a move landed on sq: does that piece attack 2+ valuable targets?"""
    piece = board.piece_at(sq)
    if not piece:
        return False
    victim = not piece.color
    val = PIECE_VAL[piece.piece_type]
    targets = 0
    for t in board.attacks(sq):
        p = board.piece_at(t)
        if not p or p.color != victim:
            continue
        if p.piece_type == chess.KING:
            targets += 1
        elif PIECE_VAL[p.piece_type] >= 3 and (PIECE_VAL[p.piece_type] > val or not _defended(board, t, victim)):
            targets += 1
    return targets >= 2


def wins_material(board, move):
    """Capture of an undefended piece, or of a piece worth more than the capturer."""
    if not board.is_capture(move) or board.is_en_passant(move):
        return False
    cap = board.piece_at(move.to_square)
    mover = board.piece_at(move.from_square)
    if not cap or PIECE_VAL[cap.piece_type] < 3:
        return False
    if PIECE_VAL[cap.piece_type] > PIECE_VAL[mover.piece_type]:
        return True
    return not _defended(board, move.to_square, cap.color)


def new_pins(before, after, victim):
    def pinned(b):
        return {sq for sq in chess.SquareSet(b.occupied_co[victim])
                if b.piece_at(sq).piece_type != chess.KING and PIECE_VAL[b.piece_at(sq).piece_type] >= 3 and b.is_pinned(victim, sq)}
    return len(pinned(after) - pinned(before)) > 0


def is_back_rank_mate(board):
    if not board.is_checkmate():
        return False
    k = board.king(board.turn)
    rank = 0 if board.turn == chess.WHITE else 7
    if chess.square_rank(k) != rank:
        return False
    return any(board.piece_at(s).piece_type in (chess.ROOK, chess.QUEEN) and chess.square_rank(s) == rank
               for s in board.checkers())


def tag_error(m, probe, me_white):
    tags = []
    b = chess.Board(m["fen"])
    best = [chess.Move.from_uci(x) for x in probe["best_pv"]]
    reply = [chess.Move.from_uci(x) for x in probe["reply_pv"]]
    sgn = 1 if me_white else -1
    if probe["best_mate"] is not None and sgn * probe["best_mate"] > 0:
        tags.append("missed_mate")
    after = b.copy()
    after.push_uci(m["uci"])
    if probe["after_mate"] is not None and sgn * probe["after_mate"] < 0:
        tags.append("allowed_mate")
        t = after.copy()
        try:
            for mv in reply:
                t.push(mv)
            if is_back_rank_mate(t):
                tags.append("back_rank")
        except Exception:
            pass
    if reply:
        r = reply[0]
        if r in after.legal_moves:
            if wins_material(after, r):
                tags.append("hung_piece")
            a2 = after.copy()
            a2.push(r)
            if is_fork(a2, r.to_square):
                tags.append("allowed_fork")
            if new_pins(after, a2, b.turn):
                tags.append("allowed_pin")
    if best and best[0] in b.legal_moves and best[0].uci() != m["uci"]:
        bm = best[0]
        b2 = b.copy()
        b2.push(bm)
        if is_fork(b2, bm.to_square):
            tags.append("missed_fork")
        if wins_material(b, bm):
            tags.append("missed_material")
        if new_pins(b, b2, not b.turn):
            tags.append("missed_pin")
    m["best_san"] = b.san(best[0]) if best and best[0] in b.legal_moves else None
    m["best_uci"] = best[0].uci() if best else None
    m["reply_san"] = after.san(reply[0]) if reply and reply[0] in after.legal_moves else None
    m["tags"] = tags


def endgame_kind(fen):
    b = chess.Board(fen)
    kinds = {pt for pt in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN) for c in chess.COLORS if b.pieces(pt, c)}
    if not kinds:
        return "pawnEndgame"
    if kinds == {chess.ROOK}:
        return "rookEndgame"
    if kinds == {chess.QUEEN}:
        return "queenEndgame"
    if kinds <= {chess.KNIGHT, chess.BISHOP}:
        return "bishopEndgame" if kinds == {chess.BISHOP} else ("knightEndgame" if kinds == {chess.KNIGHT} else "endgame")
    return "endgame"


def probe_errors(games, sf, workers, think, limit, cache):
    errs = [(g, m) for g in games for m in g["moves"] if m["cls"] in ("blunder", "mistake")]
    errs.sort(key=lambda gm: (gm[1]["cls"] != "blunder", gm[0]["date"]), reverse=False)
    # keep blunders first, then most recent
    errs.sort(key=lambda gm: gm[0]["date"], reverse=True)
    errs.sort(key=lambda gm: gm[1]["cls"] != "blunder")
    if limit is not None:
        errs = errs[:limit]
    todo = []
    for g, m in errs:
        k = "pr:" + hashlib.md5((m["fen"] + m["uci"] + str(think)).encode()).hexdigest()
        p = cache.get(k)
        if p:
            tag_error(m, p, g["white"])
        else:
            todo.append((g, m, k))
    if todo:
        print(f"Probing {len(todo)} mistakes/blunders for tactical motifs ...", file=sys.stderr)
        with cf.ProcessPoolExecutor(max_workers=workers) as ex:
            futs = {ex.submit(_probe_worker, (sf, m["fen"], m["uci"], think)): (g, m, k) for g, m, k in todo}
            for i, fu in enumerate(cf.as_completed(futs), 1):
                g, m, k = futs[fu]
                p = fu.result()
                cache.put(k, p)
                tag_error(m, p, g["white"])
                if i % 100 == 0:
                    cache.save()
        cache.save()
    return len(errs)


# ----------------------------------------------------------------------------
# Aggregation
# ----------------------------------------------------------------------------

THEMES = {
    "hung_piece": ("hangingPiece", "Leaving pieces hanging",
                   "you moved into a position where the opponent could simply take a piece"),
    "missed_material": ("hangingPiece", "Missing free material",
                        "the opponent left something en prise and you didn't take it"),
    "allowed_fork": ("fork", "Walking into forks", "your move let one enemy piece attack two of yours"),
    "missed_fork": ("fork", "Missing forks", "a fork was available and you played something else"),
    "allowed_pin": ("pin", "Getting pinned", "your move let the opponent pin a piece"),
    "missed_pin": ("pin", "Missing pins", "a winning pin was available"),
    "missed_mate": ("mateIn2", "Missing checkmates", "you had a forced mate and didn't play it"),
    "allowed_mate": ("defensiveMove", "Allowing forced mates", "your move allowed a forced checkmate"),
    "back_rank": ("backRankMate", "Back-rank weakness", "the mate you allowed was on your back rank"),
}

THEME_NAMES = {
    "hangingPiece": "Hanging piece", "fork": "Fork", "pin": "Pin", "mateIn1": "Mate in 1", "mateIn2": "Mate in 2",
    "backRankMate": "Back rank mate", "defensiveMove": "Defensive move", "endgame": "Endgame",
    "rookEndgame": "Rook endgame", "pawnEndgame": "Pawn endgame", "queenEndgame": "Queen endgame",
    "bishopEndgame": "Bishop endgame", "knightEndgame": "Knight endgame", "opening": "Opening",
    "middlegame": "Middlegame", "advantage": "Advantage", "crushing": "Crushing", "equality": "Equality",
}


def pct(a, b):
    return 100 * a / b if b else 0.0


def mean(xs):
    xs = [x for x in xs if x is not None]
    return statistics.mean(xs) if xs else None


def _median_clamped(xs, lim=1000):
    xs = [max(-lim, min(lim, x)) for x in xs if x is not None]
    return statistics.median(xs) if xs else None


def summarise(games):
    """Stats for a set of analysed games."""
    n = len(games)
    moves = [m for g in games for m in g["moves"]]
    out = {"n": n, "score": pct(sum(g["score"] for g in games), n),
           "accuracy": mean(g["accuracy"] for g in games),
           "acpl": mean(m["cpl"] for m in moves),
           "blunders_pg": sum(m["cls"] == "blunder" for m in moves) / n if n else 0,
           "mistakes_pg": sum(m["cls"] == "mistake" for m in moves) / n if n else 0,
           "inacc_pg": sum(m["cls"] == "inaccuracy" for m in moves) / n if n else 0}
    for ph in PHASES:
        pm = [m for m in moves if m["phase"] == ph]
        out[f"acpl_{ph}"] = mean(m["cpl"] for m in pm)
        out[f"acc_{ph}"] = mean(m["acc"] for m in pm)
        out[f"blunders_{ph}"] = sum(m["cls"] == "blunder" for m in pm)
        out[f"errors_{ph}"] = sum(m["cls"] in ("blunder", "mistake") for m in pm)
        out[f"moves_{ph}"] = len(pm)
        # "contested" = the game wasn't already decided (win chance between 10% and 90%)
        cm = [m for m in pm if 10 <= m["wp_before"] <= 90]
        out[f"cmoves_{ph}"] = len(cm)
        out[f"cerrors_{ph}"] = sum(m["cls"] in ("blunder", "mistake") for m in cm)
    winning = [g for g in games if g["was_winning"]]
    losing = [g for g in games if g["was_losing"]]
    out["conversion"] = pct(sum(g["score"] == 1 for g in winning), len(winning)) if len(winning) >= 3 else None
    out["n_winning"] = len(winning)
    out["save_rate"] = pct(sum(g["score"] >= 0.5 for g in losing), len(losing)) if len(losing) >= 3 else None
    out["n_losing"] = len(losing)
    errs = [m for m in moves if m["cls"] in ("blunder", "mistake")]
    clocked = [m for m in errs if m["clock"] is not None]
    out["tt_error_share"] = pct(sum(m["time_trouble"] for m in clocked), len(clocked)) if clocked else None
    out["time_losses"] = sum(g["lost_on_time"] for g in games)
    out["time_loss_share"] = pct(out["time_losses"], sum(g["score"] == 0 for g in games))
    return out


def tag_counts(games):
    c = collections.Counter()
    for g in games:
        for m in g["moves"]:
            for t in m.get("tags", []):
                c[t] += 1
    return c


def build_report_data(games, username):
    games.sort(key=lambda g: g["date"])
    overall = summarise(games)

    # recent vs earlier: last third of games (min 20) vs the rest
    k = max(20, len(games) // 3)
    recent, earlier = games[-k:], games[:-k]
    s_recent, s_earlier = summarise(recent), summarise(earlier) if len(earlier) >= 20 else None

    months = collections.OrderedDict()
    for g in games:
        months.setdefault(g["month"], []).append(g)
    monthly = []
    for mo, gs in months.items():
        s = summarise(gs)
        rated = [g for g in gs if g["rated"] and g["rating"]]
        s["month"] = mo
        s["rating_by_speed"] = {}
        for sp in {g["speed"] for g in rated}:
            last = [g for g in rated if g["speed"] == sp][-1]
            s["rating_by_speed"][sp] = last["rating"]
        monthly.append(s)

    # openings
    fam = collections.defaultdict(list)
    for g in games:
        fam[(g["white"], g["family"])].append(g)
    openings = []
    for (white, name), gs in fam.items():
        om = [m for g in gs for m in g["moves"] if m["phase"] == "opening"]
        first10 = [g for g in gs]
        openings.append({
            "color": "White" if white else "Black", "name": name, "n": len(gs),
            "w": sum(g["score"] == 1 for g in gs), "d": sum(g["score"] == 0.5 for g in gs), "l": sum(g["score"] == 0 for g in gs),
            "score": pct(sum(g["score"] for g in gs), len(gs)),
            "acc": mean(g["accuracy"] for g in gs),
            "open_acpl": mean(m["cpl"] for m in om),
            "open_errors_pg": sum(m["cls"] in ("blunder", "mistake") for m in om) / len(first10),
            "eval_after_opening": _median_clamped([next((m["after_cp"] for m in reversed(g["moves"]) if m["phase"] == "opening"), None) for g in gs]),
            "example": gs[-1]["id"], "example_white": white,
        })
    openings.sort(key=lambda o: -o["n"])

    def coverage(gs):
        errs = [m for g in gs for m in g["moves"] if m["cls"] in ("blunder", "mistake")]
        return sum("tags" in m for m in errs) / len(errs) if errs else 0
    tags_fair = coverage(recent) >= 0.8 and coverage(earlier) >= 0.8
    tags_all = tag_counts(games)
    tags_recent = tag_counts(recent)
    tags_earlier = tag_counts(earlier)

    # endgame types where errors happen
    eg = collections.Counter()
    for g in games:
        for m in g["moves"]:
            if m["phase"] == "endgame" and m["cls"] in ("blunder", "mistake"):
                eg[endgame_kind(m["fen"])] += 1

    # positions to review: biggest swings, one per game, recent first weighting
    cands = []
    for g in games:
        errs = [m for m in g["moves"] if m["cls"] == "blunder" and m.get("best_san")]
        if not errs:
            continue
        m = max(errs, key=lambda m: m["drop"])
        if m["wp_before"] < 25:  # already lost; less instructive
            continue
        cands.append((g, m))
    cands.sort(key=lambda gm: (gm[0]["date"], gm[1]["drop"]), reverse=True)
    # prefer variety of motifs
    review, seen = [], collections.Counter()
    for g, m in cands:
        key = (m["tags"][0] if m["tags"] else m["phase"])
        if seen[key] >= 2:
            continue
        seen[key] += 1
        review.append((g, m))
        if len(review) >= 9:
            break

    timeline = build_timeline(games)
    otrends = opening_trends(games, timeline["weights"])
    for op in openings:
        op.update(otrends[(op["color"] == "White", op["name"])])

    return {"username": username, "games": games, "overall": overall, "timeline": timeline,
            "recent": s_recent, "earlier": s_earlier, "k_recent": k,
            "monthly": monthly, "openings": openings, "tags_all": tags_all,
            "tags_recent": tags_recent, "tags_earlier": tags_earlier, "tags_fair": tags_fair,
            "endgame_kinds": eg, "review": review}


# ----------------------------------------------------------------------------
# Time dimension: per-game atoms, chronological periods, recency weighting
# ----------------------------------------------------------------------------

def game_atoms(g):
    """Per-game numbers that every time-based metric is built from."""
    a = collections.Counter()
    for m in g["moves"]:
        for t in m.get("tags", []):
            a["tag_" + t] += 1
        if m["cls"] == "blunder":
            a["blunders"] += 1
        if m["cls"] == "mistake":
            a["mistakes"] += 1
        if 10 <= m["wp_before"] <= 90:
            a["cmov_" + m["phase"]] += 1
            if m["cls"] in ("blunder", "mistake"):
                a["cerr_" + m["phase"]] += 1
    a["games"] = 1
    a["score"] = g["score"]
    if g["accuracy"] is not None:
        a["acc"] = g["accuracy"]
        a["has_acc"] = 1
    if g["was_winning"]:
        a["winning"] = 1
        a["converted"] = 1 if g["score"] == 1 else 0
    if g["was_losing"]:
        a["losing"] = 1
        a["saved"] = 1 if g["score"] >= 0.5 else 0
    a["lost_on_time"] = int(g["lost_on_time"])
    return a


# key -> (label, numerator, denominator, scale, lower_is_better, format, unit)
TIME_METRICS = collections.OrderedDict()
for _t, (_theme, _title, _why) in THEMES.items():
    TIME_METRICS["tag_" + _t] = (_title, "tag_" + _t, "games", 1, True, "{:.2f}", "per game")
TIME_METRICS["blunders"] = ("Blunders", "blunders", "games", 1, True, "{:.2f}", "per game")
TIME_METRICS["mistakes"] = ("Mistakes", "mistakes", "games", 1, True, "{:.2f}", "per game")
for _ph in PHASES:
    TIME_METRICS["err_" + _ph] = (f"Error rate in the {_ph}", "cerr_" + _ph, "cmov_" + _ph, 100, True, "{:.1f}%", "of undecided moves")
TIME_METRICS["conversion"] = ("Winning positions converted", "converted", "winning", 100, False, "{:.0f}%", "")
TIME_METRICS["saves"] = ("Lost positions saved", "saved", "losing", 100, False, "{:.0f}%", "")
TIME_METRICS["accuracy"] = ("Average accuracy", "acc", "has_acc", 1, False, "{:.1f}%", "")
TIME_METRICS["score"] = ("Score", "score", "games", 100, False, "{:.0f}%", "")
TIME_METRICS["time_losses"] = ("Games lost on time", "lost_on_time", "games", 100, True, "{:.1f}%", "of games")


def agg_metric(atoms, key, weights=None):
    _, num, den, scale, *_ = TIME_METRICS[key]
    w = weights or [1.0] * len(atoms)
    d = sum(wi * a[den] for wi, a in zip(w, atoms))
    if d == 0:
        return None, 0, 0
    return scale * sum(wi * a[num] for wi, a in zip(w, atoms)) / d, sum(a[num] for a in atoms), sum(a[den] for a in atoms)


def chrono_periods(games):
    n = len(games)
    k = 5 if n >= 150 else 4 if n >= 80 else 3 if n >= 40 else 2
    size = n / k
    return [(round(i * size), round((i + 1) * size)) for i in range(k)]


def period_label(gs):
    a = dt.date(int(gs[0]["date"][:4]), int(gs[0]["date"][5:7]), 1)
    b = dt.date(int(gs[-1]["date"][:4]), int(gs[-1]["date"][5:7]), 1)
    if a == b:
        return a.strftime("%b %y")
    if a.year == b.year:
        return f"{a.strftime('%b')}–{b.strftime('%b %y')}"
    return f"{a.strftime('%b %y')}–{b.strftime('%b %y')}"


def trend_status(key, then, recent, then_num, recent_num):
    lower_better = TIME_METRICS[key][4]
    if then is None or recent is None:
        return "unknown"
    if lower_better:
        if then_num < 5 and recent_num < 5:
            return "rare"
        if then_num < 3 and recent_num >= 5:
            return "new"
        ratio = recent / then if then else 9
        if ratio <= 0.4:
            return "fixed"
        if ratio <= 0.8:
            return "improving"
        if ratio >= 1.25:
            return "worsening"
        return "steady"
    step = 2 if key == "accuracy" else 7
    if recent - then >= step:
        return "improving"
    if then - recent >= step:
        return "worsening"
    return "steady"


def build_timeline(games):
    """Each metric per chronological period, early vs recent, recency-weighted 'now' value and a status."""
    atoms = [game_atoms(g) for g in games]
    n = len(games)
    periods = chrono_periods(games)
    half_life = max(20.0, n / 6)
    weights = [0.5 ** ((n - 1 - i) / half_life) for i in range(n)]
    early = atoms[: max(1, int(n * 0.4))]
    recent_n = max(30, n // 4) if n >= 60 else max(1, n // 2)
    recent = atoms[-recent_n:]
    rows = collections.OrderedDict()
    for key in TIME_METRICS:
        per = [agg_metric(atoms[a:b], key)[0] for a, b in periods]
        then, then_num, _ = agg_metric(early, key)
        rec, rec_num, rec_den = agg_metric(recent, key)
        now, _, _ = agg_metric(atoms, key, weights)
        rows[key] = {"key": key, "label": TIME_METRICS[key][0], "periods": per, "then": then, "recent": rec,
                     "now": now, "then_count": then_num, "recent_count": rec_num,
                     "status": trend_status(key, then, rec, then_num, rec_num)}
    return {"periods": [{"label": period_label(games[a:b]), "games": b - a, "from": games[a]["date"][:10],
                         "to": games[b - 1]["date"][:10]} for a, b in periods],
            "rows": rows, "weights": weights, "half_life": half_life,
            "early_games": len(early), "recent_games": recent_n}


def opening_trends(games, weights):
    """Per opening family: score in the first 60% vs last 40% of games, and a recency-weighted score."""
    n = len(games)
    cut = int(n * 0.6)
    out = {}
    fam = collections.defaultdict(list)
    for i, g in enumerate(games):
        fam[(g["white"], g["family"])].append(i)
    for key, idx in fam.items():
        w = [weights[i] for i in idx]
        sw = sum(w)
        old = [games[i]["score"] for i in idx if i < cut]
        new = [games[i]["score"] for i in idx if i >= cut]
        out[key] = {"w_score": 100 * sum(wi * games[i]["score"] for wi, i in zip(w, idx)) / sw,
                    "n_eff": sw * sw / sum(wi * wi for wi in w),
                    "old_n": len(old), "old_score": 100 * mean(old) if old else None,
                    "new_n": len(new), "new_score": 100 * mean(new) if new else None}
    return out


# ----------------------------------------------------------------------------
# Coaching logic: weaknesses, improvements, recommendations
# ----------------------------------------------------------------------------

def opening_deep_dive(games, sf=None, cache=None, think=0.5, per_color=3, max_ply=30):
    """For the most-played openings: where in the opening the player's errors cluster, and the
    recurring positions where they go wrong."""
    def key(fen):
        return " ".join(fen.split()[:4])
    fam = collections.defaultdict(list)
    for g in games:
        fam[(g["white"], g["family"])].append(g)
    dives = []
    for white in (True, False):
        top = sorted([(k, gs) for k, gs in fam.items() if k[0] == white], key=lambda kv: -len(kv[1]))[:per_color]
        for (_, name), gs in top:
            if len(gs) < 5:
                continue
            pos = {}
            first_err_moves, err_by_move = [], collections.Counter()
            lines = collections.Counter()
            for g in gs:
                lines[" ".join(g["sans"][:6])] += 1
                fe = None
                for m in g["moves"]:
                    if m["ply"] > max_ply:
                        break
                    k = key(m["fen"])
                    p = pos.setdefault(k, {"fen": m["fen"], "games": set(), "moves": collections.Counter(),
                                           "errors": collections.Counter(), "drop": collections.defaultdict(float),
                                           "ply": m["ply"], "line": g["sans"][:m["ply"] - 1], "recent": 0,
                                           "examples": []})
                    p["games"].add(g["id"])
                    p["moves"][m["san"]] += 1
                    if m["cls"] in ("mistake", "blunder"):
                        p["errors"][m["san"]] += 1
                        p["drop"][m["san"]] += m["drop"]
                        if len(p["examples"]) < 3:
                            p["examples"].append((g["id"], g["white"], m["ply"]))
                    if m["cls"] in ("mistake", "blunder"):
                        err_by_move[(m["ply"] + 1) // 2] += 1
                        if fe is None:
                            fe = (m["ply"] + 1) // 2
                if fe is not None:
                    first_err_moves.append(fe)
            spots = []
            for k, p in pos.items():
                n_err = sum(p["errors"].values())
                if len(p["games"]) >= 3 and n_err >= 2:
                    bad_move, bad_n = p["errors"].most_common(1)[0]
                    spots.append({"fen": p["fen"], "ply": p["ply"], "reached": len(p["games"]), "errors": n_err,
                                  "bad_move": bad_move, "bad_count": bad_n,
                                  "avg_drop": p["drop"][bad_move] / bad_n,
                                  "moves": p["moves"].most_common(4), "line": p["line"], "examples": p["examples"]})
            spots.sort(key=lambda s: (-s["errors"] * s["avg_drop"], s["ply"]))
            spots = spots[:3]
            if sf:
                for s in spots:
                    ck = "best:" + key(s["fen"]) + f":{think}"
                    best = cache.get(ck) if cache else None
                    if best is None:
                        with chess.engine.SimpleEngine.popen_uci(sf) as eng:
                            b = chess.Board(s["fen"])
                            info = eng.analyse(b, chess.engine.Limit(time=think))
                            pv = info.get("pv", [])
                            best = {"san": b.san(pv[0]) if pv else None, "uci": pv[0].uci() if pv else None,
                                    "line": b.variation_san(pv[:6]) if pv else ""}
                        if cache:
                            cache.put(ck, best)
                    s["best"] = best
            ply_hist = sorted(err_by_move.items())
            dives.append({"name": name, "color": "White" if white else "Black", "n": len(gs),
                          "score": pct(sum(g["score"] for g in gs), len(gs)),
                          "main_line": lines.most_common(1)[0][0], "main_line_n": lines.most_common(1)[0][1],
                          "first_error_median": statistics.median(first_err_moves) if first_err_moves else None,
                          "first_error_by_10": pct(sum(x <= 10 for x in first_err_moves), len(gs)),
                          "errors_by_move": ply_hist, "spots": spots})
    if cache:
        cache.save()
    return dives


def _fmt_line(sans, start_ply=1):
    out = []
    for i, s in enumerate(sans, start_ply):
        if i % 2 == 1:
            out.append(f"{(i + 1) // 2}.{s}")
        elif i == start_ply:
            out.append(f"{(i + 1) // 2}...{s}")
        else:
            out.append(s)
    return " ".join(out)


STATUS_TEXT = {"fixed": "mostly fixed", "improving": "improving", "steady": "no clear change", "worsening": "getting worse",
               "new": "new problem", "rare": "rare", "unknown": "not enough data"}


def coach(d):
    o = d["overall"]
    n = o["n"]
    tl = d["timeline"]
    rows = tl["rows"]
    weaknesses, strengths, better, worse, fixed = [], [], [], [], []

    def f(key, v):
        return "–" if v is None else TIME_METRICS[key][5].format(v)

    def change(key):
        r = rows[key]
        return f"{f(key, r['then'])} in your early games → {f(key, r['recent'])} recently"

    # Tactical patterns, ranked by the recency-weighted rate, so faded problems drop out
    recs = []  # (priority, title, body, [(theme, label)])
    motif = []
    for t, (theme, title, why) in THEMES.items():
        r = rows["tag_" + t]
        if r["status"] == "fixed":
            fixed.append(f"{title}: {change('tag_' + t)}")
            continue
        if r["now"] and (r["then_count"] + r["recent_count"]) >= 5:
            motif.append((r["now"], t, theme, title, why, r))
    motif.sort(reverse=True)
    for now, t, theme, title, why, r in motif[:4]:
        trend = {"improving": f" It's improving: {change('tag_' + t)}, so keep going.",
                 "worsening": f" It's getting worse: {change('tag_' + t)}.",
                 "new": f" This is new: {change('tag_' + t)}.",
                 "steady": f" No real change over time ({change('tag_' + t)})."}.get(r["status"], "")
        weaknesses.append(f"{title}: {now:.2f} per game now ({STATUS_TEXT[r['status']]})")
        recs.append((now * n, title, f"In your recent games, {why} about {now:.2f} times per game.{trend}",
                     [(theme, THEME_NAMES[theme])]))

    # Phases, on the recency-weighted error rate
    phase_now = {ph: rows["err_" + ph]["now"] or 0 for ph in PHASES}
    worst_phase = max(PHASES, key=lambda ph: phase_now[ph])
    best_phase = min(PHASES, key=lambda ph: phase_now[ph])
    wr = rows["err_" + worst_phase]
    ph_body = (f"While the game is still undecided, {phase_now[worst_phase]:.1f}% of your {worst_phase} moves are mistakes or "
               f"blunders, against {phase_now[best_phase]:.1f}% in the {best_phase} (weighted toward recent games). "
               f"Over time: {change('err_' + worst_phase)}.")
    ph_themes = [(worst_phase, THEME_NAMES[worst_phase])]
    if worst_phase == "endgame" and d["endgame_kinds"]:
        top = [k for k, _ in d["endgame_kinds"].most_common(2) if k in THEME_NAMES and k != "endgame"]
        ph_themes += [(k, THEME_NAMES[k]) for k in top]
    recs.append((phase_now[worst_phase] * n * 0.04, f"Tighten up your {worst_phase}", ph_body, ph_themes))
    weaknesses.append(f"{worst_phase.capitalize()} is your weakest phase now ({phase_now[worst_phase]:.1f}% of undecided moves are errors, {STATUS_TEXT[wr['status']]})")
    strengths.append(f"{best_phase.capitalize()} is your most solid phase now ({phase_now[best_phase]:.1f}% error rate)")

    # Conversion and defence
    cv = rows["conversion"]
    if cv["now"] is not None and cv["now"] < 75 and o["n_winning"] >= 5:
        lost_share = (100 - cv["now"]) / 100
        recs.append((lost_share * o["n_winning"] * 1.5, "Convert winning positions",
                     f"Recently you win only about {cv['now']:.0f}% of the games where you get a clearly winning position "
                     f"(about +3 or better); over time: {change('conversion')}. When you're ahead, trade pieces, remove the "
                     f"opponent's counterplay and check every capture and check before moving.",
                     [("advantage", "Advantage"), ("crushing", "Crushing")]))
        weaknesses.append(f"Converting won positions: {cv['now']:.0f}% now ({STATUS_TEXT[cv['status']]})")
    elif cv["now"] is not None and cv["now"] >= 85:
        strengths.append(f"You convert {cv['now']:.0f}% of clearly winning positions")
    sv = rows["saves"]
    if sv["now"] is not None and sv["now"] >= 25:
        strengths.append(f"You fight back: {sv['now']:.0f}% of clearly lost positions end in a draw or win")

    # Clock
    if o["tt_error_share"] is not None and o["tt_error_share"] >= 20:
        recs.append((o["tt_error_share"] / 100 * n, "Manage the clock",
                     f"{o['tt_error_share']:.0f}% of your mistakes and blunders happen with under 10% of your time left, and "
                     f"{o['time_losses']} games were lost on time. Save thinking time for moments with checks, captures or threats.", []))
        weaknesses.append(f"Time trouble: {o['tt_error_share']:.0f}% of serious errors with under 10% of the clock left")
    elif o["tt_error_share"] is not None and o["tt_error_share"] < 10:
        strengths.append(f"Good clock management: only {o['tt_error_share']:.0f}% of serious errors come in time trouble")

    # Better / worse lists straight from the timeline
    for key, r in rows.items():
        if key.startswith("tag_") and r["status"] == "fixed":
            continue
        if r["status"] in ("improving", "fixed"):
            better.append(f"{r['label']}: {change(key)}")
        elif r["status"] in ("worsening", "new"):
            worse.append(f"{r['label']}: {change(key)}")

    # Openings, on the recency-weighted score
    base = rows["score"]["now"] or o["score"]
    ops = [op for op in d["openings"] if op["n_eff"] >= 4]
    leaks = sorted([op for op in ops if op["w_score"] < base - 10], key=lambda op: (op["w_score"] - base) * op["n_eff"])
    goods = sorted([op for op in ops if op["w_score"] > base + 10], key=lambda op: -(op["w_score"] - base) * op["n_eff"])
    for op in leaks[:3]:
        weaknesses.append(f"{op['name']} as {op['color']}: about {op['w_score']:.0f}% recently ({op['n']} games in all)")
    for op in goods[:2]:
        strengths.append(f"{op['name']} as {op['color']}: about {op['w_score']:.0f}% recently ({op['n']} games in all)")
    for op in d["openings"]:
        if op["old_n"] >= 5 and op["new_n"] >= 5 and op["old_score"] is not None and op["new_score"] is not None:
            if op["new_score"] - op["old_score"] >= 20:
                better.append(f"{op['name']} as {op['color']}: {op['old_score']:.0f}% → {op['new_score']:.0f}%")
            elif op["old_score"] - op["new_score"] >= 20:
                worse.append(f"{op['name']} as {op['color']}: {op['old_score']:.0f}% → {op['new_score']:.0f}%")

    rating_change = {}
    for sp in {g["speed"] for g in d["games"] if g["rated"]}:
        rs = [g for g in d["games"] if g["rated"] and g["speed"] == sp and g["rating"]]
        if len(rs) >= 10:
            rating_change[sp] = (rs[0]["rating"], rs[-1]["rating"], max(g["rating"] for g in rs), len(rs))

    recs.sort(key=lambda x: -x[0])
    opening_recs = []
    for op in leaks[:3]:
        why = f"About {op['w_score']:.0f}% in recent games against your current average of {base:.0f}% ({op['n']} games in all"
        if op["old_n"] and op["new_n"] and op["old_score"] is not None and op["new_score"] is not None:
            why += f"; {op['old_score']:.0f}% in older games, {op['new_score']:.0f}% in newer ones"
        why += ")"
        if op["eval_after_opening"] is not None:
            why += f", and you typically leave the opening at {op['eval_after_opening'] / 100:+.1f}"
        opening_recs.append((op, why + "."))
    return {"weaknesses": weaknesses, "strengths": strengths, "better": better, "worse": worse, "fixed": fixed,
            "recs": recs[:5], "opening_recs": opening_recs, "goods": goods[:3],
            "rating_change": rating_change, "phase_rate": phase_now}



# ----------------------------------------------------------------------------
# HTML report
# ----------------------------------------------------------------------------

CSS = """
:root{--bg:#f7f7f5;--surface:#ffffff;--text:#191919;--text2:#5f5f5f;--grid:#e4e4e0;--border:#deded9;
--s1:#257de0;--s2:#f47230;--s3:#00b894;--good:#008a17;--bad:#d03b3b;--accent:#257de0;}
@media (prefers-color-scheme: dark){:root{--bg:#121212;--surface:#1c1c1c;--text:#efefef;--text2:#a0a0a0;--grid:#2f2f2f;
--border:#333;--s1:#338ced;--s2:#e76624;--s3:#00a888;--good:#0aac23;--bad:#eb6263;--accent:#338ced;}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1060px;margin:0 auto;padding:28px 20px 60px}h1{font-size:28px;margin:0 0 4px}h2{font-size:20px;margin:40px 0 12px}
h3{font-size:16px;margin:0 0 6px}.sub{color:var(--text2)}a{color:var(--accent)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:20px 0}
.tile{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:14px 16px}
.tile .v{font-size:26px;font-weight:650}.tile .l{color:var(--text2);font-size:13px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:16px 18px;margin:12px 0}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
ul{margin:6px 0;padding-left:20px}li{margin:3px 0}
.up{color:var(--good)}.down{color:var(--bad)}
.chip{display:inline-block;border:1px solid var(--border);border-radius:999px;padding:2px 10px;margin:3px 4px 0 0;font-size:13px;text-decoration:none}
table{border-collapse:collapse;width:100%;font-size:14px;background:var(--surface)}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--grid)}
th{color:var(--text2);font-weight:600}td.n{text-align:right;font-variant-numeric:tabular-nums}
.tablewrap{overflow-x:auto;border:1px solid var(--border);border-radius:10px}
.boards{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px}
.board{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:10px}.board svg{width:100%;height:auto;display:block}
.board p{margin:8px 2px 0;font-size:13.5px}
.chart{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:12px 12px 6px;margin:12px 0}
.chart svg{width:100%;height:auto;display:block}.chart text{fill:var(--text2);font-size:11px}
.legend{font-size:13px;color:var(--text2);margin:0 0 4px 6px}.legend span{display:inline-block;width:12px;height:3px;border-radius:2px;margin:0 5px 3px 10px;vertical-align:middle}
details{margin-top:8px}summary{cursor:pointer;color:var(--text2);font-size:13px}
.bar{height:8px;border-radius:4px;background:var(--s1)}
footer{margin-top:50px;color:var(--text2);font-size:13px}
"""


def esc(x):
    return html.escape(str(x))


def fmt(x, f="{:.1f}", none="–"):
    return none if x is None else f.format(x)


def line_chart(title, x_labels, series, y_fmt="{:.0f}", invert_note=None, height=230):
    """series: list of (name, css var, [y or None])"""
    W, H, L, R, T, B = 900, height, 46, 110, 14, 28
    vals = [v for _, _, ys in series for v in ys if v is not None]
    if not vals or len(x_labels) < 2:
        return ""
    lo, hi = min(vals), max(vals)
    pad = (hi - lo) * 0.1 or max(1, abs(hi) * 0.05)
    lo, hi = (max(0, lo - pad) if lo >= 0 else lo - pad), hi + pad
    nx = len(x_labels)

    def X(i):
        return L + (W - L - R) * i / (nx - 1)

    def Y(v):
        return T + (H - T - B) * (1 - (v - lo) / (hi - lo))
    parts = [f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="{esc(title)}">']
    for j in range(5):
        v = lo + (hi - lo) * j / 4
        y = Y(v)
        parts.append(f'<line x1="{L}" x2="{W - R}" y1="{y:.1f}" y2="{y:.1f}" stroke="var(--grid)" stroke-width="1"/>')
        parts.append(f'<text x="{L - 6}" y="{y + 4:.1f}" text-anchor="end">{esc(y_fmt.format(v))}</text>')
    step = max(1, nx // 10)
    for i, lab in enumerate(x_labels):
        if i % step == 0 or i == nx - 1:
            parts.append(f'<text x="{X(i):.1f}" y="{H - 8}" text-anchor="middle">{esc(lab)}</text>')
    ends = []
    for name, var, ys in series:
        pts = [(X(i), Y(v), v, i) for i, v in enumerate(ys) if v is not None]
        if not pts:
            continue
        d = " ".join(("M" if k == 0 else "L") + f"{x:.1f},{y:.1f}" for k, (x, y, _, _) in enumerate(pts))
        parts.append(f'<path d="{d}" fill="none" stroke="var({var})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>')
        for x, y, v, i in pts:
            parts.append(f'<g><circle cx="{x:.1f}" cy="{y:.1f}" r="9" fill="transparent"/><circle cx="{x:.1f}" cy="{y:.1f}" r="3.2" '
                         f'fill="var({var})" stroke="var(--surface)" stroke-width="1.5"/><title>{esc(name)}, {esc(x_labels[i])}: {esc(y_fmt.format(v))}</title></g>')
        ends.append([pts[-1][1], name, pts[-1][0]])
    ends.sort()
    for k in range(1, len(ends)):
        if ends[k][0] - ends[k - 1][0] < 14:
            ends[k][0] = ends[k - 1][0] + 14
    for y, name, x in ends:
        parts.append(f'<text x="{x + 8:.1f}" y="{y + 4:.1f}" style="fill:var(--text);font-size:12px">{esc(name)}</text>')
    parts.append("</svg>")
    legend = ""
    if len(series) > 1:
        legend = '<div class="legend">' + "".join(f'<span style="background:var({v})"></span>{esc(n)}' for n, v, _ in series) + "</div>"
    note = f'<div class="sub" style="font-size:12.5px;margin:2px 6px 6px">{esc(invert_note)}</div>' if invert_note else ""
    return f'<div class="chart"><h3 style="margin:2px 6px 6px">{esc(title)}</h3>{legend}{"".join(parts)}{note}</div>'


def board_svg(m, white):
    b = chess.Board(m["fen"])
    played = chess.Move.from_uci(m["uci"])
    arrows = [chess.pgn.Arrow(played.from_square, played.to_square, color="#d03b3bcc")]
    if m.get("best_uci"):
        bm = chess.Move.from_uci(m["best_uci"])
        arrows.append(chess.pgn.Arrow(bm.from_square, bm.to_square, color="#15a34acc"))
    return chess.svg.board(b, orientation=chess.WHITE if white else chess.BLACK, arrows=arrows, size=260, coordinates=True)



# ----------------------------------------------------------------------------
# New opening suggestions
# ----------------------------------------------------------------------------

# (your colour, opponent's opening families it answers) -> suggestion
NEW_OPENINGS = [
    {"color": "White", "against": ["Sicilian Defense"], "name": "Smith-Morra Gambit", "page": "Sicilian_Defense_Smith-Morra_Gambit",
     "line": "1.e4 c5 2.d4 cxd4 3.c3 dxc3 4.Nxc3 Nc6 5.Nf3 d6 6.Bc4 e6 7.O-O Nf6 8.Qe2",
     "fit": "It's the Danish idea against the Sicilian: give a pawn with c3 for fast development and open lines, which you already know how to play.",
     "ideas": ["Develop everything fast: Nc3, Nf3, Bc4, O-O, Qe2, then rooks to d1 and c1.",
               "Look for e4-e5 breaks and sacrifices on d5 and b5 while Black is undeveloped.",
               "If Black declines with 3...Nf6 or 3...d5, play 4.e5 or exd5 and you're in a c3-Sicilian."],
     "alt": "Alapin (2.c3) if you want the same structure without the pawn sacrifice."},
    {"color": "White", "against": ["Caro-Kann Defense"], "name": "Caro-Kann Advance Variation", "page": "Caro-Kann_Defense_Advance_Variation",
     "line": "1.e4 c6 2.d4 d5 3.e5 Bf5 4.Nf3 e6 5.Be2 c5 6.Be3",
     "fit": "Gains space and gives you a clear plan instead of the symmetrical positions where your score drops.",
     "ideas": ["Keep the e5 pawn and the c3-d4 chain; it cramps Black's kingside.",
               "Expand on the kingside with h4 or g4 when Black's bishop sits on f5 or g6.",
               "Meet ...c5 with Be3 and dxc5 when it wins time, or c3 to hold d4."],
     "alt": "Fantasy Variation (3.f3) for a sharper, gambit-like game."},
    {"color": "White", "against": ["French Defense"], "name": "French Advance Variation", "page": "French_Defense_Advance_Variation",
     "line": "1.e4 e6 2.d4 d5 3.e5 c5 4.c3 Nc6 5.Nf3 Qb6 6.a3",
     "fit": "A space-gaining system with simple plans and less theory than 3.Nc3.",
     "ideas": ["Defend d4 with c3, Nf3 and sometimes Be3; Black's whole game is pressure on d4.",
               "Watch ...Qb6 hitting b2 and d4; a3 and b4 are standard answers.",
               "Your attack is on the kingside: Bd3, O-O, and later f4 or Qg4 ideas."], "alt": ""},
    {"color": "White", "against": ["Pirc Defense", "Modern Defense"], "name": "Austrian Attack", "page": "Pirc_Defense_Austrian_Attack",
     "line": "1.e4 d6 2.d4 Nf6 3.Nc3 g6 4.f4 Bg7 5.Nf3 O-O 6.Bd3",
     "fit": "Aggressive and direct, close to the open, attacking games you like.",
     "ideas": ["Big centre with e4, d4 and f4; push e5 when it kicks the f6 knight.",
               "Castle short and attack on the kingside with f5 or Qe1-h4.",
               "Stop ...c5 counterplay by keeping d4 protected."],
     "alt": "150 Attack (Be3, Qd2, Bh6) for a simpler plan."},
    {"color": "White", "against": ["Scandinavian Defense"], "name": "Scandinavian with 3.Nc3", "page": "Scandinavian_Defense_Main_Line",
     "line": "1.e4 d5 2.exd5 Qxd5 3.Nc3 Qa5 4.d4 Nf6 5.Nf3 c6 6.Bc4",
     "fit": "You win time against Black's early queen, which suits your fast-development style.",
     "ideas": ["Hit the queen with Nc3, then develop with tempo (Bd2, Bc4).",
               "Castle quickly and use your lead in development before Black untangles."], "alt": ""},
    {"color": "Black", "against": ["London System"], "name": "King's Indian setup against the London", "page": "Queens_Pawn_Game_London_System",
     "line": "1.d4 Nf6 2.Bf4 g6 3.e3 Bg7 4.Nf3 d6 5.h3 O-O 6.Be2 c5",
     "fit": "Keeps your ...g6/...Bg7 setup but adds a concrete plan against White's early Bf4.",
     "ideas": ["Strike with ...c5 and ...Qb6 to hit b2 and d4.",
               "Or prepare ...e5 with ...Nbd7 and ...Qe8; ...Nh5 chases the f4 bishop.",
               "Don't drift: without a pawn break, the London player gets an easy game."], "alt": ""},
    {"color": "Black", "against": ["Queen's Pawn Game", "Indian Defense", "Zukertort Opening", "Colle System"],
     "name": "King's Indian main plan with ...e5", "page": "Kings_Indian_Defense",
     "line": "1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Nf3 O-O 6.Be2 e5",
     "fit": "You already play ...g6, ...Bg7 and ...d6; adding the ...e5 break turns the setup into a real plan.",
     "ideas": ["Castle, then break with ...e5 (or ...c5). Without a break the setup is passive.",
               "If White closes the centre with d5, attack on the kingside with ...Ne8, ...f5 and ...g5.",
               "Against quiet setups (e3, Bd3) play ...e5 early and take space."], "alt": ""},
    {"color": "Black", "against": ["Pirc Defense"], "name": "Pirc with an early ...c6 and ...b5", "page": "Pirc_Defense",
     "line": "1.e4 d6 2.d4 Nf6 3.Nc3 g6 4.Nf3 Bg7 5.Be2 O-O 6.O-O c6",
     "fit": "Your Pirc is your most-played opening; this adds queenside play so you aren't just waiting.",
     "ideas": ["Know the early traps: after Bc4 and Qf3, f7 is the target, so play ...e6 or ...Nf6 first.",
               "Use ...c6 and ...b5 or ...e5 to fight for space.",
               "Against f4 lines (Austrian), castle early and hit back with ...c5."], "alt": ""},
]

LEARN_STEPS = [
    "Read the ideas below, then open the Lichess opening page and play the main line to move 8 or 10.",
    "Make a Lichess study with the main line and the two replies you meet most often, and play through it from both sides.",
    "Play 15 to 20 rapid games with it (10+5 or 15+10 give you time to think).",
    "After each game, open it in the Lichess opening explorer and find the move where you or your opponent left the main line.",
    "After about 30 games, run this report again: the openings table shows whether your score in that line went up.",
]


def opening_suggestions(d):
    o = d["overall"]
    base = d["timeline"]["rows"]["score"]["now"] or o["score"]
    out = []
    for sug in NEW_OPENINGS:
        ops = [op for op in d["openings"] if op["color"] == sug["color"] and op["name"] in sug["against"]]
        n = sum(op["n"] for op in ops)
        if n < 5:
            continue
        w = sum(op["w_score"] * op["n_eff"] for op in ops) / max(1e-9, sum(op["n_eff"] for op in ops))
        if w >= base - 5:
            continue
        out.append({**sug, "games": n, "your_score": w, "base": base,
                    "against_text": " / ".join(op["name"] for op in ops), "gap": (base - w) * n})
    out.sort(key=lambda s: -s["gap"])
    return out[:4]


def suggestions_html(d):
    sugg = d.get("suggestions") or []
    if not sugg:
        return ""
    h = ["<h2>New openings to try</h2>",
         "<div class='sub'>Picked for the openings where you score below your average, and to fit the open, gambit-style "
         "chess you already play with the Danish.</div>",
         "<div class='card'><h3>How to learn a new opening</h3><ol>" + "".join(f"<li>{esc(x)}</li>" for x in LEARN_STEPS) + "</ol></div>"]
    for s in sugg:
        h.append(f"<div class='card'><h3>{esc(s['name'])} as {s['color']} <span class='sub'>against the {esc(s['against_text'])}</span></h3>"
                 f"<div>You score about {s['your_score']:.0f}% in {s['games']} games here, against {s['base']:.0f}% overall. {esc(s['fit'])}</div>"
                 f"<div style='margin-top:6px'><b>Main line:</b> {esc(s['line'])}</div>"
                 "<ul>" + "".join(f"<li>{esc(x)}</li>" for x in s["ideas"]) + "</ul>"
                 + (f"<div class='sub'>Alternative: {esc(s['alt'])}</div>" if s["alt"] else "")
                 + f"<a class='chip' href='https://lichess.org/opening/{esc(s['page'])}' target='_blank' rel='noopener'>Lichess opening page</a>"
                 f"<a class='chip' href='https://lichess.org/analysis#explorer' target='_blank' rel='noopener'>Opening explorer</a>"
                 f"<a class='chip' href='https://lichess.org/study' target='_blank' rel='noopener'>Make a study</a></div>")
    return "".join(h)


STATUS_CHIP = {"fixed": ("mostly fixed", "up"), "improving": ("improving", "up"), "steady": ("no clear change", ""),
               "worsening": ("getting worse", "down"), "new": ("new", "down"), "rare": ("rare", ""), "unknown": ("–", "")}


def sparkline(vals, lower_better=True):
    pts = [(i, v) for i, v in enumerate(vals) if v is not None]
    if len(pts) < 2:
        return ""
    lo, hi = min(v for _, v in pts), max(v for _, v in pts)
    span = (hi - lo) or 1
    W, H = 90, 24
    xy = [(4 + (W - 8) * i / (len(vals) - 1), 4 + (H - 8) * (1 - (v - lo) / span)) for i, v in pts]
    path = " ".join(("M" if k == 0 else "L") + f"{x:.1f},{y:.1f}" for k, (x, y) in enumerate(xy))
    x, y = xy[-1]
    return (f"<svg viewBox='0 0 {W} {H}' width='{W}' height='{H}' aria-hidden='true'><path d='{path}' fill='none' "
            f"stroke='var(--s1)' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/>"
            f"<circle cx='{x:.1f}' cy='{y:.1f}' r='3' fill='var(--s1)'/></svg>")


def timeline_html(d):
    tl = d["timeline"]
    per = tl["periods"]
    h = ["<h2>How your play changed over time</h2>",
         f"<div class='sub'>Your games split into {len(per)} chronological blocks of about {per[0]['games']} games. "
         "Status compares your earliest games with your latest ones.</div>",
         "<div class='tablewrap' style='margin-top:10px'><table><tr><th>What</th>"
         + "".join(f"<th class='n'>{esc(p['label'])}</th>" for p in per)
         + "<th>Trend</th><th>Status</th></tr>"]
    groups = [("Tactical patterns (per game)", [k for k in tl["rows"] if k.startswith("tag_")]),
              ("Errors", ["blunders", "mistakes", "err_opening", "err_middlegame", "err_endgame"]),
              ("Results", ["conversion", "saves", "accuracy", "score", "time_losses"])]
    for gname, keys in groups:
        h.append(f"<tr><td colspan='{len(per) + 3}' style='font-weight:600;padding-top:12px'>{esc(gname)}</td></tr>")
        for k in keys:
            r = tl["rows"][k]
            if r["status"] == "rare":
                continue
            fmt_ = TIME_METRICS[k][5]
            lab, cls = STATUS_CHIP[r["status"]]
            h.append(f"<tr><td>{esc(r['label'])}</td>"
                     + "".join(f"<td class='n'>{'–' if v is None else fmt_.format(v)}</td>" for v in r["periods"])
                     + f"<td>{sparkline(r['periods'])}</td><td class='{cls}'>{esc(lab)}</td></tr>")
    h.append("</table></div>")
    return "".join(h)


def opening_dive_html(d):
    dives = d.get("opening_dives") or []
    if not dives:
        return ""
    h = ["<h2>Your main openings, move by move</h2>",
         "<div class='sub'>Your three most-played openings with each colour: your usual line, when your first real mistake "
         "tends to come, and the positions where you go wrong again and again.</div>"]
    for dv in dives:
        h.append(f"<div class='card'><h3>{esc(dv['name'])} as {dv['color']} · {dv['n']} games · {dv['score']:.0f}% score</h3>")
        h.append(f"<div>Your most common start: <b>{esc(_fmt_line(dv['main_line'].split()))}</b> ({dv['main_line_n']} games).</div>")
        if dv["first_error_median"] is not None:
            h.append(f"<div>Your first mistake or blunder usually comes around <b>move {dv['first_error_median']:.0f}</b>; "
                     f"in {dv['first_error_by_10']:.0f}% of these games it came by move 10.</div>")
        if dv["errors_by_move"]:
            mx = max(c for _, c in dv["errors_by_move"]) or 1
            bars = "".join(f"<div title='Move {mv}: {c} errors' style='flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center'>"
                           f"<div style='width:70%;height:{4 + 46 * c / mx:.0f}px;background:var(--s2);border-radius:3px 3px 0 0'></div>"
                           f"<div style='font-size:10px;color:var(--text2)'>{mv}</div></div>" for mv, c in dv["errors_by_move"])
            h.append(f"<div style='margin-top:8px;font-size:12.5px;color:var(--text2)'>Mistakes and blunders by move number (first 15 moves)</div>"
                     f"<div style='display:flex;gap:2px;height:64px;align-items:flex-end;margin:4px 0 6px'>{bars}</div>")
        if dv["spots"]:
            h.append("<div class='boards' style='margin-top:8px'>")
            for sp in dv["spots"]:
                white = dv["color"] == "White"
                b = chess.Board(sp["fen"])
                arrows = []
                try:
                    bad = b.parse_san(sp["bad_move"])
                    arrows.append(chess.pgn.Arrow(bad.from_square, bad.to_square, color="#d03b3bcc"))
                except ValueError:
                    pass
                best = sp.get("best") or {}
                if best.get("uci"):
                    bm = chess.Move.from_uci(best["uci"])
                    arrows.append(chess.pgn.Arrow(bm.from_square, bm.to_square, color="#15a34acc"))
                svg = chess.svg.board(b, orientation=chess.WHITE if white else chess.BLACK, arrows=arrows, size=260)
                others = ", ".join(f"{m} ×{c}" for m, c in sp["moves"])
                ex = " ".join(f"<a href='https://lichess.org/{gid}/{'white' if w else 'black'}#{ply}' target='_blank' rel='noopener'>game {i}</a>"
                              for i, (gid, w, ply) in enumerate(sp["examples"], 1))
                h.append(f"<div class='board'>{svg}<p>After <b>{esc(_fmt_line(sp['line']) or 'the start')}</b>: you reached this "
                         f"{sp['reached']} times and went wrong {sp['errors']} times. <b>{esc(sp['bad_move'])}</b> "
                         f"(×{sp['bad_count']}, win chance −{sp['avg_drop']:.0f} points on average)"
                         + (f"; better is <b>{esc(best['san'])}</b> ({esc(best.get('line', ''))})" if best.get("san") else "")
                         + f". Your moves here: {esc(others)}. {ex}</p></div>")
            h.append("</div>")
        else:
            h.append("<div class='sub' style='margin-top:6px'>No position in this opening where you repeatedly go wrong.</div>")
        h.append("</div>")
    return "".join(h)


TAG_TEXT = {
    "hung_piece": "left a piece hanging", "missed_material": "missed free material", "allowed_fork": "allowed a fork",
    "missed_fork": "missed a fork", "allowed_pin": "allowed a pin", "missed_pin": "missed a pin",
    "missed_mate": "missed a forced mate", "allowed_mate": "allowed a forced mate", "back_rank": "back-rank mate",
}


def render(d, c, meta, extra_html=""):
    o = d["overall"]
    g_all = d["games"]
    u = d["username"]
    first, last = g_all[0]["date"][:10], g_all[-1]["date"][:10]
    n_lichess = sum(g["eval_source"] == "lichess" for g in g_all)
    speeds = collections.Counter(g["speed"] for g in g_all)
    main_speed = speeds.most_common(1)[0][0]
    h = []
    h.append(f"<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
             f"<title>Chess report: {esc(u)}</title><style>{CSS}</style></head><body><main>")
    h.append(f"<h1>Chess report: {esc(u)}</h1><div class='sub'>{len(g_all)} games on Lichess, {first} to {last} · "
             f"mostly {esc(main_speed)} · generated {dt.date.today().isoformat()}</div>")

    rc = c["rating_change"].get(main_speed)
    tiles = [(f"{o['score']:.0f}%", "score (wins + ½ draws)"),
             (fmt(o["accuracy"], "{:.1f}%"), "average accuracy"),
             (f"{o['blunders_pg']:.2f}", "blunders per game"),
             (fmt(o["acpl"], "{:.0f}"), "average centipawn loss")]
    if rc:
        tiles.append((f"{rc[1]}", f"{main_speed} rating now ({rc[1] - rc[0]:+d} over this period, peak {rc[2]})"))
    h.append("<div class='tiles'>" + "".join(f"<div class='tile'><div class='v'>{v}</div><div class='l'>{esc(lab)}</div></div>" for v, lab in tiles) + "</div>")

    if extra_html:
        h.append(extra_html)
    # summary
    h.append("<h2>The numbers in short</h2><div class='cols'>")
    h.append("<div class='card'><h3>Fix first</h3><ul>" + "".join(f"<li>{esc(w)}</li>" for w in c["weaknesses"][:5]) + "</ul></div>")
    tl = d["timeline"]
    h.append("<div class='card'><h3>Getting better</h3><ul>" + ("".join(f"<li class='up'>{esc(w)}</li>" for w in c["better"][:6]) or "<li>No clear improvement yet in the recent games.</li>") + "</ul>"
             + (("<h3 style='margin-top:10px'>Mistakes you've mostly stopped making</h3><ul>" + "".join(f"<li class='up'>{esc(w)}</li>" for w in c["fixed"][:4]) + "</ul>") if c["fixed"] else "")
             + (("<h3 style='margin-top:10px'>Slipping</h3><ul>" + "".join(f"<li class='down'>{esc(w)}</li>" for w in c["worse"][:4]) + "</ul>") if c["worse"] else "")
             + f"<div class='sub' style='font-size:12.5px'>Your first {tl['early_games']} games compared with your latest {tl['recent_games']}.</div></div>")
    h.append("<div class='card'><h3>Strengths</h3><ul>" + "".join(f"<li>{esc(w)}</li>" for w in c["strengths"][:5]) + "</ul></div>")
    h.append("</div>")

    # recommendations
    h.append("<h2>What to work on</h2>")
    for i, (_, title, body, themes) in enumerate(c["recs"], 1):
        chips = "".join(f"<a class='chip' href='https://lichess.org/training/{t}' target='_blank' rel='noopener'>Puzzles: {esc(lab)}</a>" for t, lab in themes)
        h.append(f"<div class='card'><h3>{i}. {esc(title)}</h3><div>{esc(body)}</div>{chips}</div>")
    if c["opening_recs"]:
        h.append("<div class='card'><h3>Openings to study</h3><ul>")
        for op, why in c["opening_recs"]:
            name = op["name"]
            h.append(f"<li><a href='https://lichess.org/opening/{esc(name.replace(' ', '_').replace(chr(39), ''))}' target='_blank' rel='noopener'>{esc(name)}</a> "
                     f"as {op['color']}: {esc(why)} <a href='https://lichess.org/{esc(op['example'])}/{'white' if op['example_white'] else 'black'}' target='_blank' rel='noopener'>latest game</a></li>")
        h.append("</ul><div class='sub' style='font-size:12.5px'>Open the opening page, play through the main line, then compare it with where your games left theory.</div></div>")

    h.append(suggestions_html(d))
    h.append(timeline_html(d))
    h.append(opening_dive_html(d))

    # review positions
    if d["review"]:
        h.append("<h2>Positions from your games to review</h2><div class='sub'>Red arrow: what you played. Green arrow: the engine's move. "
                 "Set up each position and find the green move before reading the caption.</div><div class='boards'>")
        for g, m in d["review"]:
            mv_no = (m["ply"] + 1) // 2
            dots = "." if m["ply"] % 2 == 1 else "..."
            tagtxt = ", ".join(TAG_TEXT[t] for t in m["tags"] if t in TAG_TEXT) or f"{m['phase']} blunder"
            url = f"https://lichess.org/{g['id']}/{'white' if g['white'] else 'black'}#{m['ply']}"
            h.append(f"<div class='board'>{board_svg(m, g['white'])}<p><b>{mv_no}{dots} {esc(m['san'])}</b> was a blunder "
                     f"({esc(tagtxt)}). Best was <b>{esc(m['best_san'] or '?')}</b>"
                     + (f"; after your move the opponent had <b>{esc(m['reply_san'])}</b>" if m.get("reply_san") else "")
                     + f". Win chance {m['wp_before']:.0f}% → {m['wp_after']:.0f}%. "
                     f"<a href='{url}' target='_blank' rel='noopener'>{esc(g['date'][:10])} vs {esc(g['opponent'])}</a></p></div>")
        h.append("</div>")

    # where points are lost
    h.append("<h2>Where you lose points</h2><div class='tablewrap'><table><tr><th>Phase</th><th class='n'>Your moves</th><th class='n'>Avg centipawn loss</th>"
             "<th class='n'>Move accuracy</th><th class='n'>Mistakes + blunders</th><th class='n'>Error rate while undecided</th><th></th></tr>")
    maxrate = max(c["phase_rate"].values()) or 1
    for ph in PHASES:
        rate = c["phase_rate"][ph]
        h.append(f"<tr><td>{ph.capitalize()}</td><td class='n'>{o['moves_' + ph]}</td><td class='n'>{fmt(o['acpl_' + ph], '{:.0f}')}</td>"
                 f"<td class='n'>{fmt(o['acc_' + ph], '{:.1f}%')}</td><td class='n'>{o['errors_' + ph]}</td><td class='n'>{rate:.1f}%</td>"
                 f"<td style='width:30%'><div class='bar' style='width:{100 * rate / maxrate:.0f}%'></div></td></tr>")
    h.append("</table></div><div class='sub' style='font-size:12.5px;margin-top:4px'>Error rate counts only moves played while the game "
             "was still undecided (win chance between 10% and 90%), so already-won or already-lost endgames don't flatter or hurt it.</div>")
    tg = d["tags_all"]
    if tg:
        h.append("<div class='card'><h3>Tactical patterns behind your mistakes and blunders</h3><div class='tablewrap' style='border:0'><table>"
                 "<tr><th>Pattern</th><th class='n'>Times</th><th class='n'>Per game</th><th>Train it</th></tr>")
        for t, cnt in tg.most_common():
            theme, title, _ = THEMES[t]
            h.append(f"<tr><td>{esc(title)}</td><td class='n'>{cnt}</td><td class='n'>{cnt / o['n']:.2f}</td>"
                     f"<td><a href='https://lichess.org/training/{theme}' target='_blank' rel='noopener'>{esc(THEME_NAMES[theme])} puzzles</a></td></tr>")
        h.append("</table></div><div class='sub' style='font-size:12.5px'>A mistake can show more than one pattern. Errors with no tag were positional "
                 "or deeper calculation errors.</div></div>")
    extra = []
    if o["conversion"] is not None:
        extra.append(f"Clearly winning positions converted: <b>{o['conversion']:.0f}%</b> ({o['n_winning']} games)")
    if o["save_rate"] is not None:
        extra.append(f"Clearly lost positions saved (draw or win): <b>{o['save_rate']:.0f}%</b> ({o['n_losing']} games)")
    if o["tt_error_share"] is not None:
        extra.append(f"Mistakes and blunders made with under 10% of the clock left: <b>{o['tt_error_share']:.0f}%</b>")
    extra.append(f"Games lost on time: <b>{o['time_losses']}</b> ({o['time_loss_share']:.0f}% of losses)")
    h.append("<div class='card'><ul>" + "".join(f"<li>{x}</li>" for x in extra) + "</ul></div>")

    # trends
    mon = [m for m in d["monthly"] if m["n"] >= 5]
    if len(mon) >= 3:
        labels = [dt.date(int(m["month"][:4]), int(m["month"][5:]), 1).strftime("%b %y") for m in mon]
        h.append("<h2>Trends by month</h2><div class='sub'>Months with at least 5 games.</div>")
        speeds_r = sorted({sp for m in mon for sp in m["rating_by_speed"]}, key=lambda s: -speeds[s])[:3]
        if speeds_r:
            h.append(line_chart("Rating at the end of each month", labels,
                                [(sp, f"--s{i + 1}", [m["rating_by_speed"].get(sp) for m in mon]) for i, sp in enumerate(speeds_r)]))
        h.append(line_chart("Average accuracy (%)", labels, [("Accuracy", "--s1", [m["accuracy"] for m in mon])], "{:.0f}"))
        h.append(line_chart("Average centipawn loss by phase", labels,
                            [(ph.capitalize(), f"--s{i + 1}", [m[f"acpl_{ph}"] for m in mon]) for i, ph in enumerate(PHASES)],
                            "{:.0f}", "Lower is better."))
        h.append(line_chart("Blunders per game", labels, [("Blunders", "--s2", [m["blunders_pg"] for m in mon])], "{:.2f}", "Lower is better."))
        h.append("<details><summary>Show the monthly numbers as a table</summary><div class='tablewrap'><table><tr><th>Month</th><th class='n'>Games</th>"
                 "<th class='n'>Score</th><th class='n'>Accuracy</th><th class='n'>Blunders/game</th><th class='n'>CPL opening</th>"
                 "<th class='n'>CPL middlegame</th><th class='n'>CPL endgame</th><th>Rating</th></tr>")
        for m, lab in zip(mon, labels):
            h.append(f"<tr><td>{lab}</td><td class='n'>{m['n']}</td><td class='n'>{m['score']:.0f}%</td><td class='n'>{fmt(m['accuracy'])}</td>"
                     f"<td class='n'>{m['blunders_pg']:.2f}</td><td class='n'>{fmt(m['acpl_opening'], '{:.0f}')}</td>"
                     f"<td class='n'>{fmt(m['acpl_middlegame'], '{:.0f}')}</td><td class='n'>{fmt(m['acpl_endgame'], '{:.0f}')}</td>"
                     f"<td>{esc(', '.join(f'{k} {v}' for k, v in m['rating_by_speed'].items()))}</td></tr>")
        h.append("</table></div></details>")

    # openings table
    min_n = max(3, o["n"] // 100)
    ops = [op for op in d["openings"] if op["n"] >= min_n]
    h.append(f"<h2>Your openings</h2><div class='sub'>Openings with at least {min_n} games, grouped by family. Your average score is {o['score']:.0f}%.</div>")
    for color in ("White", "Black"):
        rows = [op for op in ops if op["color"] == color]
        if not rows:
            continue
        h.append(f"<h3 style='margin-top:16px'>As {color}</h3><div class='tablewrap'><table><tr><th>Opening</th><th class='n'>Games</th><th class='n'>W / D / L</th>"
                 "<th class='n'>Score</th><th class='n'>Accuracy</th><th class='n'>Typical eval leaving the opening</th><th class='n'>Opening errors/game</th></tr>")
        for op in rows:
            cls = "up" if op["score"] > o["score"] + 10 else ("down" if op["score"] < o["score"] - 10 else "")
            h.append(f"<tr><td>{esc(op['name'])}</td><td class='n'>{op['n']}</td><td class='n'>{op['w']} / {op['d']} / {op['l']}</td>"
                     f"<td class='n {cls}'>{op['score']:.0f}%</td><td class='n'>{fmt(op['acc'])}</td>"
                     f"<td class='n'>{fmt(op['eval_after_opening'] / 100 if op['eval_after_opening'] is not None else None, '{:+.2f}')}</td>"
                     f"<td class='n'>{op['open_errors_pg']:.2f}</td></tr>")
        h.append("</table></div>")

    h.append(f"<footer>How this was made: {len(g_all)} standard games ({', '.join(f'{v} {k}' for k, v in speeds.most_common())}). "
             f"{n_lichess} games used Lichess's own computer analysis; {len(g_all) - n_lichess} were analysed with Stockfish at depth {meta['depth']}. "
             f"Moves are graded like on Lichess: a drop in win chance of 5, 10 or 15 points is an inaccuracy, mistake or blunder. "
             f"Accuracy uses Lichess's formula, so numbers may differ slightly from the site. "
             f"Phases: middlegame starts when pieces get traded or back ranks open (or by move 15), endgame when six or fewer queens, rooks and minor pieces remain. "
             f"Tactical patterns come from checking each mistake and blunder with Stockfish ({meta['think']}s per position). "
             f"Changes over time compare your first 40% of games with your latest quarter; current values weight recent games more (a game {d['timeline']['half_life']:.0f} games ago counts half as much as your latest). Rankings of what to work on use these recency-weighted values, so problems you've stopped having drop out.</footer></main></body></html>")
    return "".join(h)


# ----------------------------------------------------------------------------

def build_arg_parser():
    ap = argparse.ArgumentParser(description="Analyse a Lichess player's games and write an HTML coaching report.")
    ap.add_argument("username")
    ap.add_argument("--input", help="PGN or NDJSON export instead of downloading")
    ap.add_argument("--max", type=int, default=500, help="games to download (default 500)")
    ap.add_argument("--perf", default="bullet,blitz,rapid,classical", help="Lichess perf types to download")
    ap.add_argument("--speed", help="only analyse these speeds, e.g. rapid or blitz,rapid")
    ap.add_argument("--out", help="output HTML (default: <username>-report.html)")
    ap.add_argument("--stockfish", help="path to Stockfish")
    ap.add_argument("--depth", type=int, default=12, help="Stockfish depth for unanalysed games (default 12)")
    ap.add_argument("--think", type=float, default=0.15, help="seconds per position when probing errors (default 0.15)")
    ap.add_argument("--engine-games", type=int, default=None, help="max games to analyse with Stockfish (default all)")
    ap.add_argument("--probe-limit", type=int, default=None, help="max errors to probe for motifs (default all)")
    ap.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2)), help="parallel Stockfish processes")
    ap.add_argument("--cache", help="cache file for engine results (default: <out>.cache.json)")
    ap.add_argument("--json", help="also write the summary data as JSON")
    return ap


def prepare(a):
    """Load, engine-analyse and aggregate. Returns (report data, coach notes, meta, stockfish path)."""
    out = a.out or f"{a.username}-report.html"
    a.out = out
    cache = Cache(a.cache or out + ".cache.json")
    if a.input:
        with open(a.input, encoding="utf-8") as f:
            text = f.read()
    else:
        text = fetch_pgn(a.username, a.max, a.perf)
    games = parse_ndjson_text(text, a.username) if text.lstrip().startswith("{") else parse_pgn_text(text, a.username)
    if a.speed:
        keep = set(a.speed.split(","))
        games = [g for g in games if g["speed"] in keep]
    if not games:
        sys.exit("No standard games found for that user.")
    print(f"Loaded {len(games)} games ({sum(g['evals'] is not None for g in games)} with Lichess evals).", file=sys.stderr)
    sf = find_stockfish(a.stockfish)
    fill_evals(games, sf, a.depth, a.workers, a.engine_games, cache)
    cache.save()
    games = [g for g in games if g["evals"] is not None]
    for g in games:
        analyse_game(g)
    probe_errors(games, sf, a.workers, a.think, a.probe_limit, cache)
    d = build_report_data(games, a.username)
    d["opening_dives"] = opening_deep_dive(games, sf, cache)
    d["suggestions"] = opening_suggestions(d)
    c = coach(d)
    return d, c, {"depth": a.depth, "think": a.think}, sf


def write_json(path, d, c):
    slim = {k: v for k, v in d.items() if k not in ("games", "review", "timeline")}
    slim["timeline"] = {k: v for k, v in d["timeline"].items() if k != "weights"}
    slim["coach"] = c
    slim["tags_all"] = dict(d["tags_all"])
    slim["endgame_kinds"] = dict(d["endgame_kinds"])
    with open(path, "w") as f:
        json.dump(slim, f, indent=1, default=str)


def main():
    a = build_arg_parser().parse_args()
    d, c, meta, _ = prepare(a)
    with open(a.out, "w", encoding="utf-8") as f:
        f.write(render(d, c, meta))
    print(f"Wrote {a.out}", file=sys.stderr)
    if a.json:
        write_json(a.json, d, c)


if __name__ == "__main__":
    main()
